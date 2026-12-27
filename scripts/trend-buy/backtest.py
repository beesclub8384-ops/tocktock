# -*- coding: utf-8 -*-
"""
과거 시험: 그날까지의 자료만으로 매수선을 21거래일마다 다시 긋고, 1차 매수선 아래로 새로 내려온 다음 거래일 종가에 샀다고 본다.
사용: python backtest.py <가격 csv 폴더> <stock-names.json> <결과.json>
비교 기준은 "같은 종목, 매수선을 낼 수 있었던 날 전체". 사고파는 비용 0.3%(한국 거래세 포함 어림)를 양쪽에 똑같이 뺀다.
"""
import sys, os, json, csv
import numpy as np
from multiprocessing import Pool
import core

COST = 0.003
GAP = 126

def read(path):
    with open(path) as f: r = list(csv.DictReader(f))
    return np.array([x["date"] for x in r]), np.array([float(x["close"]) for x in r]), np.array([float(x["volume"] or 0) for x in r])

def job(a):
    path, sym, mk = a
    try: d, v, u = read(path)
    except Exception: return []
    ok = v > 0; d, v, u = d[ok], v[ok], u[ok]
    s, _, _ = core.trim(sym, mk, d, v, u); d, v = d[s:], v[s:]
    n = len(v)
    if n < core.MIN_DAYS + core.YEAR: return []
    y, t = np.log(v), core.years(d); lows = core.find_lows(v); ks = []
    for lo, cf in lows:
        if lo >= core.MIN_CENTER:
            ca, cb = core.qline(t[:lo], y[:lo], .5); ks.append((cf, v[lo] / np.exp(ca + cb * t[lo])))
    L1 = np.full(n, np.nan); L2 = np.full(n, np.nan); sa = sb = None
    for i in range(core.MIN_DAYS, n, 21):
        g = [k for cf, k in ks if cf < i]
        sa = core.qline(t[:i], y[:i], .5, sa); sb = core.qline(t[:i], y[:i], .05, sb)
        if len(g) < core.MIN_LOWS or sa[1] <= 0: continue
        k = min(1.0, float(np.median(g))); x = slice(i, i + 21)
        p, q = np.exp(sa[0] + sa[1] * t[x]) * k, np.exp(sb[0] + sb[1] * t[x])
        L1[x], L2[x] = np.maximum(p, q), np.minimum(p, q)
    el = ~np.isnan(L1); f = np.full(n, np.nan); f[:-core.YEAR] = v[core.YEAR:] / v[:-core.YEAR] - 1 - COST
    B = el & ~np.isnan(f); out = []
    if B.sum() < 50: return []
    base, bmed = float((f[B] > 0).mean()), float(np.median(f[B]))
    for nm, L in (("1차", L1), ("2차", L2)):
        last = -999
        for i in range(1, n - 1):
            if el[i] and v[i] <= L[i] and not (el[i-1] and v[i-1] <= L[i-1]) and i - last >= GAP:
                last = i; j = i + 1
                if np.isnan(f[j]): continue
                w = v[j+1:j+1+core.YEAR].min() / v[j] - 1
                out.append((sym, mk, nm, str(d[j]), float(f[j]), float(min(0, w)), base, bmed))
    # 같은 날짜 비교용: 종목·날짜별 수익률이 필요해 월 첫 적격일만 저장
    m = [(str(d[i])[:7], float(f[i])) for i in range(1, n) if B[i] and str(d[i])[:7] != str(d[i-1])[:7]]
    return [("E", out), ("M", mk, m)]

if __name__ == "__main__":
    px, names, dst = sys.argv[1:4]
    S = {x["symbol"]: x["market"] for x in json.load(open(names))}
    A = [(os.path.join(px, f), f[:-4], S[f[:-4]]) for f in sorted(os.listdir(px)) if f.endswith(".csv") and f[:-4] in S]
    with Pool() as z: R = z.map(job, A, chunksize=8)
    ev = [e for r in R for x in r if x[0] == "E" for e in x[1]]
    month = {}
    for r in R:
        for x in r:
            if x[0] == "M":
                for ym, f in x[2]: month.setdefault(("KR" if x[1] in ("KOSPI", "KOSDAQ") else "US", ym), []).append(f)
    json.dump(dict(events=ev, month={f"{a}|{b}": [len(v), float(np.mean(np.array(v) > 0)), float(np.median(v))] for (a, b), v in month.items()}), open(dst, "w"))
    print("종목", len(A), "매수", len(ev))
