# -*- coding: utf-8 -*-
"""
추세선 매수가 — 계산 규칙 (순수 함수, 네트워크·저장소 접근 없음)

규칙은 모든 종목에 똑같이 적용하고 종목별로 손대지 않는다. 바꾸면 backtest.py 를 다시 돌리고 selftest.py 를 통과시킨다.

 0) 자료 다듬기(trim): 아래 일이 있었으면 그 뒤 자료만 쓴다.
    - 옛 가격과 끊긴 것으로 보이는 하루 변동: 한국은 가격제한폭 초과, 미국은 +100% 또는 -60% 초과(US_REAL_CRASH 와 거래량이 터지며 오른 날 제외).
      감자·병합·분사·재상장으로 옛 가격과 이어지지 않는 자리다. 야후가 종가를 하루 멈췄다가
      이틀치를 한꺼번에 반영하는 일이 있어, 직전 종가가 거래량이 있는데도 그대로면 이틀치 제한폭으로 본다.
      야후 자료가 시장 전체로 멈추거나 빠진 날(calm, KR_MISSING) 뒤에는 그 날 수만큼 제한폭을 넓힌다
      (2026-12-27 감사: 이것을 감자로 잘못 알아 멀쩡한 과거를 자른 종목이 200개 넘었다).
    - 자르기 전에 고칠 수 있는 것은 고친다(repair): 며칠 만에 제자리로 돌아온 튀는 값은 빼고,
      네이버 수정주가로는 그날이 보통 변동이면 야후 옛 가격에 비율을 곱해 잇는다
    - 60거래일 이상 이어진 거래정지: 합병·감자·회사 변경이 많은 자리
    - MANUAL_START: 자동으로 못 거르는 회사 변경(근거를 옆에 적는다)
 1) 중심선 = ln(종가)를 시간에 대해 그은 50% 분위수 직선, 하단선 = 5% 분위수 직선
 2) 과거 저점: 1년(252거래일) 최저 종가를 새로 쓰거나 직전 확인 뒤 고점보다 40% 내려오면 후보,
    후보 기간 최저 종가에서 ln 상승이 (최근 1년 월변동성 x 2) 이상이면 그 최저 종가를 저점으로 확인
 3) 저점 자리 비율 k = 확인된 저점마다 (저점 종가 / 저점 날 전까지 자료로 그은 중심선)의 가운데 값. 최대 1
 4) 저점 자리선 = 중심선 x k. 1차 매수선 = 저점 자리선과 하단선 중 높은 쪽, 2차 = 낮은 쪽
 5) 종가가 1차 매수선의 절반보다 낮거나, 1차 매수선이 지금까지의 최고 종가보다 높으면 추세에서 벗어난 것으로 보고 매수선을 내지 않는다(offtrend)
 6) 하단선이 중심선보다 위로 올라가면(crossed) 직선 하나로 흐름을 나타낼 수 없는 종목이라 매수선을 내지 않는다
 7) 그때의 매수선(past_lines): 21거래일마다 그날 전까지의 자료만으로 다시 그은 1차·2차. 차트의 과거 구간과
    "예전에 닿았을 때"(touches), 과거 시험(backtest.py)이 모두 이 선을 쓴다. 오늘 그은 선을 과거에 대지 않는다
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
STEP = 21             # 그때의 매수선을 다시 긋는 간격(거래일)
GAP = 126             # 한 번 닿은 뒤 이만큼 지나야 새로 닿은 것으로 센다
COST = 0.003          # 사고파는 비용
NEAR = 0.10           # 1차 매수선 위 10% 이내 = 가까움

# 야후 한국 자료에 통째로 없는 거래일
KR_MISSING = ("2022-01-03", "2025-09-19")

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


def calm_days(series):
    """야후 자료가 시장 전체로 멈춘 날. series = [(날짜들, 거래량들)]. 200종목 넘는 날 가운데 40% 이상이 거래량 0"""
    n, z = {}, {}
    for days, vol in series:
        for d, u in zip(days, vol):
            n[d] = n.get(d, 0) + 1
            if not u: z[d] = z.get(d, 0) + 1
    return frozenset(d for d, c in z.items() if n[d] >= 200 and c >= .4 * n[d])


def _span(days, close, vol, i, calm):
    """i 일 종가에서 i+1 일 종가까지가 실제로는 며칠치 변동인지"""
    k, j = 1, i
    while j > 0 and days[j] in calm and close[j] == close[j - 1]: k += 1; j -= 1
    k += sum(days[j] < m < days[i + 1] for m in KR_MISSING)
    if k == 1 and i >= 1 and close[i] == close[i - 1] and vol[i] > 0: k = 2
    return k


def _over(r, market, day, span):
    """그 기간에 정상으로 나올 수 있는 변동을 넘었는가. 야후 값의 작은 오차를 위로 5%p, 아래로 3%p 봐준다"""
    lim = day_limit(market, day)
    return r > (1 + lim) ** span - 1 + .05 or r < (1 - lim) ** span - 1 - .03


def jumps(symbol, market, days, close, vol, calm=frozenset()):
    """옛 가격과 끊긴 것으로 보이는 자리 i (i-1 일 → i 일)"""
    r = close[1:] / close[:-1] - 1
    if market in ("KOSPI", "KOSDAQ"):
        return [int(i) + 1 for i in np.flatnonzero(np.abs(r) > .12) if _over(r[i], market, days[i + 1], _span(days, close, vol, i, calm))]
    if symbol in US_REAL_CRASH: return []
    # 1990년 전 미국 자료는 -40% 를 넘는 하루 하락이 거의 모두 반영되지 않은 분할이다 (1987년 10월 폭락은 빼고)
    old = (np.asarray(days[1:]) < "1990-01-01") & (np.asarray([d[:7] for d in days[1:]]) != "1987-10")
    out = [int(i) + 1 for i in np.flatnonzero((r > 1.0) | (r < -.6) | (old & (r < -.4)))]
    # 거래량이 평소의 5배 넘게 터지며 오른 날은 병합이 아니라 실제 급등이다 (병합은 거래량을 늘리지 않는다)
    return [i for i in out if not (r[i - 1] > 1 and i > 20 and vol[i] > 5 * np.median(vol[i - 20:i]) > 0)]


def halts(close, vol):
    """거래량 0 에 종가도 그대로인 날이 60거래일 넘게 이어진 구간 [(시작, 끝 다음)]"""
    out, run = [], 0
    for i in range(len(close) + 1):
        if i < len(close) and vol[i] == 0 and (i == 0 or close[i] == close[i - 1]): run += 1
        else:
            if run >= HALT_RUN: out.append((i - run, i))
            run = 0
    return out


def repair(symbol, market, days, close, vol, calm=frozenset(), ref=None):
    """자르기 전에 고칠 수 있는 자리를 고친다. ref = 네이버 수정주가 {날짜: 원} (없으면 튀는 값만 뺀다)
    돌려주는 값: days, close, vol, 뺀 날짜들, [(이 날 전 가격에, 곱한 비율)]"""
    J = jumps(symbol, market, days, close, vol, calm); drop = []
    for a, b in zip(J, J[1:]):
        if b - a <= 5 and a >= 1 and abs(close[b] / close[a - 1] - 1) < .2 and not (drop and drop[-1] >= a): drop += range(a, b)
    if drop:
        cut = [str(days[i]) for i in drop]; keep = np.ones(len(days), bool); keep[drop] = False
        days, close, vol = days[keep], close[keep], vol[keep]
    else: cut = []
    fix = []
    if ref:
        close, vol = close.copy(), vol.copy()
        # 야후만 오래 멈춰 있고 네이버 가격은 움직였으면 거래정지가 아니다. 그 구간을 네이버 변동으로 채운다
        for a, b in halts(close, vol):
            base = ref.get(str(days[a - 1])) if a > 0 else None; got = [ref.get(str(d)) for d in days[a:b]]
            if base and len({x for x in got if x}) >= 5:
                last = 1.0
                for i, x in zip(range(a, b), got): last = x / base if x else last; close[i] = close[a - 1] * last; vol[i] = 1
                cut += [str(d) for d in days[a:b]]
        for i in reversed(jumps(symbol, market, days, close, vol, calm)):
            p, q = ref.get(str(days[i - 1])), ref.get(str(days[i]))
            if not p or not q or _over(q / p - 1, market, days[i], _span(days, close, vol, i - 1, calm)): continue
            f = float((close[i] / close[i - 1]) / (q / p)); close[:i] *= f; fix.append((str(days[i]), f))
    return days, close, vol, cut, fix


def events(symbol, market, days, close, vol, calm=frozenset()):
    """옛 자료와 끊어야 하는 자리 [(시작 위치, 이유, 날짜)] — 날짜 순. 각 자리는 그날까지의 자료만으로 정해진다"""
    out = [(i, "jump", str(days[i])) for i in jumps(symbol, market, days, close, vol, calm)]
    out += [(b, "halt", str(days[b])) for _, b in halts(close, vol) if b < len(close)]
    if symbol in MANUAL_START:
        d, _ = MANUAL_START[symbol]
        out.append((int(np.searchsorted(days, d)), "manual", d))
    return sorted(out)


def trim(symbol, market, days, close, vol, calm=frozenset()):
    """(시작 위치, 이유, 이유가 된 날짜) — 마지막으로 끊은 자리"""
    e = [x for x in events(symbol, market, days, close, vol, calm) if x[0] > 0]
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


def low_seats(y, t, lows):
    """저점마다 (저점 종가 / 저점 날 전까지 자료로 그은 중심선). 자료가 2년 안 되면 None"""
    out = []
    for lo, _ in lows:
        if lo < MIN_CENTER: out.append(None); continue
        a, b = qline(t[:lo], y[:lo], .5); out.append(float(np.exp(y[lo] - a - b * t[lo])))
    return out


def past_lines(v, y, t, lows, seats):
    """그때의 매수선. (1차, 2차) 배열 — 못 그은 날은 nan. i 일의 선은 그 칸이 시작된 날 전까지의 자료만 쓴다"""
    n = len(v); L1 = np.full(n, np.nan); L2 = np.full(n, np.nan); sa = sb = None
    for i in range(MIN_DAYS, n, STEP):
        g = [k for (_, cf), k in zip(lows, seats) if k is not None and cf < i]
        sa = qline(t[:i], y[:i], .5, sa, 400); sb = qline(t[:i], y[:i], .05, sb, 400)
        if len(g) < MIN_LOWS or sa[1] <= 0: continue
        x = slice(i, i + STEP); c, low = np.exp(sa[0] + sa[1] * t[x]), np.exp(sb[0] + sb[1] * t[x])
        p = c * min(1.0, float(np.median(g))); p[(low > c) | (np.maximum(p, low) > v[:i].max())] = np.nan   # 지금 매수선을 내지 않는 경우(5·6)와 같다
        L1[x], L2[x] = np.maximum(p, low), np.minimum(p, low)
    L1[np.isnan(L2)] = np.nan
    return L1, L2


def touches(v, L):
    """그때의 매수선 아래로 새로 내려온 날. 어제는 선 위, 오늘은 선 이하(1차의 절반 밑은 호출하는 쪽에서 nan 으로 뺀다)"""
    out = []; last = -10 ** 9
    for i in range(1, len(v) - 1):
        if v[i] <= L[i] and v[i-1] > L[i-1] and i - last >= GAP: out.append(i); last = i
    return out


def analyze(symbol, market, days, close, vol, today, calm=frozenset(), ref=None):
    """한 종목 계산. 매수선을 못 내면 hold 에 이유를 넣는다."""
    days = np.asarray(days, dtype=str); close = np.asarray(close, float); vol = np.nan_to_num(np.asarray(vol, float))
    ok = close > 0; days, close, vol = days[ok], close[ok], vol[ok]
    out = dict(symbol=symbol, market=market, dataStart=str(days[0]), date=str(days[-1]), price=float(close[-1]), days=int(len(close)))
    days, close, vol, cut, fix = repair(symbol, market, days, close, vol, calm, ref)
    s, why, when = trim(symbol, market, days, close, vol, calm)
    out.update(cut=[x for x in cut if x >= days[s]], fix=[x for x in fix if x[0] > days[s]])   # 차트가 같은 가격을 그리게
    d, v, u = days[s:], close[s:], vol[s:]
    out.update(start=str(d[0]), trim=why, trimDate=when, n=int(len(v)))
    age = (np.datetime64(today) - np.datetime64(out["date"])).astype(int)
    if age > 10 or (len(u) >= 5 and (u[-5:] == 0).all()): return {**out, "hold": "halted"}
    if len(v) < MIN_DAYS: return {**out, "hold": "short"}
    y, t = np.log(v), years(d)
    a, b = qline(t, y, .5); a5, b5 = qline(t, y, .05)
    out.update(a=a, b=b, a5=a5, b5=b5)
    lows = []
    L = find_lows(v); seats = low_seats(y, t, L)
    for (lo, cf), ratio in zip(L, seats):
        after = v[cf + 1: cf + 1 + YEAR]
        res = "broken" if len(after) and after.min() < v[lo] else ("kept" if len(after) == YEAR else "wait")
        lows.append(dict(d=str(d[lo]), p=float(v[lo]), cd=str(d[cf]), cp=float(v[cf]), k=ratio, r=res))
    out["lows"] = lows
    if b <= 0: return {**out, "hold": "downtrend"}
    if a5 + b5 * t[-1] > a + b * t[-1]: return {**out, "hold": "crossed"}
    ks = [x["k"] for x in lows if x["k"] is not None]
    if len(ks) < MIN_LOWS: return {**out, "hold": "fewlows"}
    k = min(1.0, float(np.median(ks))); T = t[-1]
    seat, low = float(np.exp(a + b * T) * k), float(np.exp(a5 + b5 * T))
    b1, b2 = max(seat, low), min(seat, low); p = out["price"]
    if p < b1 * OFF or b1 > v.max(): return {**out, "hold": "offtrend"}
    state = "below2" if p <= b2 else "below1" if p <= b1 else "near" if p <= b1 * (1 + NEAR) else "wait"
    L1, L2 = past_lines(v, y, t, L, seats)
    off = v < L1 * OFF; e1, e2 = np.where(off, np.nan, L1), np.where(off, np.nan, L2)
    day = (np.asarray(d, dtype="datetime64[D]") - np.datetime64(d[0])).astype(int)
    out["h"] = [[int(day[i]), float(L1[i]), float(L2[i])] if L1[i] == L1[i] else [int(day[i]), None, None] for i in range(MIN_DAYS, len(v), STEP)]
    for key, line in (("t1", e1), ("t2", e2)):
        hit = []
        for i in touches(v, line):
            j = i + 1; fut = v[j + 1: j + 1 + YEAR]; done = len(fut) == YEAR   # 다음 거래일 종가에 샀다고 본다
            hit.append([str(d[j]), float(v[j]), float(fut[-1] / v[j] - 1 - COST) if done else None, float(min(0, fut.min() / v[j] - 1)) if len(fut) else 0.0])
        out[key] = hit
    under = v <= np.minimum(np.exp(a5 + b5 * t), np.exp(a + b * t) * k)
    out["under2"] = int(len(v) if under.all() else np.argmin(under[::-1]))   # 2차 매수선 아래로 이어진 거래일 수 (오늘 선 기준)
    out["slope"] = float(np.exp(b) - 1)   # 중심선이 한 해에 오르는 비율
    return {**out, "hold": None, "k": k, "kRaw": float(np.median(ks)), "nk": len(ks), "center": float(np.exp(a + b * T)), "buy1": b1, "buy2": b2, "state": state}
