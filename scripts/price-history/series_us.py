# -*- coding: utf-8 -*-
"""미국: 저장된 과거(분할 반영)에서 출처가 빠뜨린 분할을 찾아 이어 붙이고, 매일 자료를 뒤에 잇는다.

알려진 고장 두 가지: (1) 분할일에 반영이 안 됨 (2) 그해 첫 거래일까지만 반영되고 그 앞은 안 됨 (예: 2026년 가을에 병합한 종목의 2025년 값).
고치는 조건: 분할 기록(야후 또는 stockanalysis.com)이 있고, 그 비율만큼 그 자리에서 가격이 끊겨 있을 때만. 기록이 없는 급등락은 고치지 않는다.
"""
import base64, json, lzma, math, os, re, sys, time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collect import datetime, get, load, server
from history_audit import read

def split_list():
    """stockanalysis.com 의 연도별 전체 분할 목록 {종목: {날짜: 1주가 몇 주로}}"""
    out, n = {}, Counter()
    def page(a):
        r = get(f"https://stockanalysis.com/actions/splits/{a[0]}/", params=dict(p=a[1]) if a[1] > 1 else None)
        return a, re.findall(r'\{date:"([A-Z][a-z]{2} \d+, \d{4})",symbol:"\$?([^"]+)".*?splitRatio:"([\d.]+) for ([\d.]+)"', r.text) if r is not None and r.status_code == 200 else []
    for y in range(1998, datetime.now().year + 1):
        seen = set()
        for p in range(1, 60):
            _, L = page((y, p)); new = [x for x in L if x not in seen]
            if not new: break
            seen |= set(new)
        for d, s, a, b in seen:
            if float(b): out.setdefault(s.replace(".", "-"), {})[datetime.strptime(d, "%b %d, %Y").strftime("%Y-%m-%d")] = float(a) / float(b)
        n[y] = len(seen)
    print("분할 목록", dict(n), flush=True)
    return out

def merge(Y, A):
    """야후 기록에 없는 분할만 다른 목록에서 더한다 (열흘 안에 같은 비율이면 같은 분할)"""
    S = {d: (k, "야후") for d, k in Y.items()}; day = lambda d: datetime.strptime(d, "%Y-%m-%d").toordinal()
    for d, k in A.items():
        if k > 0 and not any(abs(day(d) - day(e)) <= 10 for e in Y): S[d] = (k, "목록")
    return S

def stitch(R, S):
    """R: [[날짜, 종가, 거래량, check]] (날짜 순). 고친 R, 고친 내역, 기록 없이 크게 뛴 날"""
    D = [r[0] for r in R]; fixes = []; year = {}
    for i, d in enumerate(D): year.setdefault(d[:4], i)
    for e in sorted(S, reverse=True):
        k, src = S[e]; L = math.log(k)
        if abs(L) < .14 or not D or e <= D[0]: continue
        i = next((n for n, d in enumerate(D) if d >= e), None); cand = []
        near = range(max(1, (i if i is not None else len(D)) - 3), min(len(D), (i if i is not None else len(D)) + 4))
        for n in near: cand.append((0, n))
        n = year.get(e[:4])
        if n and n not in near: cand.append((1, n))
        best = None
        for kind, n in cand:
            a = next((q for q in range(n - 1, -1, -1) if R[q][2] > 0), n - 1); j = math.log(R[n][1] / R[a][1]); tol = min(.45, .4 * abs(L))
            if abs(j + L) < tol and abs(j) > .55 * abs(L): best = min(best or (9, 9, 0, 0), (kind, abs(j + L), n, j))
        if best:
            n = best[2]
            for q in range(n): R[q][1] /= k
            fixes.append([D[n], e, round(k, 6), ["분할일", "연초"][best[0]], src])
    leap = []; t = [i for i in range(len(R)) if R[i][2] > 0]
    for a, b in zip(t, t[1:]):
        x = R[b][1] / R[a][1]
        if not .25 <= x <= 4: leap.append([R[b][0], float(f"{R[a][1]:.6g}"), float(f"{R[b][1]:.6g}"), R[b][3]])
    return R, fixes, leap

def main():
    t0 = time.time(); A = split_list(); B = server(dict(op="histlist", market="US"))["rows"]
    B = B[:: int(os.environ.get("STEP", "1"))]; st = Counter(); ex = []; un = []; bydate = Counter()
    def one(b):
        try:
            R = [[r["date"], float(r["close"]), int(r["volume"]), int(r["check"])] for r in read("US", b["symbol"])]
            return b, stitch(R, merge(b["info"].get("splits") or {}, A.get(b["symbol"], {})))
        except Exception as e: return b, repr(e)
    with ThreadPoolExecutor(8) as z:
        for i, (b, x) in enumerate(z.map(one, B)):
            if isinstance(x, str): st["오류"] += 1; print("오류", b["symbol"], x); continue
            R, fx, lp = x; st["종목"] += 1; st["고친 종목"] += bool(fx); st["뛴 종목 전"] += bool(b["info"].get("jumps")); st["뛴 종목 후"] += bool(lp)
            for f in fx: st["고침 " + f[3] + " " + f[4]] += 1; ex.append((b["symbol"], *f))
            for q in lp: st["남은 뜀 check%d" % q[3]] += 1; bydate[q[0]] += 1; un.append((b["symbol"], *q))
            if i % 1000 == 999: print("미국", i + 1, dict(st), round(time.time() - t0), "초", flush=True)
    print("끝", dict(st)); print("많이 겹친 날", bydate.most_common(8))
    for i in range(0, min(len(ex), 700), 20): print("F", ex[i:i + 20])
    for i in range(0, min(len(un), 1200), 25): print("U", [(s, d, a, b, c) for s, d, a, b, c in un[i:i + 25]])

if __name__ == "__main__": main()
