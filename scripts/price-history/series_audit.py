# -*- coding: utf-8 -*-
"""저장된 이어 붙인 종가를 다시 꺼내 검사한다: 장부와 파일이 같은지, 알려진 정답과 같은지, 한국은 거래소 원본과 하루하루 맞는지."""
import math, os, sys, time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collect import server
import direct
from series_common import read_series

# (종목, 날짜, 그날 실제 종가 ÷ 그 뒤 분할)
KNOWN = {"KR": [("005930", "2018-04-27", 2650000 / 50), ("035420", "2018-10-05", 704000 / 5), ("035720", "2021-04-09", 558000 / 5)],
         "US": [("AAPL", "2020-08-28", 499.23 / 4), ("NVDA", "2024-06-07", 1208.88 / 10), ("TSLA", "2022-08-24", 891.29 / 3), ("AMZN", "2022-06-03", 2447 / 20)]}

def main(m):
    B = {x["symbol"]: x for x in server(dict(op="serieslist", market=m))["rows"]}; P, st, no = [], Counter(), []; X = {}
    if m == "KR":
        from series_kr import official
        for r in official().itertuples():
            if r.traded: X.setdefault(r.code, []).append((r.date, r.close, r.base))
    direct.prime(server, m, "series", list(B))
    def one(s):
        b = B[s]
        try: R = read_series(m, s) or (time.sleep(3), read_series(m, s))[1]
        except Exception as e: return s, None, repr(e)
        if not R: return s, None, "파일 없음"
        k = [sum(r[2] == i for r in R) for i in range(3)]; e = []
        if [len(R), R[0][0], R[-1][0], *k] != [b["rows"], b["first"], b["last"], b["unusable"], b["sure"], b["approx"]]: e.append("장부와 다름")
        if any(a[0] >= c[0] for a, c in zip(R, R[1:])): e.append("날짜 순서")
        if any(not r[1] > 0 or not math.isfinite(r[1]) for r in R): e.append("가격 이상")
        n = Counter(); bad = []; D = {r[0]: r for r in R}
        if s in X:
            ev = {x[0] for x in b["info"].get("events") or []}
            if X[s][-1][0] == R[-1][0] and X[s][-1][1] != R[-1][1]: e.append(f"마지막 값 {X[s][-1][1]}≠{R[-1][1]}")
            for a, c in zip(X[s], X[s][1:]):
                if a[0] not in D or c[0] not in D: n["빠진 날"] += 1; continue
                q = D[c[0]][1] / D[a[0]][1]; n["비교"] += 1
                if abs(q / (c[1] / a[1]) - 1) < 1e-4: n["원본 그대로"] += 1
                elif any(a[0] < v <= c[0] for v in ev): n["사건 날"] += 1; n["사건 날(기준가와 같음)"] += abs(q / (c[1] / c[2]) - 1) < .006
                else: bad.append((c[0], round(q, 4), round(c[1] / a[1], 4)))
        return s, D, e, n, bad
    with ThreadPoolExecutor(8) as z:
        for g in z.map(one, sorted(B)):
            if g[1] is None: no.append((g[0], g[2])); continue
            s, D, e, n, bad = g; st["종목"] += 1; st["행"] += len(D); st.update(n)
            if e: no.append((s, e))
            if bad: st["설명 안 되는 날"] += len(bad); no.append((s, bad[:3]))
            for q, d, v in KNOWN[m]:
                if q == s: ok = d in D and abs(D[d][1] / v - 1) < .002 and D[d][2] == 1; print("정답 확인", s, d, round(v, 4), D.get(d), "맞음" if ok else "틀림"); no += [] if ok else [(s, "정답과 다름")]
    print("이어 붙인 종가 검사", m, dict(st), "이상", len(no), [x for x in no if isinstance(x[1], str)][:20], no[:40], flush=True)
    if no: P.append(f"이어 붙인 종가 검사 {m}: 이상 {len(no)}개 {no[:5]}"); open("problems.txt", "a", encoding="utf-8").write("- " + P[0] + "\n"); sys.exit(1)

if __name__ == "__main__": main(sys.argv[1])
