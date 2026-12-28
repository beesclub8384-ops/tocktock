# -*- coding: utf-8 -*-
"""한국: 분할·감자·권리락으로 끊긴 가격을 이어 붙인다. 지금은 증거 모으기 단계(PROBE)"""
import json, math, os, statistics, sys, time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, pandas as pd
from collect import server
from history import KST, naver_kr, yahoo_all
from history_audit import read
import kr_events

def official():
    days = [d["date"] for d in server(dict(op="days", market="KR"))["days"] if d["status"] == "ok"]; R = []
    def one(d): return d, server(dict(op="get", market="KR", date=d))["csv"].split("\n")[1:-1]
    with ThreadPoolExecutor(8) as z:
        for i, (d, L) in enumerate(z.map(one, days)):
            for l in L:
                c, nm, mk, o, h, lo, cl, v, val, base, sh = l.split(",")
                R.append((d, c, nm, mk, float(cl), int(v), int(sh), float(base), int(int(v) > 0 and float(o) > 0)))
            if i % 300 == 299: print("공식", i + 1, flush=True)
    return pd.DataFrame(R, columns="date code name market close volume shares base traded".split())

def old_events(T, N, Y, lo, hi):
    """T: [(날짜, 종가, 거래여부, 기준가)] 실제 가격. 주식수 없이 볼 수 있는 증거를 모은다: 기준가 비율 r, 쉰 날 수, 네이버 수정주가의 배율 변화 kn, 야후 분할 ys"""
    out = []; tr = [i for i, x in enumerate(T) if x[2]]
    F = lambda i: N[T[i][0]][3] / T[i][1] if T[i][0] in N else None
    for a, b in zip(tr, tr[1:]):
        if not lo <= T[b][0] < hi: continue
        r = math.prod(T[q][3] / T[q - 1][1] for q in range(a + 1, b + 1) if T[q][3])   # 쉰 날 사이의 기준가 변경까지 곱한다
        if abs(r - 1) > 1e-9: out.append((a, b, r))
    ix = {i: k for k, i in enumerate(tr)}; res = []
    for a, b, r in out:
        k = ix[a]; fa = [f for f in (F(i) for i in tr[max(0, k - 5):k + 1]) if f]; fb = [f for f in (F(i) for i in tr[k + 1:k + 7]) if f]
        kn = statistics.median(fb) / statistics.median(fa) if fa and fb else None
        ys = [v for d, v in Y.items() if T[max(0, a - 3)][0] <= d <= T[min(len(T) - 1, b + 5)][0]]
        res.append(dict(date=T[b][0], prev=T[a][0], pc=T[a][1], base=T[b][3], r=r, halt=b - a - 1, kn=kn, ys=ys, close=T[b][1]))
    return res

def main():
    t0 = time.time(); o = official(); print("공식 행", len(o), round(time.time() - t0), "초", flush=True)
    H = {x["symbol"]: x for x in server(dict(op="histlist", market="KR"))["rows"]}
    codes = sorted(o.code.unique()); mk = o.groupby("code").market.last().to_dict()
    SP = {c: dict(H[c]["info"].get("splits") or {}) for c in H}
    miss = [c for c in codes if c not in H]
    with ThreadPoolExecutor(8) as z:
        for c, r in zip(miss, z.map(lambda c: yahoo_all(c + (".KQ" if mk[c] == "KOSDAQ" else ".KS"), KST), miss)): SP[c] = r[1] or {}
    G, F, cal = kr_events.gaps(o, {c: sorted(v.items()) for c, v in SP.items()}); J = kr_events.judge(G, F, cal)
    print("2020년 이후 판정", len(J), J.verdict.value_counts().to_dict(), round(time.time() - t0), "초", flush=True)
    J.to_csv("judged.csv", index=False)
    by = {c: list(zip(g.date, g.close, g.traded, g.base)) for c, g in o.groupby("code")}; R = []
    def one(c):
        N = naver_kr(c) or {}; h = H.get(c); T = []
        if h and h["info"].get("raw") and h["info"].get("level") is not False:
            T = [(x["date"], float(x["close"]), int(int(x["volume"]) > 0), float(x["base"] or 0)) for x in read("KR", c) if x["base"] not in ("", None)]
        n = len(T); T += by.get(c, [])
        return [dict(code=c, **e) for e in old_events(T, N, SP.get(c, {}), "1995-01-01", "2027-01-01")]
    with ThreadPoolExecutor(8) as z:
        for i, r in enumerate(z.map(one, sorted(set(codes) | set(H)))):
            R += r
            if i % 500 == 499: print("증거", i + 1, len(R), round(time.time() - t0), "초", flush=True)
    import base64, lzma
    E = pd.DataFrame(R); E["ys"] = E.ys.map(lambda v: "/".join(f"{x:.4g}" for x in v)); E["r"] = E.r.map(lambda v: f"{v:.5g}"); E["kn"] = E.kn.map(lambda v: "" if v is None or v != v else f"{v:.4g}")
    for n, T in (("EV", E), ("JD", J.drop(columns=["name"]))):
        b = base64.b64encode(lzma.compress(T.to_csv(index=False).encode(), preset=9)).decode()
        for i in range(0, len(b), 6000): print(f"{n}{i // 6000:04d}|{b[i:i + 6000]}")
    print("끝", len(R))

if __name__ == "__main__": main()
