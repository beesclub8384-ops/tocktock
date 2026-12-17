"""미래 훔쳐보기 검사.

실행: predict/.venv/Scripts/python -m predict.checks
결과: docs/predict/01_checks.json
 1) 잘라내기: 무작위 날짜 20개마다, 그 날짜 이후 자료를 지운 상태에서 상위 500을 다시 계산해 정답표와 같은지.
 2) 무작위 30줄(채점 대상)의 정답을 원자료(gzip JSON)에서 따로 따라가 확인.
 3) 휴장일·주말 정답 0건.
"""
import gzip
import json
import random
from datetime import date, timedelta

import pandas as pd

from predict.config import LABEL_FILE, RAW_DIR, REPO, SEED, DEV_START, DEV_END
from predict.data_access import load_prices
from predict.labels import add_top500
from predict.universe import common_mask


def raw_day(d: str) -> dict:
    with gzip.open(RAW_DIR / f"{d}.json.gz", "rt", encoding="utf-8") as fh:
        return {it["srtnCd"]: it for it in json.load(fh)["items"]}


def main() -> None:
    rng = random.Random(SEED)
    lab = pd.read_parquet(LABEL_FILE)
    cal = sorted(lab["date"].unique())
    R = {"seed": SEED}

    # 1) 잘라내기
    full = load_prices()
    picks = sorted(rng.sample(cal[:-1], 20))
    trunc = []
    for d in picks:
        cut = full[full["basDt"] <= d].copy()
        cut["is_common"] = common_mask(cut)
        cut = add_top500(cut, sorted(cut["basDt"].unique()))
        a = set(cut[(cut["basDt"] == d) & cut["top500"]]["srtnCd"])
        b = set(lab[(lab["date"] == d) & lab["top500"]]["code"])
        trunc.append({"date": d, "same": a == b, "n_cut": len(a), "n_label": len(b), "diff": len(a ^ b)})
    R["truncation"] = {"all_same": all(t["same"] for t in trunc), "rows": trunc}

    # 2) 무작위 30줄 손으로 따라가기 (원자료만 사용, 정답표의 계산 코드를 쓰지 않음)
    scored = lab[lab["label"].isin(["상승", "하락", "보합"])]
    rows = scored.sample(30, random_state=SEED)
    raw_dates = sorted(p.name[:8] for p in RAW_DIR.glob("*.json.gz") if DEV_START <= p.name[:8] <= DEV_END)
    cache = {}
    def day(d):
        if d not in cache:
            cache[d] = raw_day(d)
        return cache[d]
    manual = []
    for _, r in rows.iterrows():
        i = raw_dates.index(r["date"])
        today = day(r["date"])[r["code"]]
        j = i + 1
        prev_close = float(today["clpr"])
        reset = False
        while True:
            it = day(raw_dates[j]).get(r["code"])
            if float(it["clpr"]) != prev_close + float(it["vs"]):
                reset = True
            if int(it["trqu"]) > 0:
                break
            prev_close = float(it["clpr"])
            j += 1
        diff = float(it["clpr"]) - float(today["clpr"])
        mine = "제외" if reset else ("상승" if diff > 0 else "하락" if diff < 0 else "보합")
        manual.append({"date": r["date"], "code": r["code"], "name": r["name"], "today_close": today["clpr"],
                       "target_date": raw_dates[j], "target_close": it["clpr"], "target_fltRt": it["fltRt"],
                       "manual": mine, "table": r["label"], "table_target": r["target_date"], "match": mine == r["label"] and raw_dates[j] == r["target_date"]})
    R["manual30"] = {"all_match": all(m["match"] for m in manual), "rows": manual}

    # 3) 휴장일·주말
    d0 = date(2020, 1, 2)
    weekdays = []
    while d0 <= date(2025, 12, 31):
        if d0.weekday() < 5:
            weekdays.append(d0.strftime("%Y%m%d"))
        d0 += timedelta(days=1)
    holidays = sorted(set(weekdays) - set(cal))
    weekend_rows = int(pd.to_datetime(lab["date"]).dt.day_of_week.ge(5).sum())
    R["holiday"] = {"weekday_holidays": len(holidays), "examples": holidays[:10],
                    "label_rows_on_holidays": int(lab["date"].isin(holidays).sum()),
                    "label_rows_on_weekends": weekend_rows,
                    "target_dates_on_holidays": int(lab["target_date"].isin(holidays).sum())}

    (REPO / "docs" / "predict" / "01_checks.json").write_text(json.dumps(R, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"truncation_all_same": R["truncation"]["all_same"], "manual30_all_match": R["manual30"]["all_match"], "holiday": R["holiday"]}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
