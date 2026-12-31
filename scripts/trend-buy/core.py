# -*- coding: utf-8 -*-
"""
추세선 매수가 — 자료 다듬기와 한 종목 계산 (순수 함수, 네트워크·저장소 접근 없음)

규칙은 모든 종목에 똑같이 적용하고 종목별로 손대지 않는다. 바꾸면 과거 시험(backtest.py)을 다시 돌리고 selftest.py 를 통과시킨다.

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
 1) 터널(하단선·상단선)과 저점선: tunnel.py 맨 위 설명
 2) 상태(state): 저점선·하단선보다 3% 넘게 아래, 선에서 -3%~+5%(NEAR), 터널 안, 터널 위
 단기선(recent, 2026-12-31): 최근 3년의 마지막 큰 고점·저점부터 지금까지만 보고 같은 방법으로 그은 선. 화면에 보여 주기만 하고 상태·알림에는 쓰지 않는다
 3) 선은 끝난 주까지의 주봉 종가로 긋고, 지금 종가는 그날 자리의 선 값과 견준다 (at_ms: 날마다 조금씩 움직이는 곧은 선)
가격 단위는 원(한국) / 달러(미국), 분할 반영 종가, 배당 미반영.
"""
import numpy as np
import tunnel

MIN_DAYS = 756        # 선을 긋는 최소 거래일(3년)
HALT_RUN = 60
NEAR, BELOW = 0.05, 0.03   # 선 위 5% 부터 아래 3% 까지를 "가까움"으로 본다 (lib/trend-alert.ts 와 같은 값)

# 야후 한국 자료에 통째로 없는 거래일
KR_MISSING = ("2022-01-03", "2025-09-19")

# 미국은 가격제한폭이 없어 실제 폭락일 수 있다. 회사는 그대로인데 주가만 무너진 종목은 끊지 않는다
# (AIG·HIG 2008년 금융위기, PWR 2002년 급락).
US_REAL_CRASH = {"AIG", "HIG", "PWR"}

# 자동으로 거를 수 없는 회사 변경. 근거 없이 추가하지 않는다.
MANUAL_START = {
    "035900.KQ": ("2010-12-27", "JYP가 최대주주가 된 날. 그전에는 다른 회사(제이튠엔터테인먼트, 세이텍)였습니다."),
}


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


def state_of(p, lower, upper, low):
    if low is not None and p < low * (1 - BELOW): return "under"
    if low is not None and p <= low * (1 + NEAR): return "low"
    if p < lower * (1 - BELOW): return "between"
    if p <= lower * (1 + NEAR): return "lower"
    return "in" if p <= upper else "over"


def analyze(symbol, market, days, close, vol, today, calm=frozenset(), ref=None):
    """한 종목 계산. 선을 못 내면 hold 에 이유를 넣는다."""
    days = np.asarray(days, dtype=str); close = np.asarray(close, float); vol = np.nan_to_num(np.asarray(vol, float))
    ok = close > 0; days, close, vol = days[ok], close[ok], vol[ok]
    out = dict(symbol=symbol, market=market, dataStart=str(days[0]), date=str(days[-1]), price=float(close[-1]), days=int(len(close)),
               turnover=float(np.mean(close[-20:] * vol[-20:])))
    days, close, vol, cut, fix = repair(symbol, market, days, close, vol, calm, ref)
    s, why, when = trim(symbol, market, days, close, vol, calm)
    out.update(cut=[x for x in cut if x >= days[s]], fix=[x for x in fix if x[0] > days[s]])   # 차트가 같은 가격을 그리게
    d, v, u = days[s:], close[s:], vol[s:]
    out.update(start=str(d[0]), trim=why, trimDate=when, n=int(len(v)))
    age = (np.datetime64(today) - np.datetime64(out["date"])).astype(int)
    if age > 10 or (len(u) >= 5 and (u[-5:] == 0).all()): return {**out, "hold": "halted"}
    if len(v) < MIN_DAYS: return {**out, "hold": "short"}
    return {**lines(out, d, v, today), "_dv": (d, v)}


def at_ms(day, w0):
    """날짜의 주 번호(소수). 금요일이 정수다. 화면의 lib/trend-buy-format.ts linesAt 과 같은 식이라 차트·목록·알림의 선 값이 모두 같다"""
    return ((np.datetime64(day) - np.datetime64(w0)).astype(int) - 4) / 7


def _fields(f, wd, wc, wx, w0, day):
    """tunnel.fit 결과를 저장할 칸으로. day = 선 값을 적을 날짜. 장기선과 단기선이 같이 쓴다"""
    pt = lambda i: [str(wd[i]), float(wc[i])]; pts = lambda a: [pt(i) for i in a]
    on = lambda i, c: pt(i) if f["onclose"] else [str(wd[i]), float(np.exp(c + f["sl"] * wx[i]))]   # HTS 에 찍을 점
    base, other = (f["U"], f["L"]) if f["up"] else (f["L"], f["U"])
    w = at_ms(day, w0); at = lambda c: None if c is None else float(np.exp(c + f["sl"] * w))
    lower, upper, low = at(f["L"]), at(f["U"]), at(f["D"])
    return dict(w0=w0, weekEnd=str(wd[-1]), sl=f["sl"], L=f["L"], U=f["U"], D=f["D"], top=f["top"], count=f["count"], nl=len(f["tl"]), nu=len(f["tu"]), nd=len(f["td"]),
               base="upper" if f["up"] else "lower", p1=on(f["i"], base), p2=on(f["j"], base), p3=on(f["k"], other), onclose=f["onclose"], p4=None if f["p4"] is None else pt(f["p4"]),
               tl=pts(f["tl"]), tu=pts(f["tu"]), td=pts(f["td"]), lower=lower, upper=upper, low=low, slope=float(np.exp(f["sl"] * 365.25 / 7) - 1))


def lines(out, d, v, today):
    """out 에 터널·저점선을 더한다. d, v = 선을 긋는 자료의 날짜와 종가(하루치든 주마다 마지막 값이든 된다)"""
    wd, wc, wx, w0 = tunnel.weekly(d, v, today); f = tunnel.fit(np.log(wc), wx) if len(wc) else None
    if f is None: return {**out, "hold": "nolines"}
    out.update(_fields(f, wd, wc, wx, w0, out["date"]))
    return {**out, "hold": None, "state": state_of(out["price"], out["lower"], out["upper"], out["low"])}


RECENT_WEEKS, RECENT_NEW, OFF = 156, 26, .03


def recent_start(c):
    """(시작 위치, 고점인가). 최근 주봉 156개의 최고·최저 종가 가운데 나중 것. 마지막 주봉에서 26개 이내면 이전 것"""
    n = len(c); hi, lo = n - 1 - int(np.argmax(c[::-1])), n - 1 - int(np.argmin(c[::-1]))   # 같은 값이 여럿이면 나중 주
    i = max(hi, lo) if n - 1 - max(hi, lo) > RECENT_NEW else min(hi, lo)
    return i, i == hi


def recent(d, v, today, day, price):
    """단기선과 1년 등락. 장기선과 같은 규칙에 두 가지만 다르다(2026-12-31 태양님 승인):
    두 점 사이 최소 주 수 = 구간 주봉 수 / 4, 고점에서 시작하면 내려가는 터널만·저점에서 시작하면 올라가는 터널만 본다.
    방향 조건이 없으면 고점에서 48% 내린 삼성전자의 단기선이 상승으로 나왔다. 매수가·상태·알림에는 쓰지 않는다(과거 시험에서 우위 없음)"""
    wd, wc, wx, w0 = tunnel.weekly(d, v, today)
    if not len(wc): return None, None
    j = int(np.searchsorted(wx, wx[-1] - 52, "right")) - 1   # 거래가 없던 주가 있어도 달력으로 52주 전(그 주가 비었으면 바로 앞 주)
    year = float(price / wc[j] - 1) if j >= 0 else None
    wd, wc, wx = wd[-RECENT_WEEKS:], wc[-RECENT_WEEKS:], wx[-RECENT_WEEKS:]; i, peak = recent_start(wc); wd, wc, wx = wd[i:], wc[i:], wx[i:]
    out = dict(start=str(wd[0]), peak=peak, weeks=len(wc)); side = dict(hi_s=-1e-9) if peak else dict(lo_s=1e-9)
    f = tunnel.fit(np.log(wc), wx, gap=len(wc) / 4, **side)
    if f is None: return {**out, "hold": "nolines"}, year
    out.update(_fields(f, wd, wc, wx, w0, day))
    return {**out, "hold": None, "pos": 1 if price > out["upper"] * (1 + OFF) else -1 if price < out["lower"] * (1 - OFF) else 0}, year


def low_by_day(out, d, v, days):
    """days 의 날마다 "그 주가 시작하기 전에 이미 그어져 있던" 저점선 값과 그 선의 기울기 {날짜: (값, 주당 기울기)}. 저점선이 없으면 뺀다.
    토요일 계산은 막 끝난 주까지 넣어 선을 다시 긋는다. 금요일 저가를 그 새 선과 견주면 그날에는 없던 선에 닿았다고 하게 된다"""
    got = {}; res = {}
    for x in days:
        mon = np.datetime64(x) - (np.datetime64(x).astype(int) + 3) % 7; key = str(mon)
        if key not in got:
            if out.get("weekEnd") and np.datetime64(out["weekEnd"]) >= mon - 7 and np.datetime64(out["weekEnd"]) < mon: got[key] = (out["w0"], out["sl"], out["D"])
            else:
                wd, wc, wx, w0 = tunnel.weekly(d, v, key); f = tunnel.fit(np.log(wc), wx) if len(wc) else None
                got[key] = (w0, f["sl"], f["D"]) if f else None
        g = got[key]
        if g and g[2] is not None: res[x] = (float(np.exp(g[2] + g[1] * at_ms(x, g[0]))), g[1])
    return res


def analyze_stored(symbol, market, e, J, today, cal):
    """보관함 일봉(stored.py)으로 계산한다. cal = 그 시장이 열린 최근 날들"""
    import stored
    R = J["r"]; W = stored.weeks(e, J); last = R[-1]
    out = dict(symbol=symbol, market=market, src="stored", dataStart=e["first"], date=J["date"], price=float(last[4]), days=e["n"], turnover=float(np.mean([r[4] * r[5] for r in R[-20:]])), cut=[], fix=[],
               start=e["start"], trim=e["trim"], trimDate=e["when"], n=e["n"] + sum(r[0] > e["r"][-1][0] for r in R),
               bars=dict(k=J["k"], asof=e["r"][-1][0], tail=[[r[0], *(float(f"{x:.8g}") for x in r[1:5]), round(r[5]), r[6]] for r in R if r[0] > e["r"][-1][0]]))
    if (np.datetime64(today) - np.datetime64(last[0])).astype(int) > 10 or (len(cal) >= 5 and last[0] < cal[-5]): return {**out, "hold": "halted"}
    if out["n"] < MIN_DAYS: return {**out, "hold": "short"}
    d = np.array([x[0] for x in W]); v = np.array([x[1] for x in W], float)
    return {**lines(out, d, v, today), "_dv": (d, v)}


def touch_days(r, rows, cal):
    """알림이 판단할 최근 날들 [날짜, 시가|None, 저가, 종가, 앞 거래일 종가, 그날 유효했던 저점선, 올라가는 선 1·내려가는 선 0, 확정 1·잠정 0]. rows: [날짜,시,고,저,종,거래량,확정]"""
    if r.get("hold") or r.get("_dv") is None: return []
    at = {x[0]: i for i, x in enumerate(rows)}; days = [x for x in cal if at.get(x, 0) > 0 and rows[at[x]][3]]
    line = low_by_day(r, *r["_dv"], days); g = lambda x: None if x is None else float(f"{x:.8g}")
    return [[x, g(rows[at[x]][1]), g(rows[at[x]][3]), g(rows[at[x]][4]), g(rows[at[x] - 1][4]), g(line[x][0]), int(line[x][1] > 0), rows[at[x]][6]] for x in days if x in line]
