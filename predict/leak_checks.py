"""미래 훔쳐보기 검사 1~3 (사전기록 7장) + 미국·한국 날짜 짝짓기 표.

실행: python -m predict.leak_checks   → docs/predict/02_checks.json
시험: predict/tests/test_leak.py 가 같은 함수를 부른다.
"""
from __future__ import annotations

import json
import random
from datetime import date

import numpy as np
import pandas as pd

from predict.config import REPO, SEED
from predict.data_access import load_prices
from predict.features import (ALL_FEATURES, FX_TICKERS, US_TICKERS, build_features, known_at, krx_calendar,
                              load_overseas, run_time, truncate_inputs)

LEFT_KEEP = 150   # 잘라내기 때 왼쪽은 D 앞 150거래일만 남긴다(값은 최대 61줄 앞까지만 봄 → 결과가 같아야 함)


def _d(s: str) -> date:
    s = s.replace("-", "")
    return date(int(s[:4]), int(s[4:6]), int(s[6:]))


def registry_check(prices, ov, cal, version: str, leak_test: bool = False) -> list[str]:
    """모든 값이 실행 시각 전에 알려졌는지. 위반 목록(최대 20개)을 돌려준다."""
    f, used, kr_dates = build_features(prices, ov, cal, version, leak_test=leak_test, return_used=True)
    cols = [c for c in f.columns if c not in ("date", "code")]
    bad = []
    for c in cols:
        for i, d in enumerate(kr_dates):
            dd = _d(d)
            rt = run_time(dd, version)
            try:
                if c in US_TICKERS:
                    u = used[c][i]
                    if u is None:
                        continue
                    k = known_at(c, dd, version, us_date=_d(u))
                elif c in FX_TICKERS:
                    u = used[c][i]
                    if u is None:
                        continue
                    k = known_at(c, dd, version, fx_date=_d(u))
                else:
                    k = known_at(c, dd, version)
            except KeyError as e:
                bad.append(f"{c}: 등록표에 없음 ({e})")
                break
            if k > rt:
                bad.append(f"{c} {d}: 알려지는 때 {k:%Y-%m-%d %H:%M} > 실행 {rt:%Y-%m-%d %H:%M}")
                break
            if c not in US_TICKERS and c not in FX_TICKERS and i > 5:
                break   # 국내 값은 날짜와 무관하게 같은 규칙 → 앞 몇 날만 보면 충분
        if len(bad) >= 20:
            break
    return bad


def truncation_check(prices, ov, cal, version: str, dates: list[str], leak_test: bool = False) -> list[dict]:
    full = build_features(prices, ov, cal, version, leak_test=leak_test)
    cal_dates = sorted(prices["basDt"].unique())
    rows = []
    for d in dates:
        i = cal_dates.index(d)
        left = cal_dates[max(0, i - LEFT_KEEP)]
        p, o = truncate_inputs(prices, ov, d, version)
        p = p[p["basDt"] >= left]
        cut = build_features(p, o, cal, version, leak_test=leak_test)
        a = full[full["date"] == d].set_index("code").sort_index()
        b = cut[cut["date"] == d].set_index("code").sort_index()
        same_rows = a.index.equals(b.index)
        diff_cols = []
        if same_rows:
            for c in a.columns:
                if c == "date":
                    continue
                x, y = a[c].to_numpy(), b[c].to_numpy()
                eq = (x == y) | (np.isnan(x) & np.isnan(y)) | np.isclose(x, y, rtol=1e-5, atol=1e-6, equal_nan=True)
                if not eq.all():
                    diff_cols.append(f"{c}({int((~eq).sum())})")
        rows.append({"date": d, "rows": int(len(a)), "same_rows": bool(same_rows), "diff_cols": diff_cols,
                     "same": bool(same_rows and not diff_cols)})
    return rows


def pairing_table(prices, ov, cal) -> dict:
    """미국 날짜 짝짓기: 저녁판 짝이 '한국 D 하루 전 달력일'인지, 아침판 짝이 'D 당일'인지 센다."""
    _, used_e, kr = build_features(prices, ov, cal, "evening", return_used=True)
    _, used_m, _ = build_features(prices, ov, cal, "morning", return_used=True)
    res = {}
    for name, used, want in (("evening", used_e, -1), ("morning", used_m, 0)):
        u = used["spx"]
        cats = {"하루 전(정상)" if want == -1 else "당일(정상)": 0, "월요일→금요일": 0, "미국 휴장으로 더 앞": 0, "짝 없음": 0}
        examples = []
        for i, d in enumerate(kr):
            if u[i] is None:
                cats["짝 없음"] += 1
                continue
            gap = (_d(d) - _d(u[i])).days
            if gap == -want:
                cats[list(cats)[0]] += 1
            elif want == -1 and _d(d).weekday() == 0 and gap == 3:
                cats["월요일→금요일"] += 1
            else:
                cats["미국 휴장으로 더 앞"] += 1
                if len(examples) < 8:
                    examples.append(f"한국 {d} ↔ 미국 {u[i]}")
        res[name] = {"counts": cats, "examples": examples}
    # 한국은 쉬고 미국은 연 날(연휴 동안 미국 변화가 쌓이는 경우)
    us = set(ov["^GSPC"]["date"])
    kr_iso = {f"{d[:4]}-{d[4:6]}-{d[6:]}" for d in kr}
    only_us = sorted(x for x in us if x not in kr_iso and "2020-01-02" <= x <= "2025-12-30")
    res["미국만 연 날"] = {"count": len(only_us), "examples": only_us[:8]}
    return res


def main() -> None:
    prices = load_prices()
    cal = krx_calendar(prices)
    ov = load_overseas()
    rng = random.Random(SEED + 1)   # 20261218
    dates = sorted(prices["basDt"].unique())
    picks = sorted(rng.sample(dates[LEFT_KEEP:], 20))
    out = {"seed": SEED + 1, "dates": picks}
    for v in ("evening", "morning"):
        out[f"registry_{v}"] = registry_check(prices, ov, cal, v)
        out[f"truncation_{v}"] = truncation_check(prices, ov, cal, v, picks)
    out["alarm_registry"] = registry_check(prices, ov, cal, "evening", leak_test=True)
    out["alarm_truncation"] = truncation_check(prices, ov, cal, "evening", picks[:3], leak_test=True)
    out["shift_registry"] = registry_check(prices, ov, cal, "evening_shift")
    out["pairing"] = pairing_table(prices, ov, cal)
    summary = {
        "registry_evening_ok": not out["registry_evening"], "registry_morning_ok": not out["registry_morning"],
        "truncation_evening_all_same": all(r["same"] for r in out["truncation_evening"]),
        "truncation_morning_all_same": all(r["same"] for r in out["truncation_morning"]),
        "alarm_registry_fails": bool(out["alarm_registry"]),
        "alarm_truncation_fails": not all(r["same"] for r in out["alarm_truncation"]),
        "shift_registry_fails": bool(out["shift_registry"]),
    }
    out["summary"] = summary
    (REPO / "docs" / "predict" / "02_checks.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"summary": summary, "alarm": out["alarm_registry"][:2], "alarm_trunc": out["alarm_truncation"],
                      "shift": out["shift_registry"][:2], "pairing": out["pairing"]}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
