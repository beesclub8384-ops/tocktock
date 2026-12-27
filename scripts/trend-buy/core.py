# -*- coding: utf-8 -*-
"""
추세선 매수가 — 계산 규칙 (순수 함수, 네트워크·저장소 접근 없음)

규칙은 모든 종목에 똑같이 적용하고 종목별로 손대지 않는다. 바꾸면 verify.py 를 다시 돌린다.

 0) 자료 다듬기(trim): 아래 일이 있었으면 그 뒤 자료만 쓴다.
    - 옛 가격과 끊긴 것으로 보이는 하루 변동: 한국은 가격제한폭 초과, 미국은 +100% 또는 -60% 초과(US_REAL_CRASH 제외).
      감자·병합·분사·재상장으로 옛 가격과 이어지지 않는 자리다. 야후가 종가를 하루 멈췄다가
      이틀치를 한꺼번에 반영하는 일이 있어, 직전 종가가 거래량이 있는데도 그대로면 이틀치 제한폭으로 본다
    - 60거래일 이상 이어진 거래정지: 합병·감자·회사 변경이 많은 자리
    - MANUAL_START: 자동으로 못 거르는 회사 변경(근거를 옆에 적는다)
 1) 중심선 = ln(종가)를 시간에 대해 그은 50% 분위수 직선, 하단선 = 5% 분위수 직선
 2) 과거 저점: 1년(252거래일) 최저 종가를 새로 쓰거나 직전 확인 뒤 고점보다 40% 내려오면 후보,
    후보 기간 최저 종가에서 ln 상승이 (최근 1년 월변동성 x 2) 이상이면 그 최저 종가를 저점으로 확인
 3) 저점 자리 비율 k = 확인된 저점마다 (저점 종가 / 저점 날 전까지 자료로 그은 중심선)의 가운데 값. 최대 1
 4) 저점 자리선 = 중심선 x k. 1차 매수선 = 저점 자리선과 하단선 중 높은 쪽, 2차 = 낮은 쪽
 5) 종가가 1차 매수선의 절반보다 낮으면 추세에서 벗어난 것으로 보고 매수선을 내지 않는다(offtrend)
가격 단위는 원(한국) / 달러(미국), 분할 반영 종가, 배당 미반영.
"""
import numpy as np
from numba import njit

YEAR = 252
MIN_DAYS = 756        # 매수선을 내는 최소 거래일(3년)
MIN_CENTER = 504      # 저점 날 중심선을 그을 최소 거래일(2년)
MIN_LOWS = 3
DROP = 0.40
K_VOL = 2.0
HALT_RUN = 60
OFF = 0.5
NEAR = 0.10           # 1차 매수선 위 10% 이내 = 가까움

# 미국은 가격제한폭이 없어 실제 폭락일 수 있다. 회사는 그대로인데 주가만 무너진 종목은 끊지 않는다
# (AIG·HIG 2008년 금융위기, PWR 2002년 급락).
US_REAL_CRASH = {"AIG", "HIG", "PWR"}

# 자동으로 거를 수 없는 회사 변경. 근거 없이 추가하지 않는다.
MANUAL_START = {
    "035900.KQ": ("2010-12-27", "JYP가 최대주주가 된 날. 그전에는 다른 회사(제이튠엔터테인먼트, 세이텍)였습니다."),
}


@njit(cache=True)
def _irls(t, y, q, a, b, iters):
    n = len(t)
    for _ in range(iters):
        s0 = s1 = s2 = r0 = r1 = 0.0
        for i in range(n):
            r = y[i] - a - b * t[i]
            w = (q if r > 0 else 1 - q) / max(abs(r), 1e-5)
            s0 += w; s1 += w * t[i]; s2 += w * t[i] * t[i]; r0 += w * y[i]; r1 += w * t[i] * y[i]
        d = s0 * s2 - s1 * s1
        if d <= 0: break
        na = (s2 * r0 - s1 * r1) / d; nb = (s0 * r1 - s1 * r0) / d
        done = abs(na - a) < 1e-8 and abs(nb - b) < 1e-8
        a, b = na, nb
        if done: break
    return a, b


def qline(t, y, q, start=None, iters=3000):
    """ln 가격의 q 분위수 직선 (a, b): ln(price) = a + b * t(년)"""
    if start is None:
        b, a = np.polyfit(t, y, 1)
    else:
        a, b = start
    return _irls(np.asarray(t, float), np.asarray(y, float), q, float(a), float(b), iters)


def day_limit(market, day):
    """한국 하루 가격제한폭"""
    if day >= "2015-06-15": return 0.30
    if market == "KOSDAQ" and day < "2005-03-28": return 0.12
    return 0.15


def events(symbol, market, days, close, vol):
    """옛 자료와 끊어야 하는 자리 [(시작 위치, 이유, 날짜)] — 날짜 순. 각 자리는 그날까지의 자료만으로 정해진다"""
    out = []
    r = close[1:] / close[:-1] - 1
    if market in ("KOSPI", "KOSDAQ"):
        for i in np.flatnonzero(np.abs(r) > 0.12):
            lim = day_limit(market, days[i + 1])
            up, dn = lim, -lim
            if i >= 1 and close[i] == close[i - 1] and vol[i] > 0: up, dn = (1 + lim) ** 2 - 1, (1 - lim) ** 2 - 1
            if r[i] > up + 0.015 or r[i] < dn - 0.015: out.append((int(i) + 1, "jump", str(days[i + 1])))
    elif symbol not in US_REAL_CRASH:
        for i in np.flatnonzero((r > 1.0) | (r < -0.6)): out.append((int(i) + 1, "jump", str(days[i + 1])))
    run = 0
    for i in range(len(close)):
        if vol[i] == 0 and (i == 0 or close[i] == close[i - 1]):
            run += 1
        else:
            if run >= HALT_RUN: out.append((i, "halt", str(days[i])))
            run = 0
    if symbol in MANUAL_START:
        d, _ = MANUAL_START[symbol]
        out.append((int(np.searchsorted(days, d)), "manual", d))
    return sorted(out)


def trim(symbol, market, days, close, vol):
    """(시작 위치, 이유, 이유가 된 날짜) — 마지막으로 끊은 자리"""
    e = [x for x in events(symbol, market, days, close, vol) if x[0] > 0]
    return e[-1] if e else (0, None, None)


def years(days):
    d = np.asarray(days, dtype="datetime64[D]")
    return (d - d[0]).astype(float) / 365.25


@njit(cache=True)
def _lows(v, mv, low1y):
    ev = []
    active = False; pk = v[0]; tr = 0
    for i in range(len(v)):
        if not active:
            pk = max(pk, v[i])
            if not np.isnan(mv[i]) and (v[i] <= low1y[i] or v[i] / pk - 1 <= -0.40):
                active = True; tr = i
        elif v[i] < v[tr]:
            tr = i
        elif np.log(v[i] / v[tr]) >= 2.0 * mv[i]:
            ev.append((tr, i)); active = False; pk = v[i]
    return ev


def month_vol(y):
    """최근 252거래일(최소 200개) 일간 로그수익률 표준편차 x sqrt(21)"""
    r = np.r_[np.nan, np.diff(y)]; n = len(y); out = np.full(n, np.nan)
    x = np.nan_to_num(r); c1 = np.r_[0, np.cumsum(x)]; c2 = np.r_[0, np.cumsum(x * x)]
    for i in range(200, n):
        a = max(1, i - YEAR + 1); m = i - a + 1
        s = c1[i + 1] - c1[a]; q = c2[i + 1] - c2[a]
        out[i] = np.sqrt(max(0.0, (q - s * s / m) / (m - 1)) * 21)
    return out


def rolling_min(v, n=YEAR):
    from numpy.lib.stride_tricks import sliding_window_view
    out = np.full(len(v), -np.inf)
    if len(v) >= n: out[n - 1:] = sliding_window_view(v, n).min(1)
    return out


def find_lows(v):
    if len(v) < YEAR: return []
    return [(int(a), int(b)) for a, b in _lows(v, month_vol(np.log(v)), rolling_min(v))]


def analyze(symbol, market, days, close, vol, today):
    """한 종목 계산. 매수선을 못 내면 hold 에 이유를 넣는다."""
    days = np.asarray(days, dtype=str); close = np.asarray(close, float); vol = np.nan_to_num(np.asarray(vol, float))
    ok = close > 0; days, close, vol = days[ok], close[ok], vol[ok]
    out = dict(symbol=symbol, market=market, dataStart=str(days[0]), date=str(days[-1]), price=float(close[-1]), days=int(len(close)))
    s, why, when = trim(symbol, market, days, close, vol)
    d, v, u = days[s:], close[s:], vol[s:]
    out.update(start=str(d[0]), trim=why, trimDate=when, n=int(len(v)))
    age = (np.datetime64(today) - np.datetime64(out["date"])).astype(int)
    if age > 10 or (len(u) >= 5 and (u[-5:] == 0).all()): return {**out, "hold": "halted"}
    if len(v) < MIN_DAYS: return {**out, "hold": "short"}
    y, t = np.log(v), years(d)
    a, b = qline(t, y, .5); a5, b5 = qline(t, y, .05)
    out.update(a=a, b=b, a5=a5, b5=b5)
    lows = []
    for lo, cf in find_lows(v):
        ratio = None
        if lo >= MIN_CENTER:
            ca, cb = qline(t[:lo], y[:lo], .5); ratio = float(v[lo] / np.exp(ca + cb * t[lo]))
        after = v[cf + 1: cf + 1 + YEAR]
        res = "broken" if len(after) and after.min() < v[lo] else ("kept" if len(after) == YEAR else "wait")
        lows.append(dict(d=str(d[lo]), p=float(v[lo]), cd=str(d[cf]), cp=float(v[cf]), k=ratio, r=res))
    out["lows"] = lows
    if b <= 0: return {**out, "hold": "downtrend"}
    ks = [x["k"] for x in lows if x["k"] is not None]
    if len(ks) < MIN_LOWS: return {**out, "hold": "fewlows"}
    k = min(1.0, float(np.median(ks))); T = t[-1]
    seat, low = float(np.exp(a + b * T) * k), float(np.exp(a5 + b5 * T))
    b1, b2 = max(seat, low), min(seat, low); p = out["price"]
    if p < b1 * OFF: return {**out, "hold": "offtrend"}
    state = "below2" if p <= b2 else "below1" if p <= b1 else "near" if p <= b1 * (1 + NEAR) else "wait"
    return {**out, "hold": None, "k": k, "kRaw": float(np.median(ks)), "nk": len(ks), "center": float(np.exp(a + b * T)), "buy1": b1, "buy2": b2, "state": state}
