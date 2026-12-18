"""2단계: 가장 단순한 모델(로지스틱 회귀) 전진 시험.

실행:
  python -m predict.model features          # 값 묶음 만들기(저녁판·아침판·검사5용) → data/predict/features_*.parquet
  python -m predict.model run <설정이름...>   # 예측 저장 → data/predict/preds_<설정>.parquet (성적은 출력하지 않음)
  python -m predict.model run all            # 8개 조합 + 검사4(정답 섞기) + 검사5(해외 앞당기기)
설정 이름: {abs|rel}_{evening|morning}_{all|top500}, check_shuffle, check_shift
규칙은 docs/predict/02_사전기록.md 를 따른다. 성적은 predict/evaluate.py 가 따로 계산한다(볼 때마다 시도기록에 한 줄).
"""
from __future__ import annotations

import sys
import time

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

from predict.config import LABEL_FILE, OUT_DIR, SEED
from predict.data_access import load_prices
from predict.features import ALL_FEATURES, OVERSEAS_FEATURES, build_features, krx_calendar, load_overseas

MISSING_FLAG = ["r5", "r20", "r60", "vol20", "tv_ratio", "close_pos", "open_to_close", "gap_open",
                "rank_ret", "rank_tv"] + OVERSEAS_FEATURES
FEATURE_COLS = ALL_FEATURES + [f"{c}_na" for c in MISSING_FLAG]
TEST_START_YEAR, TEST_END_YEAR = 2022, 2025
LR_PARAMS = {"max_iter": 1000}   # 사전기록 4장: 기본값에서 이것만 바꿈

CONFIGS = {f"{t}_{v}_{u}": {"target": t, "version": v, "train": u}
           for t in ("abs", "rel") for v in ("evening", "morning") for u in ("all", "top500")}
CONFIGS["check_shuffle"] = {"target": "abs", "version": "evening", "train": "all", "shuffle": True}
CONFIGS["check_shift"] = {"target": "abs", "version": "evening_shift", "train": "all"}
# 사전기록에 없던 보충 검사(2026-12-18, 시도 1을 본 뒤 추가): 정답을 날짜 구분 없이 학습 구간 전체에서 섞는다
CONFIGS["check_shuffle_all"] = {"target": "abs", "version": "evening", "train": "all", "shuffle": "all"}


def feature_file(version: str):
    return OUT_DIR / f"features_{version}.parquet"


def make_features() -> None:
    prices = load_prices()
    cal = krx_calendar(prices)
    ov = load_overseas()
    for v in ("evening", "morning", "evening_shift"):
        t0 = time.time()
        f = build_features(prices, ov, cal, v)
        f.to_parquet(feature_file(v), index=False)
        print(f"{v}: {len(f):,}줄, {time.time() - t0:.0f}초")


def load_dataset(version: str) -> pd.DataFrame:
    f = pd.read_parquet(feature_file(version))
    lab = pd.read_parquet(LABEL_FILE, columns=["date", "code", "label", "beat_median", "top500", "target_date"])
    d = f.merge(lab, on=["date", "code"], how="left", validate="one_to_one")
    d["y_abs"] = d["label"].map({"상승": 1.0, "하락": 0.0})
    d["y_rel"] = d["beat_median"].map({"더 오름": 1.0, "덜 오름": 0.0})
    d["top500"] = d["top500"].fillna(False).astype(bool)
    for c in MISSING_FLAG:
        d[f"{c}_na"] = d[c].isna().astype(np.float32)
    return d


def windows(dates: list[str]) -> list[dict]:
    """분기마다: S=분기 첫 거래일, G=S 앞 거래일(비움), 학습 = G 앞까지, 시험 = 그 분기."""
    out = []
    ds = sorted(dates)
    for y in range(TEST_START_YEAR, TEST_END_YEAR + 1):
        for q in range(4):
            m0 = 3 * q + 1
            lo, hi = f"{y}{m0:02d}01", f"{y}{m0 + 2:02d}31"
            test = [d for d in ds if lo <= d <= hi]
            if not test:
                continue
            s = test[0]
            i = ds.index(s)
            g = ds[i - 1]
            out.append({"name": f"{y}Q{q + 1}", "S": s, "G": g, "E": test[-1]})
    return out


def fit_predict(d: pd.DataFrame, target: str, train_univ: str, shuffle: bool = False) -> tuple[pd.DataFrame, list]:
    ycol = f"y_{target}"
    preds, coefs = [], []
    rng = np.random.default_rng(SEED)
    for w in windows(d["date"].unique().tolist()):
        tr = d[(d["date"] < w["G"]) & (d["target_date"] < w["S"]) & d[ycol].notna()]
        if train_univ == "top500":
            tr = tr[tr["top500"]]
        te = d[(d["date"] >= w["S"]) & (d["date"] <= w["E"])]
        X = tr[FEATURE_COLS].to_numpy(dtype=np.float64)
        med = np.nanmedian(X, axis=0)
        med = np.where(np.isnan(med), 0.0, med)
        X = np.where(np.isnan(X), med, X)
        mu, sd = X.mean(axis=0), X.std(axis=0)
        sd = np.where(sd > 0, sd, 1.0)
        X = (X - mu) / sd
        y = tr[ycol].to_numpy()
        if shuffle == "all":   # 보충 검사: 학습 구간 전체에서 섞기(날짜별 상승 비율도 지움)
            y = y[rng.permutation(len(y))]
        elif shuffle:   # 검사 4: 날짜 안에서 정답 섞기(날짜별 상승 비율은 남음)
            y = y.copy()
            for _, idx in tr.groupby("date").indices.items():
                y[idx] = y[rng.permutation(idx)]
        t0 = time.time()
        m = LogisticRegression(**LR_PARAMS).fit(X, y)
        Xt = te[FEATURE_COLS].to_numpy(dtype=np.float64)
        Xt = np.where(np.isnan(Xt), med, Xt)
        Xt = (Xt - mu) / sd
        p = m.predict_proba(Xt)[:, 1]
        preds.append(pd.DataFrame({"date": te["date"].to_numpy(), "code": te["code"].to_numpy(), "p": p,
                                   "window": w["name"]}))
        coefs.append({"window": w["name"], "n_train": int(len(tr)), "train_end": tr["date"].max(),
                      "n_iter": int(m.n_iter_[0]), "seconds": round(time.time() - t0, 1),
                      "intercept": float(m.intercept_[0]), "coef": dict(zip(FEATURE_COLS, map(float, m.coef_[0])))})
        print(f"  {w['name']}: 학습 {len(tr):,}줄 (~{tr['date'].max()}), 시험 {len(te):,}줄, 반복 {m.n_iter_[0]}, {time.time() - t0:.0f}초", flush=True)
    return pd.concat(preds, ignore_index=True), coefs


def run(names: list[str]) -> None:
    import json
    cache = {}
    for name in names:
        cfg = CONFIGS[name]
        v = cfg["version"]
        if v not in cache:
            cache.clear()
            cache[v] = load_dataset(v)
        d = cache[v]
        print(f"[{name}] 시작", flush=True)
        pr, coefs = fit_predict(d, cfg["target"], cfg["train"], cfg.get("shuffle", False))
        pr.to_parquet(OUT_DIR / f"preds_{name}.parquet", index=False)
        (OUT_DIR / f"coefs_{name}.json").write_text(json.dumps(coefs, ensure_ascii=False), encoding="utf-8")
        print(f"[{name}] 저장", flush=True)


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "features":
        make_features()
    elif cmd == "run":
        names = sys.argv[2:]
        if names == ["all"]:
            order = [n for n in CONFIGS if "_evening_" in n] + [n for n in CONFIGS if "_morning_" in n] + ["check_shuffle", "check_shift"]
            names = order
        run(names)
