"""찍기 기준 성적표 (개발 구간 정답표만 사용).

실행: predict/.venv/Scripts/python -m predict.baselines
결과: docs/predict/01_result.json

동률·보합 규칙(결과를 보기 전에 정함, 문서 01 에도 같은 내용):
 1. 정답이 보합이면 채점에서 뺀다(건수 기록).
 2. 오늘 등락률이 0이면 '오늘과 같은 방향'·'반대 방향'은 그 줄을 뺀다(건수 기록). '항상 상승/하락'은 채점한다.
 3. 10구간: 그날 거래가 있는 보통주 전체 안에서 오늘 등락률 순위(같은 값은 평균 순위) → 백분위 = 순위/n →
    구간 = 올림(백분위×10), 1(가장 많이 내림) ~ 10(가장 많이 오름). 구간은 정답과 무관하게 정한다.
 4. 보조 가: 한가운데 값이 정확히 0인 날은 '보합 날'로 세고, '시장이 오른 날 비율'의 분모에는 넣는다.
 5. 보조 나: 한가운데 값과 같으면 뺀다.
 6. 상위 500을 뽑을 때 평균 거래대금이 같으면 종목코드가 작은 쪽이 먼저(predict/labels.py).
"""
import json
import math

import numpy as np
import pandas as pd

from predict.config import LABEL_FILE, REPO

Z_A, Z_B = 1.959964, 0.841621  # 양쪽 5%, 검정력 80%


def acc_table(s: pd.DataFrame) -> dict:
    up = s["label"] == "상승"
    t = s["ret_today"]
    nz = t != 0
    same = ((t > 0) & up) | ((t < 0) & ~up)
    return {
        "n": int(len(s)),
        "always_up": float(up.mean()) if len(s) else None,
        "always_down": float((~up).mean()) if len(s) else None,
        "same_dir": float(same[nz].mean()) if nz.any() else None,
        "opposite_dir": float(1 - same[nz].mean()) if nz.any() else None,
        "n_today_zero_excluded": int((~nz).sum()),
    }


def main() -> None:
    lab = pd.read_parquet(LABEL_FILE)
    lab["year"] = lab["date"].str[:4]
    lab["group"] = np.where(lab["top500"], "상위500", "나머지")

    # 10구간: 오늘 거래가 있는 보통주 전체(정답 여부와 무관)
    traded = lab["trqu"] > 0
    pct = lab[traded].groupby("date")["ret_today"].rank(method="average", pct=True)
    lab["decile"] = np.nan
    lab.loc[pct.index, "decile"] = np.ceil(pct * 10).clip(1, 10)

    valid = lab["label"].isin(["상승", "하락", "보합"])
    flat = lab["label"] == "보합"
    scored = lab[valid & ~flat].copy()

    R = {"counts": {
        "rows": int(len(lab)), "dates": int(lab["date"].nunique()),
        "label": lab["label"].value_counts().to_dict(),
        "reason": lab["reason"].value_counts().to_dict(),
        "resumed": int(lab["resumed"].sum()),
        "resumed_by_label": lab[lab["resumed"]]["label"].value_counts().to_dict(),
        "big_move_target": int(lab["big_move"].sum()),
        "flat_excluded": int(flat.sum()),
        "flat_by_group": lab[flat].groupby("group").size().to_dict(),
        "scored": int(len(scored)),
        "scored_by_group": scored.groupby("group").size().to_dict(),
    }}

    # 성적표: 연도별·전체 × 상위500/나머지/전체
    table = {}
    for g in ["상위500", "나머지", "전체"]:
        sg = scored if g == "전체" else scored[scored["group"] == g]
        table[g] = {"전체": acc_table(sg)}
        for y, sy in sg.groupby("year"):
            table[g][y] = acc_table(sy)
    R["scorecard"] = table

    # 10구간 표: 내일 상승 비율, 보조 나(한가운데보다 더 오름) 비율
    dec = {}
    for g in ["상위500", "나머지", "전체"]:
        sg = scored if g == "전체" else scored[scored["group"] == g]
        rows = []
        for d, sd in sg.groupby("decile"):
            bm = sd[sd["beat_median"].isin(["더 오름", "덜 오름"])]
            rows.append({"decile": int(d), "n": int(len(sd)), "up_ratio": float((sd["label"] == "상승").mean()),
                         "today_ret_median": float(sd["ret_today"].median()),
                         "beat_n": int(len(bm)), "beat_ratio": float((bm["beat_median"] == "더 오름").mean()) if len(bm) else None})
        dec[g] = rows
    R["decile"] = dec
    R["decile_missing"] = int(scored["decile"].isna().sum())

    # 보조 가: 시장이 오른 날의 비율 (정답 날 기준, 날짜 단위)
    mk = lab[lab["target_date"].notna()].drop_duplicates("target_date")[["target_date", "target_median"]]
    R["market_days"] = {"days": int(len(mk)), "up_days": int((mk["target_median"] > 0).sum()),
                        "down_days": int((mk["target_median"] < 0).sum()), "flat_days": int((mk["target_median"] == 0).sum()),
                        "up_ratio": float((mk["target_median"] > 0).mean())}
    mky = mk.assign(year=mk["target_date"].str[:4]).groupby("year")["target_median"].apply(lambda x: float((x > 0).mean())).to_dict()
    R["market_days"]["up_ratio_by_year"] = mky
    # 보조 나: 전체 비율
    bm = scored[scored["beat_median"].isin(["더 오름", "덜 오름"])]
    R["beat_median"] = {g: {"n": int(len(b)), "ratio": float((b["beat_median"] == "더 오름").mean())}
                        for g, b in [("전체", bm), ("상위500", bm[bm["group"] == "상위500"]), ("나머지", bm[bm["group"] == "나머지"])]}

    # 날짜 단위 흔들림 + 필요한 일수
    daily = {}
    for g in ["상위500", "나머지", "전체"]:
        sg = scored if g == "전체" else scored[scored["group"] == g]
        up = (sg["label"] == "상승").astype(float)
        t = sg["ret_today"]
        same = (((t > 0) & (sg["label"] == "상승")) | ((t < 0) & (sg["label"] == "하락"))).astype(float)
        d = pd.DataFrame({"date": sg["date"], "up": up, "same": same.where(t != 0)})
        per = d.groupby("date").agg(up_ratio=("up", "mean"), same_acc=("same", "mean"), n=("up", "size"))
        per["down_acc"] = 1 - per["up_ratio"]
        per["opp_acc"] = 1 - per["same_acc"]
        stats = {}
        for col, nm in [("up_ratio", "always_up"), ("down_acc", "always_down"), ("same_acc", "same_dir"), ("opp_acc", "opposite_dir")]:
            x = per[col].dropna()
            sd = float(x.std(ddof=1))
            need = {}
            for delta in (0.01, 0.02, 0.03):
                need[f"{int(delta*100)}%p"] = {
                    "paired_sigma": math.ceil(((Z_A + Z_B) * sd / delta) ** 2),
                    "independent_sigma_x_sqrt2": math.ceil(((Z_A + Z_B) * sd * math.sqrt(2) / delta) ** 2),
                }
            stats[nm] = {"days": int(len(x)), "mean": float(x.mean()), "std": sd, "needed_days": need}
        daily[g] = {"stocks_per_day_median": float(per["n"].median()), "stats": stats}
    R["daily"] = daily

    out = REPO / "docs" / "predict" / "01_result.json"
    out.write_text(json.dumps(R, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"counts": R["counts"], "top500": table["상위500"]["전체"], "market": R["market_days"]}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
