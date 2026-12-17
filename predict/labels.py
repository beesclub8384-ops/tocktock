"""정답표 만들기 (개발 구간만).

실행: predict/.venv/Scripts/python -m predict.labels
결과: data/predict/labels_dev.parquet

줄 = (D일, 보통주 종목). 칸:
  date, code, name, market, ret_today(D일 등락률 %), label(상승/하락/보합/없음), reason(제외 사유),
  resumed(정지 뒤 재개로 정답을 정했는가), target_date(정답을 정한 날), big_move(정답 날 |등락률|>30%),
  mkt_label(보조 가: 정답 날 보통주 등락률 한가운데 값의 부호), beat_median(보조 나: 한가운데 값보다 더 올랐나),
  top500(D일까지 직전 60거래일 평균 거래대금 상위 500), avg_tv60(원)

규칙(docs/predict/01 문서와 같다):
- 다음 거래일 = 자료에 실제로 있는 날짜 목록에서 D 바로 다음 날.
- 그 날 거래가 있으면(거래량>0) 그 날 등락률 부호가 정답.
- 그 날 거래가 없으면(정지: 줄은 있고 거래량 0) 거래가 다시 열린 첫날로 정답을 정하고 resumed=True.
  이때 정답은 (재개일 종가 − D일 종가)의 부호.
- D 다음 날부터 정답 날까지 사이에 기준가 재설정(전 줄 종가 + 대비 ≠ 당일 종가)이 한 번이라도 있으면 제외.
- 제외 사유 우선순위: 오늘 거래 없음 → 개발 구간 끝 → 마지막 상장일 → 다음 날 거래 없음 → 기준가 재설정.
"""
import numpy as np
import pandas as pd

from predict.config import LABEL_FILE, OUT_DIR
from predict.data_access import load_prices
from predict.universe import common_mask

TOP_N = 500
WINDOW = 60


def add_top500(df: pd.DataFrame, cal: list[str]) -> pd.DataFrame:
    """D일까지(포함) 직전 60거래일 평균 거래대금(원)으로 그날그날 상위 500을 뽑는다.
    줄이 없는 날(상장 전)은 0으로 본다. 자료 첫 60일 안에서는 그때까지 있는 날 수로 나눈다."""
    pos = {d: i for i, d in enumerate(cal)}
    df = df.sort_values(["srtnCd", "basDt"]).reset_index(drop=True)
    roll = df.groupby("srtnCd", sort=False)["trPrc"].rolling(WINDOW, min_periods=1).sum().reset_index(level=0, drop=True)
    df["tv_sum60"] = roll.sort_index().to_numpy()
    days_avail = np.minimum(df["basDt"].map(pos).to_numpy() + 1, WINDOW)
    df["avg_tv60"] = df["tv_sum60"] / days_avail
    df["top500"] = False
    uni = df["is_common"]
    ranks = (
        df[uni]
        .sort_values(["basDt", "avg_tv60", "srtnCd"], ascending=[True, False, True])
        .groupby("basDt", sort=False)
        .cumcount()
    )
    df.loc[ranks.index, "top500"] = ranks.to_numpy() < TOP_N
    return df


def build_labels(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    cal = sorted(df["basDt"].unique())
    last_date = cal[-1]
    df["is_common"] = common_mask(df)
    df = add_top500(df, cal)
    df = df.sort_values(["srtnCd", "basDt"]).reset_index(drop=True)

    code = df["srtnCd"].to_numpy()
    clpr = df["clpr"].to_numpy(dtype=float)
    vs = df["vs"].to_numpy(dtype=float)
    flt = df["fltRt"].to_numpy(dtype=float)
    trqu = df["trqu"].to_numpy()
    n = len(df)
    same_next = np.zeros(n, bool)
    same_next[:-1] = code[1:] == code[:-1]
    prev_same = np.zeros(n, bool)
    prev_same[1:] = code[1:] == code[:-1]

    # 기준가 재설정: 전 줄(같은 종목) 종가 + 대비 ≠ 당일 종가
    reset = np.zeros(n, bool)
    reset[1:] = prev_same[1:] & (clpr[:-1] + vs[1:] != clpr[1:])
    # 같은 종목 안 누적 재설정 수
    cs = np.cumsum(reset)

    # 다음 거래(거래량>0) 줄 위치(자기 자신 제외, 같은 종목 안). 뒤에서부터 훑는다
    next_traded = np.full(n, -1)
    nxt = -1
    for k in range(n - 1, -1, -1):
        if not same_next[k]:  # k 가 그 종목의 마지막 줄
            nxt = -1
        next_traded[k] = nxt
        if trqu[k] > 0:
            nxt = k

    has_next_row = same_next
    label = np.full(n, "없음", dtype=object)
    reason = np.full(n, "없음", dtype=object)
    resumed = np.zeros(n, bool)
    target = np.full(n, -1)

    today_no_trade = trqu == 0
    is_last_day = df["basDt"].to_numpy() == last_date
    for k in range(n):
        if today_no_trade[k]:
            reason[k] = "오늘 거래 없음"
            continue
        if is_last_day[k]:
            reason[k] = "개발 구간 끝"
            continue
        if not has_next_row[k]:
            reason[k] = "마지막 상장일"
            continue
        t = k + 1 if trqu[k + 1] > 0 else next_traded[k]
        if t < 0:
            reason[k] = "다음 날 거래 없음"
            continue
        target[k] = t
        resumed[k] = t != k + 1
        if cs[t] - cs[k] > 0:
            reason[k] = "기준가 재설정"
            continue
        diff = clpr[t] - clpr[k]
        label[k] = "상승" if diff > 0 else ("하락" if diff < 0 else "보합")

    df["label"] = label
    df["reason"] = reason
    df["resumed"] = resumed
    tgt_ok = target >= 0
    df["target_date"] = None
    df.loc[tgt_ok, "target_date"] = df["basDt"].to_numpy()[target[tgt_ok]]
    df["target_flt"] = np.nan
    df.loc[tgt_ok, "target_flt"] = flt[target[tgt_ok]]
    df["big_move"] = df["target_flt"].abs() > 30

    # 보조 정답: 정답 날의 보통주(거래 있는 줄) 등락률 한가운데 값
    med = df[df["is_common"] & (df["trqu"] > 0)].groupby("basDt")["fltRt"].median()
    df["target_median"] = df["target_date"].map(med)
    df["mkt_label"] = np.where(df["target_median"] > 0, "상승", np.where(df["target_median"] < 0, "하락", "보합"))
    df.loc[df["target_date"].isna(), "mkt_label"] = "없음"
    # (나) 는 하루짜리 정답(재개 아님)에만 적는다
    one_day = (df["label"] != "없음") & ~df["resumed"]
    bm = np.where(df["target_flt"] > df["target_median"], "더 오름", np.where(df["target_flt"] < df["target_median"], "덜 오름", "같음"))
    df["beat_median"] = np.where(one_day, bm, "없음")

    out = df[df["is_common"]].rename(columns={"basDt": "date", "srtnCd": "code", "itmsNm": "name", "mrktCtg": "market", "fltRt": "ret_today"})
    cols = ["date", "code", "name", "market", "ret_today", "label", "reason", "resumed", "target_date", "target_flt",
            "big_move", "target_median", "mkt_label", "beat_median", "top500", "avg_tv60", "trqu", "clpr"]
    return out[cols].sort_values(["date", "code"]).reset_index(drop=True)


def main() -> None:
    df = load_prices()
    lab = build_labels(df)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    lab.to_parquet(LABEL_FILE, index=False)
    print(f"정답표 {len(lab):,}줄, {lab['date'].nunique()}일")
    print(lab["label"].value_counts().to_string())
    print(lab["reason"].value_counts().to_string())
    print("정지 뒤 재개:", int(lab["resumed"].sum()), "/ 정답 날 |등락률|>30%:", int(lab["big_move"].sum()))


if __name__ == "__main__":
    main()
