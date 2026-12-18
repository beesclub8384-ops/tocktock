"""2단계 성적 계산 (사전기록 6장). 실행할 때마다 docs/predict/시도기록.md 에 한 줄을 남긴다.

실행: python -m predict.evaluate "<무엇을 바꿨나>"
결과: docs/predict/02_result.json
"""
from __future__ import annotations

import json
import sys
from datetime import datetime

import numpy as np
import pandas as pd

from predict.config import LABEL_FILE, OUT_DIR, REPO
from predict.model import CONFIGS, FEATURE_COLS

BOOT_N, BLOCK, BOOT_SEED = 10_000, 20, 20261218
STRONG_N = 50
LOG_FILE = REPO / "docs" / "predict" / "시도기록.md"
RESULT_FILE = REPO / "docs" / "predict" / "02_result.json"


def block_bootstrap_ci(x: np.ndarray, block: int = BLOCK, n_boot: int = BOOT_N, seed: int = BOOT_SEED) -> tuple[float, float]:
    """원형 이동 블록 부트스트랩: 날짜 순서의 값 x 를 block 길이 묶음으로 다시 뽑아 평균의 2.5~97.5% 구간."""
    x = np.asarray(x, dtype=float)
    n = len(x)
    rng = np.random.default_rng(seed)
    k = int(np.ceil(n / block))
    starts = rng.integers(0, n, size=(n_boot, k))
    idx = (starts[:, :, None] + np.arange(block)[None, None, :]).reshape(n_boot, -1)[:, :n] % n
    means = x[idx].mean(axis=1)
    return float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))


def verdict(lo: float, hi: float) -> str:
    if lo > 0:
        return "차이 있음(모델이 나음)"
    if hi < 0:
        return "차이 있음(모델이 못함)"
    return "우연과 구분 안 됨"


def compare(df: pd.DataFrame, base_col: str) -> dict:
    """df: 채점 줄(date, correct, base_correct). 날짜별 차이 평균 + 블록 부트스트랩."""
    if len(df) == 0:
        return {"days": 0}
    day = df.groupby("date").agg(model=("correct", "mean"), base=(base_col, "mean"), n=("correct", "size")).sort_index()
    diff = (day["model"] - day["base"]).to_numpy()
    lo, hi = block_bootstrap_ci(diff)
    return {
        "days": int(len(day)), "rows": int(len(df)),
        "model_acc_daily_mean": float(day["model"].mean()), "base_acc_daily_mean": float(day["base"].mean()),
        "model_acc_pooled": float(df["correct"].mean()), "base_acc_pooled": float(df[base_col].mean()),
        "diff_mean": float(diff.mean()), "ci95": [lo, hi], "verdict": verdict(lo, hi),
        "days_model_better": int((diff > 0).sum()), "days_equal": int((diff == 0).sum()),
    }


def scored_frame(name: str, lab: pd.DataFrame) -> pd.DataFrame:
    cfg = CONFIGS[name]
    pr = pd.read_parquet(OUT_DIR / f"preds_{name}.parquet")
    d = pr.merge(lab, on=["date", "code"], how="left", validate="one_to_one")
    if cfg["target"] == "abs":
        d["y"] = d["label"].map({"상승": 1.0, "하락": 0.0})
    else:
        d["y"] = d["beat_median"].map({"더 오름": 1.0, "덜 오름": 0.0})
    d["top500"] = d["top500"].fillna(False).astype(bool)
    d["pred"] = (d["p"] > 0.5).astype(float)
    d["correct"] = (d["pred"] == d["y"]).astype(float)
    d["base_down"] = (d["y"] == 0).astype(float)          # 항상 하락 / 항상 덜 오름
    d["base_half"] = 0.5                                   # 상대 방향의 0점 50%
    d["year"] = d["date"].str[:4]
    return d


def strong_frame(d: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """그날 상위 500(거래 있는 줄) 가운데 |p−0.5| 가 가장 큰 50개. 정답은 보지 않고 고른다."""
    t = d[d["top500"]].copy()
    t["conf"] = (t["p"] - 0.5).abs()
    t = t.sort_values(["date", "conf", "code"], ascending=[True, False, True])
    pick = t.groupby("date").head(STRONG_N)
    sc = pick[pick["y"].notna()]
    info = {"picked": int(len(pick)), "scored": int(len(sc)), "dropped_no_label": int(len(pick) - len(sc)),
            "share_pred_up": float(pick["pred"].mean())}
    return sc, info


def summarize(name: str, lab: pd.DataFrame) -> dict:
    cfg = CONFIGS[name]
    d = scored_frame(name, lab)
    s = d[d["y"].notna()]
    top = s[s["top500"]]
    rest = s[~s["top500"]]
    out = {"config": cfg, "pred_up_share_top500": float(top["pred"].mean())}
    bases = [("base_down", "항상 하락" if cfg["target"] == "abs" else "항상 덜 오름")]
    if cfg["target"] == "rel":
        bases.insert(0, ("base_half", "50%"))
    for col, label in bases:
        key = "vs_" + ("half" if col == "base_half" else "down")
        res = {"label": label, "all": compare(top, col)}
        res["by_year"] = {y: compare(g, col) for y, g in top.groupby("year")}
        sc, info = strong_frame(d)
        res["strong50"] = {**compare(sc, col), **info}
        res["strong50_by_year"] = {y: compare(g, col) for y, g in sc.groupby("year")}
        res["rest"] = compare(rest, col)
        out[key] = res
    # 확률 점검표(상위 500 채점 줄, 확률 크기 순서 10등분)
    q = pd.qcut(top["p"].rank(method="first"), 10, labels=False) + 1
    cal = top.assign(bin=q).groupby("bin").agg(n=("y", "size"), p_mean=("p", "mean"), p_min=("p", "min"),
                                                p_max=("p", "max"), actual_up=("y", "mean"))
    out["calibration"] = [{"bin": int(b), **{k: float(v) for k, v in r.items()}} for b, r in cal.iterrows()]
    # 점수(표준화된 값 기준)
    coefs = json.loads((OUT_DIR / f"coefs_{name}.json").read_text(encoding="utf-8"))
    last = coefs[-1]["coef"]
    order = sorted(last.items(), key=lambda kv: kv[1])
    signs = {k: sum(1 for c in coefs if np.sign(c["coef"][k]) == np.sign(last[k])) for k in FEATURE_COLS}
    out["coef_last_window"] = coefs[-1]["window"]
    out["coef_top10"] = [{"feature": k, "coef": v, "same_sign_windows": signs[k]} for k, v in order[::-1][:10]]
    out["coef_bottom10"] = [{"feature": k, "coef": v, "same_sign_windows": signs[k]} for k, v in order[:10]]
    out["windows"] = [{k: c[k] for k in ("window", "n_train", "train_end", "n_iter", "seconds")} for c in coefs]
    out["n_windows"] = len(coefs)
    return out


def log_attempt(what: str, changed: str, seen: str) -> None:
    text = LOG_FILE.read_text(encoding="utf-8")
    n = sum(1 for line in text.splitlines() if line.startswith("| ") and line[2:3].isdigit()) + 1
    with LOG_FILE.open("a", encoding="utf-8") as f:
        f.write(f"| {n} | {datetime.now():%Y-%m-%d %H:%M} | {what} | {changed} | {seen} |\n")


def main() -> None:
    changed = sys.argv[1] if len(sys.argv) > 1 else "없음"
    names = [n for n in CONFIGS if (OUT_DIR / f"preds_{n}.parquet").exists()]
    lab = pd.read_parquet(LABEL_FILE, columns=["date", "code", "label", "beat_median", "top500"])
    R = {"generated": datetime.now().isoformat(timespec="seconds"), "configs": {}}
    for n in names:
        R["configs"][n] = summarize(n, lab)
    RESULT_FILE.write_text(json.dumps(R, ensure_ascii=False, indent=1), encoding="utf-8")
    m = R["configs"].get("abs_evening_all", {}).get("vs_down", {}).get("all", {})
    seen = (f"주 설정 모델 {m.get('model_acc_daily_mean', float('nan')):.4f} / 항상 하락 {m.get('base_acc_daily_mean', float('nan')):.4f} / "
            f"차이 {m.get('diff_mean', float('nan')):+.4f} {m.get('verdict', '')}") if m else "주 설정 없음"
    log_attempt(f"evaluate: {', '.join(names)}", changed, seen)
    for n in names:
        c = R["configs"][n]
        for key in ("vs_half", "vs_down"):
            if key in c:
                a = c[key]["all"]
                s = c[key]["strong50"]
                print(f"{n:24s} {c[key]['label']:6s} 모델 {a['model_acc_daily_mean']:.4f} 기준 {a['base_acc_daily_mean']:.4f} "
                      f"차이 {a['diff_mean']:+.4f} [{a['ci95'][0]:+.4f},{a['ci95'][1]:+.4f}] {a['verdict']} | "
                      f"강50 {s['model_acc_daily_mean']:.4f} vs {s['base_acc_daily_mean']:.4f} 차이 {s['diff_mean']:+.4f} "
                      f"[{s['ci95'][0]:+.4f},{s['ci95'][1]:+.4f}] | 일수 {a['days']}")


if __name__ == "__main__":
    main()
