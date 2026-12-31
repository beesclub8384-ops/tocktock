# -*- coding: utf-8 -*-
"""
터널과 저점선 — 계산 규칙 (순수 함수). 2026-12-28 태양님이 정한 방식.

 1) 하루 종가를 주봉 종가(그 주 마지막 거래일)로 바꾼다. 끝나지 않은 주는 쓰지 않는다
 2) 꺾인 점: 종가가 직전 저점에서 10% 넘게 오르면 그 저점, 직전 고점에서 로그로 같은 폭(약 9.1%) 넘게 내려오면 그 고점
 3) 터널: 로그 가격 위의 평행한 두 직선 가운데, 아래선에서 반등한 저점 수 + 위선에서 막힌 고점 수가 가장 많은 것.
    꺾인 점이 선에서 3%(로그 0.03) 안이면 닿은 것으로 센다. 두께·기울기 방향 같은 다른 조건은 두지 않는다
    (태양님이 여러 번 바로잡은 기준이다. 조건을 더하지 말 것)
 4) 가장 많은 터널이 여럿이면 손으로 그릴 수 있게 실제 주봉 종가 세 점을 지나는 것 가운데 닿은 점들과의 거리 합이
    가장 작은 것을 고른다. 꺾인 점 셋으로 되면 그것이 먼저다. 종가 세 점으로는 가장 많은 합계가 안 나오는 종목은 합계를
    줄이지 않고, 가장 많은 터널을 그대로 쓴 뒤 선 위의 값으로 점을 준다(onclose = False)
 5) 저점선: 같은 기울기로 아래로 내려, 꺾인 저점의 종가에 놓았을 때 반등한 저점이 가장 많은 자리
x 축은 달력의 주 번호다(거래가 없던 주도 한 칸).

단기선(core.recent)만 fit 에 gap(두 점 사이 최소 주 수)과 lo_s·hi_s(살펴보는 기울기 범위)를 따로 넘긴다.
장기선은 늘 기본값이다. 위의 "조건을 더하지 말 것"은 장기선에 그대로 적용된다.
"""
import numpy as np
from numba import njit

TURN = 0.10
TOL = 0.03
MIN_GAP = 104                        # 선을 긋는 두 점 사이 최소 주 수
SL_LO, SL_HI = np.log(.5) / 52.18, np.log(2.0) / 52.18   # 살펴보는 기울기: 연 -50% ~ +100%
EPS = 1e-10


def weekly(days, close, today):
    """(그 주 마지막 거래일들, 종가들, 주 번호들, 0번 주의 월요일). today 가 속한 주는 토요일부터 끝난 것으로 본다"""
    d = np.asarray(days, dtype="datetime64[D]"); n = d.astype(int)
    wk = (n + 3) // 7                # 1970-01-01 은 목요일 → 월요일에 바뀐다
    last = np.r_[wk[1:] != wk[:-1], True]
    t = int(np.datetime64(today, "D").astype(int)); done = wk[last] < (t + 5) // 7   # 토·일이면 그 주까지
    d, c, k = d[last][done], np.asarray(close, float)[last][done], wk[last][done]
    if not len(k): return d.astype(str), c, k, None
    return d.astype(str), c, (k - k[0]).astype(float), str(np.datetime64(int(k[0]) * 7 - 3, "D"))


@njit(cache=True)
def _turns(y, k):
    out = []; hi = lo = 0; st = 0
    for i in range(1, len(y)):
        if st >= 0 and y[i] > y[hi]: hi = i
        if st <= 0 and y[i] < y[lo]: lo = i
        if st >= 0 and y[hi] - y[i] >= k: out.append((hi, 1)); st = -1; lo = i
        elif st <= 0 and y[i] - y[lo] >= k: out.append((lo, -1)); st = 1; hi = i
    return out


def turns(y):
    """꺾인 저점, 꺾인 고점의 위치"""
    P = _turns(y, np.log(1 + TURN)) if len(y) > 1 else []
    return np.array([i for i, s in P if s < 0], np.int64), np.array([i for i, s in P if s > 0], np.int64)


@njit(cache=True)
def _best(a, b, tol):
    """정렬된 a(저점)·b(고점) 높이에서 두 창에 든 수의 최댓값. 창 폭 2tol, 두 창은 겹치지 않는다"""
    n, m = len(a), len(b); best = 0; top = 0; j = n - 1
    # b 창의 시작이 클수록 a 창을 더 고를 수 있다: b 를 오름차순으로 보며 a 창 최댓값을 쌓는다
    i = 0; ea = 0; eb = 0
    for q in range(m):
        while i < n and b[q] - a[i] > 2 * tol:
            if ea < i: ea = i
            while ea < n and a[ea] <= a[i] + 2 * tol + 1e-10: ea += 1
            if ea - i > top: top = ea - i
            i += 1
        if eb < q: eb = q
        while eb < m and b[eb] <= b[q] + 2 * tol + 1e-10: eb += 1
        if top > 0 and top + eb - q > best: best = top + eb - q
    return best


@njit(cache=True)
def _sweep(xl, yl, xh, yh, S, tol):
    out = np.zeros(len(S), np.int64)
    for k in range(len(S)):
        out[k] = _best(np.sort(yl - S[k] * xl), np.sort(yh - S[k] * xh), tol)
    return out


def _critical(x, y, tol):
    """닿는 점의 묶음이 바뀔 수 있는 기울기들"""
    i, j = np.triu_indices(len(x), 1); d = x[j] - x[i]; v = y[j] - y[i]
    return np.r_[(v - 2 * tol) / d, (v + 2 * tol) / d]


@njit(cache=True)
def _pairs(px, py, X, Y, xo, yo, zx, zy, up, sl, ok, tol, gap, want, lo_s, hi_s):
    """px 의 두 점을 잇는 선(own: X 위의 꺾인 점)과 zx 의 한 점을 지나는 평행선. want 번 이상 닿는 것 중 가장 좋은 것
    up = 1 이면 두 점이 위선. sl = 허용 구간 경계(오름차순), ok = 그 구간이 최대 구간인가"""
    bc = want - 1; bd = 1e18; bi = bj = bk = -1; n = len(px)
    for i in range(n):
        for j in range(i + 1, n):
            if px[j] - px[i] < gap: continue
            s = (py[j] - py[i]) / (px[j] - px[i])
            if s < lo_s or s > hi_s: continue
            q = np.searchsorted(sl, s)
            if not ((q < len(ok) and ok[q]) or (q > 0 and ok[q - 1]) or (q + 1 < len(ok) and ok[q + 1])): continue
            v = py[i] - s * px[i]; c = 0; e = 0.0
            for t in range(len(X)):
                z = abs(Y[t] - s * X[t] - v)
                if z <= tol + 1e-10: c += 1; e += z
            if c + len(xo) < bc or c == 0: continue
            r = yo - s * xo
            for k in range(len(zx)):
                u = zy[k] - s * zx[k]
                if (v - u if up else u - v) <= 2 * tol: continue
                cc = c; ee = e
                for t in range(len(r)):
                    z = abs(r[t] - u)
                    if z <= tol + 1e-10: cc += 1; ee += z
                if cc > bc or (cc == bc and cc >= want and ee < bd - 1e-9): bc = cc; bd = ee; bi = i; bj = j; bk = k
    return bc, bd, bi, bj, bk


def _anchor(x, y, lo, hi, cand_lo, cand_hi, cuts, ok, want, gap, lo_s, hi_s):
    """(닿은 수, 거리 합, 위선이 두 점인가, i, j, k) 또는 None"""
    best = None
    for up in (0, 1):
        P, Z = (cand_hi, cand_lo) if up else (cand_lo, cand_hi); own, oth = (hi, lo) if up else (lo, hi)
        c, d, i, j, k = _pairs(x[P], y[P], x[own], y[own], x[oth], y[oth], x[Z], y[Z], up, cuts, ok, TOL, gap, want, lo_s, hi_s)
        if i >= 0 and (best is None or c > best[0] or (c == best[0] and d < best[1] - 1e-9)): best = (int(c), float(d), up, int(P[i]), int(P[j]), int(Z[k]))
    return best


def _free(x, y, lo, hi, S, top):
    """종가를 지나지 않아도 되는 가장 많은 터널 가운데 닿은 점들과의 거리 합이 가장 작은 것 (기울기, 하단, 상단)"""
    best = None
    for s in S:
        a, b = np.sort(y[lo] - s * x[lo]), np.sort(y[hi] - s * x[hi])
        ea, eb = np.searchsorted(a, a + 2 * TOL + EPS, "right"), np.searchsorted(b, b + 2 * TOL + EPS, "right"); ca, cb = ea - np.arange(len(a)), eb - np.arange(len(b))
        for p in range(len(a)):
            for q in np.flatnonzero((cb == top - ca[p]) & (b - a[p] > 2 * TOL)):
                A, B = a[p:ea[p]], b[q:eb[q]]; L = (A[0] + A[-1]) / 2; U = max((B[0] + B[-1]) / 2, L + 2 * TOL + 1e-9)
                d = np.abs(A - L).sum() + np.abs(B - U).sum()
                if best is None or d < best[0] - 1e-9: best = (d, float(s), float(L), float(U))
    return best[1:]


def fit(y, x, gap=MIN_GAP, lo_s=SL_LO, hi_s=SL_HI):
    """터널과 저점선. 못 그으면 None. gap, lo_s, hi_s 는 단기선만 따로 넘긴다"""
    x, y = np.asarray(x, float), np.asarray(y, float); lo, hi = turns(y)
    if len(lo) < 1 or len(hi) < 1 or len(lo) + len(hi) < 3: return None
    C = np.unique(np.r_[lo_s, _critical(x[lo], y[lo], TOL), _critical(x[hi], y[hi], TOL), hi_s]); C = C[(C >= lo_s) & (C <= hi_s)]
    M = _sweep(x[lo], y[lo], x[hi], y[hi], (C[1:] + C[:-1]) / 2, TOL)
    top = int(M.max()); every = np.arange(len(y))
    if top < 3: return None
    ok = np.r_[False, M == top, False]           # cuts 의 q 번째 경계 바로 왼쪽 구간이 ok[q]
    got = _anchor(x, y, lo, hi, lo, hi, C, ok, top, gap, lo_s, hi_s) or _anchor(x, y, lo, hi, every, every, C, ok, top, gap, lo_s, hi_s)
    if got:
        n, _, up, i, j, k = got; s = (y[j] - y[i]) / (x[j] - x[i]); r = y - s * x
        L, U = (r[k], r[i]) if up else (r[i], r[k])
    else:
        s, L, U = _free(x, y, lo, hi, ((C[1:] + C[:-1]) / 2)[M == top], top); r = y - s * x; n = top
    touch = lambda P, v: P[np.abs(r[P] - v) <= TOL + EPS]
    if not got:                                  # 닿은 점이 더 길게 퍼진 선에 두 점, 다른 선에 한 점
        a, b = touch(lo, L), touch(hi, U); up = int(x[b[-1]] - x[b[0]] > x[a[-1]] - x[a[0]]); e, o = (b, a) if up else (a, b); i, j, k = int(e[0]), int(e[-1]), int(o[0])
    out = dict(top=top, count=n, onclose=bool(got), up=up, i=i, j=j, k=k, sl=float(s), L=float(L), U=float(U), tl=touch(lo, L), tu=touch(hi, U), D=None, p4=None, td=np.array([], np.int64), lows=lo, highs=hi)
    best = None
    for p in lo[r[lo] < L - 2 * TOL]:
        t = touch(lo, r[p]); key = (-len(t), float(np.abs(r[t] - r[p]).sum()), int(p))
        if best is None or key[0] < best[0] or (key[0] == best[0] and key[1] < best[1] - 1e-9): best = key; out.update(D=float(r[p]), p4=int(p), td=t)
    return out
