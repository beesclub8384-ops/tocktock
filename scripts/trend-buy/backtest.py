# -*- coding: utf-8 -*-
"""
과거 시험: 1년(52주)마다 그때까지의 주봉만으로 저점선을 다시 긋고, 그날 저가가 알림 조건(lib/trend-alert.ts 와 같음)에
걸린 다음 거래일 종가에 샀다고 본다.
사용: python build.py --no-save --dump px.pkl  →  python backtest.py px.pkl [요약.json]

알림 조건: 앞 거래일 종가가 저점선보다 위였고 그날 저가가 저점선에 닿으면 한 번. 종가가 선 위 10% 를 넘겨 올라갔다 와야 새로 센다. 올라가는 선만.
가격은 야후 일봉(저가 포함)이다. 저가는 같은 날 종가와의 비율로 보정한다.
비교 기준은 "산 날과 같은 날짜, 같은 나라에서 그때 올라가는 선이 있던 종목 전체"다. "같은 종목 아무 날"이나 "같은 달 첫날"과 비교하면
예측력이 없는 가짜 주가에서도 우위가 나온다(2026-12-27, 12-28 독립 검증. 신호 직전의 하락이 비교군에만 들어가기 때문). 자료를 끊는 자리도 그날까지 일어난 것만 쓴다.
오차 범위는 12개월을 한 덩어리로 다시 뽑아 구한다. 사고파는 비용 0.3% 를 뺀다.
⚠ 지금 상장된 종목만 있다. 상장폐지로 크게 잃은 경우가 빠져 실제보다 좋게 나온다.
"""
import sys, json, pickle, time
import numpy as np
from multiprocessing import Pool
import core, tunnel

YEAR, STEP, COST, REARM = 252, 52, .003, .10


def touches(v, lo, line, on):
    """알림이 나갈 날들. line = 날마다의 선 값(nan = 선 없음), on = 올라가는 선인가. lib/trend-alert.ts 의 step 과 같은 규칙"""
    out, armed = [], None                # None = 처음 보는 선
    for i in range(1, len(v)):
        if np.isnan(line[i]): armed = None; continue
        if armed is None: armed = v[i] > line[i]; continue
        hit = armed and v[i - 1] > line[i] and lo[i] <= line[i]
        if hit and on[i]: out.append(i)
        armed = v[i] > line[i] * (1 + REARM) or (armed and not hit and v[i - 1] > line[i])
    return out


def past_lines(d, v):
    """날마다 그때 그었을 저점선과 그 선이 올라가는 중인지"""
    n = len(v); wd, wc, wx, w0 = tunnel.weekly(d, v, str(np.datetime64(d[-1]) + 7)); y = np.log(wc)
    L2 = np.full(n, np.nan); up = np.zeros(n, bool); ends = np.searchsorted(d, wd)   # 주마다 마지막 거래일의 위치
    w = ((d.astype("datetime64[D]") - np.datetime64(w0)).astype(int) - 4) / 7
    first = int(np.searchsorted(ends, core.MIN_DAYS - 1))
    for k in range(first, len(wc), STEP):
        f = tunnel.fit(y[:k + 1], wx[:k + 1])
        a, b = ends[k] + 1, (ends[k + STEP] + 1 if k + STEP < len(wc) else n)
        if f is None or a >= n: continue
        up[a:b] = f["sl"] > 0
        if f["D"] is not None: L2[a:b] = np.exp(f["D"] + f["sl"] * w[a:b])
    return L2, up


def job(a):
    u, p, calm, ref = a; sym, mk = u["symbol"], u["market"]; D, V, U = np.array(p[0]), np.array(p[1], float), np.nan_to_num(np.array(p[2], float)); ok = V > 0
    Q = dict(zip(D[ok].tolist(), [min(1., (x or 0) / y) if x and x > 0 else 1. for x, y in zip(np.array(p[3], object)[ok], V[ok])]))
    D, V, U, _, _ = core.repair(sym, mk, D[ok], V[ok], U[ok], calm, ref); N = len(V); W = V * np.array([Q[x] for x in D.tolist()]) if N else V
    c = "kr" if mk in ("KOSPI", "KOSDAQ") else "us"
    if N < core.MIN_DAYS + YEAR: return [], c, np.array([], np.int32), np.array([], bool)
    ev = [e for e in core.events(sym, mk, D, V, U, calm) if 0 < e[0] < N]
    F = np.full(N, np.nan); F[:-YEAR] = V[YEAR:] / V[:-YEAR] - 1 - COST
    for s, why, _ in ev:            # 가격이 이어지지 않는 자리를 건너는 수익률은 알 수 없다
        if why != "halt": F[max(0, s - YEAR):s] = np.nan
    cuts = sorted({0, *[e[0] for e in ev]}) + [N]; buys, days, ups = [], [], []
    for s, e in zip(cuts[:-1], cuts[1:]):
        d, v, f = D[s:e], V[s:e], F[s:e]; n = len(v)
        if n <= core.MIN_DAYS: continue
        L2, up = past_lines(d, v)
        k = up & ~np.isnan(f); days.append(d[k].astype("datetime64[D]").astype(np.int32)); ups.append(f[k] > 0)
        for i in touches(v, W[s:e], L2, up):
            j = i + 1
            if j < n and not np.isnan(f[j]): buys.append(("low", str(d[j]), float(f[j]), float(min(0, V[s + j + 1:s + j + 1 + YEAR].min() / v[j] - 1))))
    return [(c, sym, *b) for b in buys], c, np.concatenate(days or [[]]).astype(np.int32), np.concatenate(ups or [[]]).astype(bool)


def ci(x, ym, R=2000, L=12):
    """x = 매수별 (오름 여부 - 같은 날 기준). 12개월 블록으로 다시 뽑은 95% 범위"""
    m = np.array([int(a[:4]) * 12 + int(a[5:7]) - 1 for a in ym]); lo, T = m.min(), m.max() - m.min() + 1
    s = np.bincount(m - lo, x, T); c = np.bincount(m - lo, minlength=T); g = np.random.default_rng(7); out = []
    for _ in range(R):
        i = (g.integers(0, T, -(-T // L))[:, None] + np.arange(L)).ravel()[:T] % T; out.append(s[i].sum() / max(1, c[i].sum()))
    return [round(float(q), 4) for q in np.percentile(out, [2.5, 97.5])]


if __name__ == "__main__":
    P = pickle.load(open(sys.argv[1], "rb")); t0 = time.time(); none = frozenset()
    A = [(u, p, P["calm"] if u["market"] != "US" else none, P["ref"].get(u["symbol"])) for u, p in P["got"]]
    A.sort(key=lambda a: -len(a[1][0])); R = []
    with Pool() as z:
        for i, r in enumerate(z.imap_unordered(job, A, chunksize=4)):
            R.append(r)
            if i % 250 == 0: print(i, len(A), round(time.time() - t0), "초", flush=True)
    B = [b for r in R for b in r[0]]; T = 40000; cnt = {c: np.zeros(T) for c in ("kr", "us")}; win = {c: np.zeros(T) for c in ("kr", "us")}
    for _, c, day, w in R: cnt[c] += np.bincount(day, minlength=T); win[c] += np.bincount(day, w, T)
    at = lambda s: int(np.datetime64(s, "D").astype(int))
    out = {}
    for c in ("kr", "us"):
        o = {}
        for nm in ("low",):
            for tag, since in (("", "0"), ("_2020", "2020")):
                Z = [b for b in B if b[0] == c and b[2] == nm and cnt[c][at(b[3])] >= 10 and b[3] >= since]
                x = np.array([b[4] > 0 for b in Z], float); m = np.array([win[c][at(b[3])] / cnt[c][at(b[3])] for b in Z])
                o[nm + tag] = dict(n=len(Z), stocks=len({b[1] for b in Z}), up=round(float(x.mean()), 4), same_day=round(float(m.mean()), 4), diff=round(float((x - m).mean()), 4),
                                   ci=ci(x - m, [b[3] for b in Z]), median=round(float(np.median([b[4] for b in Z])), 4), worst=round(float(np.median([b[5] for b in Z])), 4))
        out[c] = o
    out["asof"] = P["today"]; out["rule"] = "touch"
    if len(sys.argv) > 2: json.dump(out, open(sys.argv[2], "w"), indent=1)
    print("요약", json.dumps(out)); print("끝", round(time.time() - t0), "초")
