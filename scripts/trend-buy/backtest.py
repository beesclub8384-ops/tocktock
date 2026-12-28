# -*- coding: utf-8 -*-
"""
과거 시험: 1년(52주)마다 그때까지의 주봉만으로 터널과 저점선을 다시 긋고, 매일의 종가가 알림 조건(lib/trend-alert.ts 와 같음)에
걸린 다음 거래일 종가에 샀다고 본다.
사용: python build.py --no-save --dump px.pkl  →  python backtest.py px.pkl [요약.json]

알림 조건: 선 위 5% 보다 높이 있던 종가가 5% 안으로 내려오면 한 번. 다시 10% 넘게 올라갔다 와야 새로 센다. 올라가는 선만.
비교 기준은 "같은 달, 같은 나라에서 그때 올라가는 선이 있던 종목 전체"다. "같은 종목 아무 날"과 비교하면 예측력이 없는 가짜 주가에서도
우위가 나온다(2026-12-27 독립 검증). 자료를 끊는 자리도 그날까지 일어난 것만 쓴다.
오차 범위는 12개월을 한 덩어리로 다시 뽑아 구한다. 사고파는 비용 0.3% 를 뺀다.
⚠ 지금 상장된 종목만 있다. 상장폐지로 크게 잃은 경우가 빠져 실제보다 좋게 나온다.
"""
import sys, json, pickle, time
import numpy as np
from multiprocessing import Pool
import core, tunnel

YEAR, STEP, COST, REARM = 252, 52, .003, .10


def signals(v, line, on):
    """알림이 나갈 날들. line = 날마다의 선 값(nan = 선 없음), on = 올라가는 선인가. lib/trend-alert.ts 의 step 과 같은 규칙"""
    out, st = [], ""                # "" = 처음, A = 멀리 위(기다림), N = 이미 알렸거나 아래
    for i in range(len(v)):
        if np.isnan(line[i]): st = ""; continue
        g = v[i] / line[i] - 1
        if st == "N": st = "A" if g > REARM else "N"
        elif g > core.NEAR: st = "A"
        else:
            came = st == "A" and v[i - 1] / line[i] - 1 > core.NEAR   # 어제 종가도 오늘 선에서는 멀리 위였다 = 주가가 내려온 것
            if on[i] and (came or g >= -core.BELOW): out.append(i)
            st = "N"
    return out


def past_lines(d, v):
    """날마다 그때 그었을 하단선·저점선과 그 선이 올라가는 중인지"""
    n = len(v); wd, wc, wx, w0 = tunnel.weekly(d, v, str(np.datetime64(d[-1]) + 7)); y = np.log(wc)
    L1 = np.full(n, np.nan); L2 = np.full(n, np.nan); up = np.zeros(n, bool); ends = np.searchsorted(d, wd)   # 주마다 마지막 거래일의 위치
    w = (d.astype("datetime64[D]") - np.datetime64(w0)).astype(int) // 7
    first = int(np.searchsorted(ends, core.MIN_DAYS - 1))
    for k in range(first, len(wc), STEP):
        f = tunnel.fit(y[:k + 1], wx[:k + 1])
        a, b = ends[k] + 1, (ends[k + STEP] + 1 if k + STEP < len(wc) else n)
        if f is None or a >= n: continue
        L1[a:b] = np.exp(f["L"] + f["sl"] * w[a:b]); up[a:b] = f["sl"] > 0
        if f["D"] is not None: L2[a:b] = np.exp(f["D"] + f["sl"] * w[a:b])
    return L1, L2, up


def job(a):
    u, p, calm, ref = a; sym, mk = u["symbol"], u["market"]; D, V, U = np.array(p[0]), np.array(p[1], float), np.nan_to_num(np.array(p[2], float)); ok = V > 0
    D, V, U, _, _ = core.repair(sym, mk, D[ok], V[ok], U[ok], calm, ref); N = len(V)
    if N < core.MIN_DAYS + YEAR: return [], []
    ev = [e for e in core.events(sym, mk, D, V, U, calm) if 0 < e[0] < N]
    F = np.full(N, np.nan); F[:-YEAR] = V[YEAR:] / V[:-YEAR] - 1 - COST
    for s, why, _ in ev:            # 가격이 이어지지 않는 자리를 건너는 수익률은 알 수 없다
        if why != "halt": F[max(0, s - YEAR):s] = np.nan
    cuts = sorted({0, *[e[0] for e in ev]}) + [N]; buys, months = [], []
    for s, e in zip(cuts[:-1], cuts[1:]):
        d, v, f = D[s:e], V[s:e], F[s:e]; n = len(v)
        if n <= core.MIN_DAYS: continue
        L1, L2, up = past_lines(d, v)
        for i in range(1, n):
            if up[i] and not np.isnan(f[i]) and d[i][:7] != d[i - 1][:7]: months.append((str(d[i][:7]), float(f[i])))
        for nm, L in (("lower", L1), ("low", L2)):
            for i in signals(v, L, up):
                j = i + 1
                if j < n and not np.isnan(f[j]): buys.append((nm, str(d[j][:7]), float(f[j]), float(min(0, V[s + j + 1:s + j + 1 + YEAR].min() / v[j] - 1))))
    c = "kr" if mk in ("KOSPI", "KOSDAQ") else "us"
    return [(c, sym, *b) for b in buys], [(c, *m) for m in months]


def ci(x, ym, R=2000, L=12):
    """x = 매수별 (오름 여부 - 같은 달 기준). 12개월 블록으로 다시 뽑은 95% 범위"""
    m = np.array([int(a[:4]) * 12 + int(a[5:]) - 1 for a in ym]); lo, T = m.min(), m.max() - m.min() + 1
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
    B = [b for r in R for b in r[0]]; M, G = {}, {}
    for r in R:
        for c, ym, f in r[1]: M.setdefault((c, ym), []).append(f > 0); G.setdefault((c, ym), []).append(f)
    out = {}
    for c in ("kr", "us"):
        o = {}
        for nm in ("lower", "low"):
            for tag, since in (("", "0"), ("_2020", "2020")):
                Z = [b for b in B if b[0] == c and b[2] == nm and len(M.get((c, b[3]), [])) >= 10 and b[3] >= since]
                x = np.array([b[4] > 0 for b in Z], float); m = np.array([np.mean(M[(c, b[3])]) for b in Z]); md = np.array([np.median(G[(c, b[3])]) for b in Z])
                o[nm + tag] = dict(n=len(Z), stocks=len({b[1] for b in Z}), up=round(float(x.mean()), 4), same_month=round(float(m.mean()), 4), diff=round(float((x - m).mean()), 4),
                                   ci=ci(x - m, [b[3] for b in Z]), median=round(float(np.median([b[4] for b in Z])), 4), month_median=round(float(np.median(md)), 4), worst=round(float(np.median([b[5] for b in Z])), 4))
        out[c] = o
    out["asof"] = P["today"]
    if len(sys.argv) > 2: json.dump(out, open(sys.argv[2], "w"), indent=1)
    print("요약", json.dumps(out)); print("끝", round(time.time() - t0), "초")
