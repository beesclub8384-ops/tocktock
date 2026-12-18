"""2단계 데이터 묶음 만들기 (docs/predict/02_사전기록.md 5장).

build_features(prices, overseas, calendar, version) → (date, code) 마다 값 한 줄.
- prices: 개발 구간 가격(load_prices()). 보통주 판별 전 전체 줄(기준가 재설정 계산에 앞 줄이 필요).
- overseas: load_overseas() 결과 {ticker: DataFrame(date 'YYYY-MM-DD', close)}
- calendar: krx_calendar() 결과 — 거래일 목록(가격 자료와 따로 만든 "미리 공지된" 달력)
- version: "evening"(저녁판) / "morning"(아침판) / "evening_shift"(검사 5 전용, 해외를 하루 앞당김 — 모델에 쓰지 않음)
- leak_test=True 이면 일부러 "내일 등락률"(next_ret)을 넣는다(검사 3 전용).

모든 값은 D일 또는 그 이전 줄만 보고 만든다(뒤 줄을 보는 계산은 next_ret 하나뿐이고, 그것은 경보 시험용).
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd

from predict.config import OUT_DIR, DEV_START, DEV_END
from predict.universe import common_mask

OVERSEAS_FILE = OUT_DIR / "overseas.json"
US_TICKERS = {"spx": "^GSPC", "ndx": "^IXIC", "sox": "^SOX", "vix": "^VIX", "oil": "CL=F", "us10y": "^TNX"}
FX_TICKERS = {"usdkrw": "KRW=X"}
DIFF_NOT_PCT = {"us10y"}  # 금리는 %포인트 차이

PRICE_FEATURES = ["r1", "r5", "r20", "r60", "vol20", "tv_ratio", "close_pos", "open_to_close", "gap_open"]
MARKET_FEATURES = ["mkt_up_ratio", "mkt_median", "rank_ret", "rank_tv"]
CAL_FEATURES = ["dow_tue", "dow_wed", "dow_thu", "dow_fri", "month_first3", "month_last3"]
OVERSEAS_FEATURES = list(US_TICKERS) + list(FX_TICKERS)
ALL_FEATURES = PRICE_FEATURES + MARKET_FEATURES + CAL_FEATURES + OVERSEAS_FEATURES

# ── 등록표: 값마다 "한국 시간으로 언제 알 수 있었나" ──
RUN_TIME = {"evening": (0, 20, 0), "morning": (1, 8, 30), "evening_shift": (0, 20, 0)}  # (D 기준 며칠 뒤, 시, 분)


def _kst(d: date, day_offset: int, h: int, m: int) -> datetime:
    return datetime(d.year, d.month, d.day, h, m) + timedelta(days=day_offset)


def known_at(feature: str, d: date, version: str, us_date: date | None = None, fx_date: date | None = None) -> datetime:
    """값이 알려지는 한국 시각. us_date/fx_date 는 그 값을 만든 해외 막대의 날짜(그 시장 날짜)."""
    if feature in PRICE_FEATURES or feature in MARKET_FEATURES:
        return _kst(d, 0, 18, 0)            # 거래소 종가 자료: D일 18:00 으로 등록
    if feature in CAL_FEATURES:
        return _kst(d, -30, 0, 0)           # 휴장일 달력은 미리 공지
    if feature in US_TICKERS:
        assert us_date is not None
        return _kst(us_date, 1, 7, 0)       # 미국 날짜 X 의 종가 → 한국 X+1일 07:00
    if feature in FX_TICKERS:
        assert fx_date is not None
        return _kst(fx_date, 1, 9, 0)       # 런던 날짜 X 막대가 끝나는 시각 = 한국 X+1일 09:00
    if feature == "next_ret":
        return _kst(d, 1, 18, 0)            # 다음 거래일 종가(경보 시험용) — 대략 D+1 (주말이면 더 늦음)
    raise KeyError(f"등록표에 없는 값: {feature}")


def run_time(d: date, version: str) -> datetime:
    off, h, m = RUN_TIME[version]
    return _kst(d, off, h, m)


# ── 달력 ──
def krx_calendar(prices: pd.DataFrame) -> list[str]:
    """거래일 목록(YYYYMMDD). '미리 공지된 휴장일 달력'을 대신한다:
    개발 자료(2020-01-02 ~ 2025-12-30)에 없는 평일을 휴장일로 보고, 12-31·1-1 은 거래소가 매년 쉬는 날로 본다.
    가격 자료를 잘라내도 이 달력은 바뀌지 않는다(따로 만든 입력)."""
    traded = set(prices["basDt"].unique())
    out = []
    d = date(2019, 12, 1)
    end = date(2026, 1, 31)
    first, last = DEV_START, DEV_END
    while d <= end:
        s = d.strftime("%Y%m%d")
        if d.weekday() < 5 and not (d.month == 12 and d.day == 31) and not (d.month == 1 and d.day == 1):
            if first <= s <= last:
                if s in traded:
                    out.append(s)
            else:
                out.append(s)   # 개발 구간 밖: 평일(연말·연초 휴장 제외)을 거래일로 봄
        d += timedelta(days=1)
    return out


def calendar_features(dates: pd.Series, cal: list[str]) -> pd.DataFrame:
    cal_s = pd.Series(cal)
    month = cal_s.str[:6]
    pos_in_month = cal_s.groupby(month).cumcount()
    size_month = cal_s.groupby(month).transform("size")
    first3 = dict(zip(cal_s, pos_in_month < 3))
    last3 = dict(zip(cal_s, pos_in_month >= size_month - 3))
    dt = pd.to_datetime(dates, format="%Y%m%d")
    dow = dt.dt.day_of_week.to_numpy()
    return pd.DataFrame({
        "dow_tue": (dow == 1).astype(np.float32),
        "dow_wed": (dow == 2).astype(np.float32),
        "dow_thu": (dow == 3).astype(np.float32),
        "dow_fri": (dow == 4).astype(np.float32),
        "month_first3": dates.map(first3).astype(np.float32).to_numpy(),
        "month_last3": dates.map(last3).astype(np.float32).to_numpy(),
    }, index=dates.index)


# ── 해외 ──
def load_overseas() -> dict[str, pd.DataFrame]:
    raw = json.loads(OVERSEAS_FILE.read_text(encoding="utf-8"))
    out = {}
    for t, v in raw.items():
        df = pd.DataFrame(v["rows"])[["date", "close"]]
        df = df.drop_duplicates("date", keep="last").sort_values("date").reset_index(drop=True)
        out[t] = df
    return out


def match_dates(kr_dates: list[str], ov_dates: np.ndarray, inclusive: bool) -> np.ndarray:
    """한국 날짜마다 짝지을 해외 날짜의 위치(없으면 -1). inclusive=False: 해외 날짜 < 한국 날짜, True: ≤."""
    kr_iso = np.array([f"{d[:4]}-{d[4:6]}-{d[6:]}" for d in kr_dates])
    side = "right" if inclusive else "left"
    idx = np.searchsorted(ov_dates, kr_iso, side=side) - 1
    return idx


def overseas_features(kr_dates: list[str], cal: list[str], overseas: dict[str, pd.DataFrame], version: str) -> tuple[pd.DataFrame, dict]:
    """한국 거래일마다 해외 값. 변화 = (오늘 짝 종가) 대비 (직전 한국 거래일 짝 종가).
    반환: (날짜별 표, 짝지은 해외 날짜 {name: array}) — 날짜는 등록표 검사에 쓴다."""
    cal_idx = {d: i for i, d in enumerate(cal)}
    prev_kr = [cal[cal_idx[d] - 1] if cal_idx.get(d, 0) > 0 else None for d in kr_dates]
    us_incl = version in ("morning", "evening_shift")
    fx_incl = version == "evening_shift"
    res = {}
    used = {}
    for name, tk in {**US_TICKERS, **FX_TICKERS}.items():
        s = overseas[tk]
        od = s["date"].to_numpy()
        oc = s["close"].to_numpy(dtype=float)
        incl = us_incl if name in US_TICKERS else fx_incl
        cur = match_dates(kr_dates, od, incl)
        prv = match_dates([p if p else "00000101" for p in prev_kr], od, incl)
        ok = (cur >= 0) & (prv >= 0) & np.array([p is not None for p in prev_kr])
        val = np.full(len(kr_dates), np.nan)
        if name in DIFF_NOT_PCT:
            val[ok] = oc[cur[ok]] - oc[prv[ok]]
        else:
            val[ok] = (oc[cur[ok]] / oc[prv[ok]] - 1) * 100
        res[name] = val
        used[name] = np.where(cur >= 0, od[np.maximum(cur, 0)], None)
    return pd.DataFrame(res, index=kr_dates), used


# ── 가격·시장 ──
def price_features(prices: pd.DataFrame, leak_test: bool = False) -> pd.DataFrame:
    df = prices.sort_values(["srtnCd", "basDt"]).reset_index(drop=True)
    g = df.groupby("srtnCd", sort=False)
    code = df["srtnCd"].to_numpy()
    prev_same = np.zeros(len(df), bool)
    prev_same[1:] = code[1:] == code[:-1]
    clpr = df["clpr"].to_numpy(dtype=float)
    vs = df["vs"].to_numpy(dtype=float)
    reset = np.zeros(len(df), bool)
    reset[1:] = prev_same[1:] & (clpr[:-1] + vs[1:] != clpr[1:])
    df["_reset"] = reset.astype(np.int32)
    df["_n"] = g.cumcount() + 1                          # 그 종목의 몇 번째 줄인가 (1부터)
    flt = df["fltRt"].to_numpy(dtype=float) / 100
    df["_lr"] = np.log1p(np.clip(flt, -0.99, None))
    out = pd.DataFrame({"basDt": df["basDt"], "srtnCd": df["srtnCd"]})
    out["r1"] = flt
    for k in (5, 20, 60):
        s = g["_lr"].rolling(k, min_periods=k).sum().reset_index(level=0, drop=True).sort_index()
        rs = g["_reset"].rolling(k, min_periods=k).sum().reset_index(level=0, drop=True).sort_index()
        v = np.expm1(s.to_numpy())
        bad = (rs.to_numpy() > 0) | (df["_n"].to_numpy() < k + 1)
        v[bad] = np.nan
        out[f"r{k}"] = v
    sd = g["fltRt"].rolling(20, min_periods=20).std().reset_index(level=0, drop=True).sort_index().to_numpy() / 100
    sd[df["_n"].to_numpy() < 21] = np.nan
    out["vol20"] = sd
    tv = df["trPrc"].to_numpy(dtype=float)                # 원
    prev_mean = g["trPrc"].transform(lambda x: x.shift(1).rolling(20, min_periods=20).mean()).to_numpy()
    out["tv_ratio"] = np.log((tv + 1) / (prev_mean + 1))
    hi, lo = df["hipr"].to_numpy(dtype=float), df["lopr"].to_numpy(dtype=float)
    rng = hi - lo
    out["close_pos"] = np.where(rng > 0, (clpr - lo) / np.where(rng > 0, rng, 1), np.nan)
    mkp = df["mkp"].to_numpy(dtype=float)
    out["open_to_close"] = np.where(mkp > 0, clpr / np.where(mkp > 0, mkp, 1) - 1, np.nan)
    base = clpr - vs
    out["gap_open"] = np.where((mkp > 0) & (base > 0), mkp / np.where(base > 0, base, 1) - 1, np.nan)
    if leak_test:
        nxt = np.full(len(df), np.nan)
        same_next = np.zeros(len(df), bool)
        same_next[:-1] = code[1:] == code[:-1]
        nxt[:-1] = np.where(same_next[:-1], flt[1:], np.nan)
        out["next_ret"] = nxt
    out["_common"] = common_mask(df).to_numpy()
    out["_traded"] = df["trqu"].to_numpy() > 0
    out["_trprc"] = tv
    return out


def market_features(pf: pd.DataFrame) -> pd.DataFrame:
    """보통주·그날 거래 있는 줄로 계산. 반환은 pf 와 같은 줄 순서."""
    m = pf["_common"] & pf["_traded"]
    sub = pf.loc[m, ["basDt", "r1", "_trprc"]]
    day = sub.groupby("basDt")["r1"]
    up = day.apply(lambda x: float((x > 0).mean()))
    med = day.median()
    out = pd.DataFrame(index=pf.index)
    out["mkt_up_ratio"] = pf["basDt"].map(up).to_numpy()
    out["mkt_median"] = pf["basDt"].map(med).to_numpy()
    out["rank_ret"] = np.nan
    out["rank_tv"] = np.nan
    out.loc[sub.index, "rank_ret"] = sub.groupby("basDt")["r1"].rank(method="average", pct=True).to_numpy()
    out.loc[sub.index, "rank_tv"] = sub.groupby("basDt")["_trprc"].rank(method="average", pct=True).to_numpy()
    return out


def build_features(prices: pd.DataFrame, overseas: dict[str, pd.DataFrame], cal: list[str], version: str,
                   leak_test: bool = False, return_used: bool = False):
    pf = price_features(prices, leak_test=leak_test)
    mf = market_features(pf)
    pf = pd.concat([pf, mf], axis=1)
    pf = pf[pf["_common"] & pf["_traded"]].reset_index(drop=True)   # 학습·채점에 쓰는 줄만 (보통주, 그날 거래 있음)
    cf = calendar_features(pf["basDt"], cal)
    kr_dates = sorted(pf["basDt"].unique())
    of, used = overseas_features(kr_dates, cal, overseas, version)
    pf = pd.concat([pf, cf], axis=1)
    pf = pf.join(of, on="basDt")
    cols = ["basDt", "srtnCd"] + ALL_FEATURES + (["next_ret"] if leak_test else [])
    out = pf[cols].rename(columns={"basDt": "date", "srtnCd": "code"})
    for c in out.columns[2:]:
        out[c] = out[c].astype(np.float32)
    if return_used:
        return out, used, kr_dates
    return out


def truncate_inputs(prices: pd.DataFrame, overseas: dict[str, pd.DataFrame], d: str, version: str):
    """잘라내기 검사용: 실행 시각 이후에 생기는 자료를 지운다.
    가격: D일 이후 줄 삭제. 해외: 실행 시각에 아직 끝나지 않은 막대 삭제."""
    p = prices[prices["basDt"] <= d]
    iso = f"{d[:4]}-{d[4:6]}-{d[6:]}"
    ov = {}
    for name, tk in {**US_TICKERS, **FX_TICKERS}.items():
        s = overseas[tk]
        if name in US_TICKERS:
            keep = s["date"] <= iso if version in ("morning", "evening_shift") else s["date"] < iso
        else:
            keep = s["date"] <= iso if version == "evening_shift" else s["date"] < iso
        ov[tk] = s[keep].reset_index(drop=True)
    return p, ov
