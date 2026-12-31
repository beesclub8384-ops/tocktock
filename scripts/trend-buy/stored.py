# -*- coding: utf-8 -*-
"""보관함의 보정 일봉으로 추세선을 계산하기 위한 자료 잇기 (순수 함수. numpy 도 쓰지 않는다)

entry: 일요일마다 price-history/bars.py 가 종목마다 만들어 두는 요약
  first 자료 첫날, start 선에 쓰는 첫날(60거래일 넘게 쉰 종목은 다시 거래된 날), trim·when 자른 이유와 날짜, n 쓰는 거래일 수
  w [[날짜, 종가]] 주마다 마지막 거래일 종가 (r 이 시작하는 주의 앞까지), r [[날짜, 시, 고, 저, 종, 거래량]] 최근 일봉
join: 매일 거래소·매일 자료와 야후의 최근 값을 뒤에 잇는다. 그사이 분할·권리락이 있으면 앞의 값을 모두 고쳐 눈금을 맞춘다
"""
from datetime import date, timedelta
from statistics import median

RECENT = 45
MANUAL = {"035900": "2010-12-27"}   # core.MANUAL_START 와 같은 자리 (회사가 바뀜)
EVENT, NOISE = .004, .015

week = lambda d: (date.fromisoformat(d).toordinal() + 6) // 7   # 월요일에 바뀐다

def entry(rows, breaks, symbol=None):
    """rows: [(날짜, 시|None, 고, 저, 종, 거래량, use)] 보정한 값, 날짜 순"""
    first = rows[0][0]; start, trim = first, None
    b = [x for x in breaks if x > first and x <= rows[-1][0]]
    if b: start, trim = b[-1], "halt"
    R = [r for r in rows if r[0] >= start]; k = max(0, len(R) - RECENT)
    while 0 < k < len(R) and week(R[k - 1][0]) == week(R[k][0]): k -= 1       # 주가 반으로 갈라지지 않게 월요일부터
    w = []
    for r in R[:k]:
        x = [r[0], float(f"{r[4]:.8g}")]
        if w and week(w[-1][0]) == week(r[0]): w[-1] = x
        else: w.append(x)
    g = lambda v: None if v is None else float(f"{v:.8g}")
    return dict(first=first, start=start, trim=trim, when=start if trim else None, n=len(R), w=w, r=[[r[0], g(r[1]), g(r[2]), g(r[3]), g(r[4]), round(r[5])] for r in R[k:]])

def clip(e, code):
    """회사가 바뀐 종목은 그 뒤만 쓴다"""
    d = MANUAL.get(code)
    if not d or e["start"] >= d: return e
    gone = sum(1 for x in e["w"] if x[0] < d)
    return {**e, "start": d, "trim": "manual", "when": d, "n": max(0, e["n"] - gone * 5), "w": e["w"][gone:]}

def scale(r, f): return [r[0], *(None if x is None else x * f for x in r[1:5]), r[5] / f, *r[6:]]

def join(e, official, yahoo, naver=None, limit=None, asof=None):
    """official: [(날짜, 시, 고, 저, 종, 거래량, 그날 시작할 때 앞 가격에 곱할 배율|None=모름)] entry 뒤의 확정 자료(거래 없는 날은 거래량 0)
    yahoo: {날짜: (시, 고, 저, 종, 거래량)}, naver: {날짜: 종가} (수정주가), limit: 하루에 나올 수 있는 가장 큰 변동
    asof: 묶음을 만든 원본의 마지막 날. 종목의 마지막 거래일이 이보다 앞이면 그동안 쉬고 있던 것이다
    돌려주는 값: dict(k 보관함 값에 곱할 배율, r 최근 일봉 [날짜,시,고,저,종,거래량,확정(1)·잠정(0)], date 마지막으로 값을 받은 날, event 배율을 바꾼 날들, why 못 쓰는 이유|None)"""
    R = [[*r, 1] for r in e["r"]]; k = 1.0; ev = []; last = R[-1][0]; idle = 0
    if asof: a, b = date.fromisoformat(last), date.fromisoformat(asof); idle = sum((a + timedelta(i)).weekday() < 5 for i in range(1, (b - a).days + 1))
    def apply(f, d):
        nonlocal R, k
        R = [scale(r, f) for r in R]; k *= f; ev.append([d, float(f"{f:.8g}")])
    for d, o, h, l, c, v, f in official:
        if d <= last: continue
        last = d
        if f is None: return dict(why="event")
        if abs(f - 1) > EVENT:
            if idle > 3: return dict(why="event")          # 오래 쉬는 동안 바뀐 기준가는 감자·합병일 수 있다. 일요일 판정을 기다린다
            apply(f, d)
        if v > 0 and o > 0 and l > 0: R.append([d, o, h, l, c, v, 1]); idle = 0
        else: idle += 1
    # 원본이 이미 다룬 날(asof 까지)에 거래가 없었다면 없었던 것이다. 거래정지 종목의 야후 옛 값을 새 날로 잇지 않는다
    new = sorted(d for d in yahoo if d > max(last, asof or ""))
    # 확정 자료가 아직 없는 날에 분할·권리락이 있었는지: 그 앞 날들의 값이 다른 곳에서 한꺼번에 같은 비율로 바뀌어 있으면 있었던 것이다
    def shift(src):
        q = [src[r[0]] / r[4] for r in R[-12:] if src.get(r[0])]
        if len(q) < 4: return None
        # 이미 확정된 권리락을 그쪽이 옛 값에 아직 반영하지 않은 경우, 권리락 뒤의 마지막 날은 우리와 같다. 새 사건이 아니다
        if abs(q[-1] - 1) <= NOISE: return 1.0
        m = median(q); near = sum(abs(x / m - 1) < .01 for x in q)
        return m if near >= .75 * len(q) else None
    ys = shift({d: v[3] for d, v in yahoo.items()}); ns = shift(naver or {})
    live = [d for d in new if yahoo[d][4] > 0]     # 거래정지 종목은 새 날에 거래가 없다. 견줄 날이 모자란다고 "가격 확인 중"으로 보류하지 않고 거래정지로 둔다
    if live:
        if ys is None and ns is None: return dict(why="compare")
        # 네이버 수정주가가 있으면 그쪽을 믿는다. 네이버는 그대로인데 야후만 바뀌었으면 어느 쪽이 맞는지 모르므로 확정될 때까지 보류한다
        if ns is not None and ys is not None and abs(ns - 1) <= NOISE < abs(ys - 1): return dict(why="event")
        g = ns if ns is not None else ys
        if abs(g - 1) > NOISE:
            if ns is not None and ys is not None and abs(ys - 1) > NOISE and abs(ys / ns - 1) > .03: return dict(why="event")
            if 1 < g < 1.3: return dict(why="event")       # 권리락은 1 보다 작고 병합은 훨씬 크다. 어중간하게 큰 값은 그쪽이 옛 보정을 고친 것일 수 있다
            apply(g, live[0])
    for d in new:
        o, h, l, c, v = yahoo[d]
        last = d
        if v <= 0: continue
        if limit and abs(c / R[-1][4] - 1) > limit: return dict(why="event")
        R.append([d, o, max(h, o, c), min(l, o, c), c, v, 0])
    return dict(k=k, r=R, date=last, event=ev, why=None)

def weeks(e, J):
    """[(날짜, 종가)] 주마다 마지막 거래일. entry 의 앞부분 + 이어 붙인 최근 일봉"""
    W = [(d, c * J["k"]) for d, c in e["w"]]
    for r in J["r"]:
        if W and week(W[-1][0]) == week(r[0]): W[-1] = (r[0], r[4])
        else: W.append((r[0], r[4]))
    return W
