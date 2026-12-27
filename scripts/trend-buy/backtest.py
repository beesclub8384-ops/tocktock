# -*- coding: utf-8 -*-
"""
과거 시험: 그날까지의 자료만으로 매수선을 21거래일마다 다시 긋고, 매수선 아래로 새로 내려온 다음 거래일 종가에 샀다고 본다.
사용: python backtest.py <가격 csv 폴더> <stock-names.json> <요약.json>

비교 기준은 "같은 달, 같은 나라에서 그때 매수선이 있던 종목 전체"다.
  처음에는 "같은 종목 아무 날"과 비교했는데, 예측력이 없는 가짜 주가에서도 우위가 나오는 잘못된 비교라 바꿨다(2026-12-27 독립 검증).
자료를 끊는 자리(core.events)도 그날까지 일어난 것만 쓴다. 나중에 정지·감자된 종목의 그 전 매수도 시험에 남는다.
오차 범위는 12개월을 한 덩어리로 다시 뽑아(블록 부트스트랩) 구한다. 사고파는 비용 0.3% 를 뺀다.
⚠ 지금 상장된 종목만 있다. 상장폐지로 크게 잃은 경우가 빠져 실제보다 좋게 나온다.
"""
import sys, os, json, csv
import numpy as np
from multiprocessing import Pool
import core


def read(path):
    with open(path) as f: r = list(csv.DictReader(f))
    return np.array([x["date"] for x in r]), np.array([float(x["close"]) for x in r]), np.array([float(x["volume"] or 0) for x in r])

def job(a):
    path, sym, mk = a; D, V, U = read(path); ok = V > 0
    calm = CALM if mk != "US" else frozenset()
    D, V, U, _, _ = core.repair(sym, mk, D[ok], V[ok], U[ok], calm)
    ev = [e for e in core.events(sym, mk, D, V, U, calm) if 0 < e[0] < len(V)]; N = len(V)
    if N < core.MIN_DAYS + core.YEAR: return [], []
    F = np.full(N, np.nan); F[:-core.YEAR] = V[core.YEAR:] / V[:-core.YEAR] - 1 - core.COST
    for s, why, _ in ev:            # 가격이 이어지지 않는 자리를 건너는 수익률은 알 수 없다
        if why != "halt": F[max(0, s - core.YEAR):s] = np.nan
    cuts = sorted({0, *[e[0] for e in ev]}) + [N]; buys, months = [], []
    for s, e in zip(cuts[:-1], cuts[1:]):
        d, v, f = D[s:e], V[s:e], F[s:e]; n = len(v)
        if n <= core.MIN_DAYS: continue
        y, t = np.log(v), core.years(d); lows = core.find_lows(v)
        L1, L2 = core.past_lines(v, y, t, lows, core.low_seats(y, t, lows))
        el = ~np.isnan(L1) & (v >= L1 * core.OFF)
        for i in range(1, n):
            if el[i] and not np.isnan(f[i]) and d[i][:7] != d[i-1][:7]: months.append((str(d[i][:7]), float(f[i])))
        for nm, L in (("buy1", L1), ("buy2", L2)):
            for i in core.touches(v, np.where(el, L, np.nan)):
                j = i + 1
                if not np.isnan(f[j]): buys.append((nm, str(d[j][:7]), float(f[j]), float(min(0, F_min(V, s + j)))))
    c = "kr" if mk in ("KOSPI", "KOSDAQ") else "us"
    return [(c, sym, *b) for b in buys], [(c, *m) for m in months]

CALM = frozenset()

def F_min(V, j): return V[j+1:j+1+core.YEAR].min() / V[j] - 1

def ci(x, ym, R=2000, L=12):
    """x = 매수별 (오름 여부 - 같은 달 기준). 12개월 블록으로 다시 뽑은 95% 범위"""
    m = np.array([int(a[:4]) * 12 + int(a[5:]) - 1 for a in ym]); lo, T = m.min(), m.max() - m.min() + 1
    s = np.bincount(m - lo, x, T); c = np.bincount(m - lo, minlength=T); g = np.random.default_rng(7); out = []
    for _ in range(R):
        i = (g.integers(0, T, -(-T // L))[:, None] + np.arange(L)).ravel()[:T] % T; out.append(s[i].sum() / max(1, c[i].sum()))
    return [round(float(q), 4) for q in np.percentile(out, [2.5, 97.5])]

if __name__ == "__main__":
    px, names, dst = sys.argv[1:4]; S = {x["symbol"]: x["market"] for x in json.load(open(names, encoding="utf-8"))}
    skip = {"SPY", "QQQ", "VOO", "SOXX", "ARKK", "BRK-B"}
    A = [(os.path.join(px, f), f[:-4], S[f[:-4]]) for f in sorted(os.listdir(px)) if f.endswith(".csv") and f[:-4] in S and f[:-4] not in skip]
    CALM = core.calm_days((d.tolist(), u.tolist()) for d, _, u in (read(a[0]) for a in A if a[2] != "US")); print("멈춘 날", len(CALM))
    with Pool() as z: R = z.map(job, A, chunksize=8)
    B = [b for r in R for b in r[0]]; M = {}
    for r in R:
        for c, ym, f in r[1]: M.setdefault((c, ym), []).append(f > 0)
    out = {}
    for c in ("kr", "us"):
        o = dict(base=None)
        for nm in ("buy1", "buy2"):
            for tag, cond in (("", lambda ym: True), ("_2020", lambda ym: ym >= "2020")):
                Z = [b for b in B if b[0] == c and b[2] == nm and len(M.get((c, b[3]), [])) >= 10 and cond(b[3])]
                w = np.array([b[4] > 0 for b in Z], float); m = np.array([np.mean(M[(c, b[3])]) for b in Z])
                o[nm + tag] = dict(n=len(Z), stocks=len({b[1] for b in Z}), up=round(float(w.mean()), 4), same_month=round(float(m.mean()), 4), diff=round(float((w - m).mean()), 4),
                                   ci=ci(w - m, [b[3] for b in Z]), median=round(float(np.median([b[4] for b in Z])), 4), worst=round(float(np.median([b[5] for b in Z])), 4))
        o.pop("base"); out[c] = o
    json.dump(out, open(dst, "w"), indent=1); print(json.dumps(out, indent=1))
