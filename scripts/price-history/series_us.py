# -*- coding: utf-8 -*-
"""미국: 저장된 과거(분할 반영)에서 출처가 빠뜨린 분할을 찾아 이어 붙이고, 매일 자료를 뒤에 잇는다.

알려진 고장 두 가지: (1) 분할일에 반영이 안 됨 (2) 그해 첫 거래일까지만 반영되고 그 앞은 안 됨 (예: 2026년 가을에 병합한 종목의 2025년 값).
고치는 조건: 분할 기록(야후 또는 stockanalysis.com)이 있고, 그 비율만큼 그 자리에서 가격이 끊겨 있을 때만. 기록이 없는 급등락은 고치지 않는다.
"""
import json, lzma, math, os, re, sys, time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collect import datetime, get, load, server
import direct
from history_audit import read
from series_common import Saver, finish, long_breaks, ordered, spikes
import bars

def split_list():
    """stockanalysis.com 의 연도별 전체 분할 목록 {종목: {날짜: 1주가 몇 주로}}"""
    out, n = {}, {}
    def page(y, p):
        r = get(f"https://stockanalysis.com/actions/splits/{y}/__data.json", params=dict(p=p))
        if r is None or r.status_code != 200: return [], 0
        for node in r.json().get("nodes") or []:
            V = node.get("data") if node else None
            if not V or not isinstance(V[0], dict) or "props" not in V[0]: continue
            total = V[0].get("fullCount") if isinstance(V[0].get("fullCount"), int) else 0; total = V[total] if total and total < len(V) and isinstance(V[total], int) else 0
            return [{k: V[i] for k, i in V[q].items() if isinstance(i, int) and 0 <= i < len(V)} for q in V[V[0]["data"]]], total
        return [], 0
    for y in range(1998, datetime.now().year + 1):
        seen, total = set(), 0
        for p in range(1, 60):
            L, t = page(y, p); total = t or total
            new = {(x.get("date"), str(x.get("symbol")).lstrip("$"), x.get("splitRatio")) for x in L} - seen
            if not new: break
            seen |= new
        for d, q, ratio in seen:
            m = re.fullmatch(r"([\d.,]+) for ([\d.,]+)", str(ratio))
            if not m: continue
            u, w = (float(v.replace(",", "")) for v in m.groups())
            day = datetime.strptime(d, "%b %d, %Y").strftime("%Y-%m-%d") if "," in d else d[:10]
            if u and w: out.setdefault(q.replace(".", "-"), {})[day] = u / w
        n[y] = (len(seen), total)
    print("분할 목록 (받은 수, 전체)", n, flush=True)
    return out

def merge(Y, A):
    """야후 기록에 없는 분할만 다른 목록에서 더한다 (열흘 안에 같은 비율이면 같은 분할)"""
    S = {d: (k, "야후") for d, k in Y.items()}; day = lambda d: datetime.strptime(d, "%Y-%m-%d").toordinal()
    for d, k in A.items():
        if k > 0 and not any(abs(day(d) - day(e)) <= 10 for e in Y): S[d] = (k, "목록")
    return S

def stitch(R, S, seams=()):
    """R: [[날짜, 종가, 거래량, check]] (날짜 순). seams: 그해 첫 거래일까지만 반영된 고장이 여러 종목에서 확인된 해. 고친 R, 고친 내역, 기록 없이 크게 뛴 날"""
    D = [r[0] for r in R]; fixes = []; year = {}
    for i, d in enumerate(D): year.setdefault(d[:4], i)
    for e in sorted(S, reverse=True):
        k, src = S[e]; L = math.log(k)
        if abs(L) < .14 or not D or e <= D[0]: continue
        i = next((n for n, d in enumerate(D) if d >= e), None); cand = []
        near = range(max(1, (i if i is not None else len(D)) - 3), min(len(D), (i if i is not None else len(D)) + 4))
        for n in near: cand.append((0, n))
        n = year.get(e[:4])
        if n and n not in near and (e[:4] in seams or seams == "모두"): cand.append((1, n))
        best = None
        for kind, n in cand:
            a = next((q for q in range(n - 1, -1, -1) if R[q][2] > 0), n - 1); j = math.log(R[n][1] / R[a][1]); tol = min(.45, .4 * abs(L))
            # 비율이 작으면(1.25배 등) 보통 등락과 헷갈리므로, 바로 그날(또는 다음 거래일)에 거의 정확히 맞을 때만
            if abs(L) < .5 and (kind or n - (i if i is not None else len(D)) not in (0, 1) or abs(j + L) > .06): continue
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
    t0 = time.time(); A = split_list(); B = server(dict(op="histlist", market="US"))["rows"]; end = max(b["last"] for b in B)
    tail = {d: load(d) for d in (x["date"] for x in server(dict(op="days", market="US"))["days"] if x["status"] == "ok") if d > end}
    direct.prime(server, "US", "history", [b["symbol"] for b in B])
    def rows(b):
        s = b["symbol"]; R = [[r["date"], float(r["close"]), int(r["volume"]), int(r["check"]), (float(r["open"] or 0) or None, float(r["high"] or 0), float(r["low"] or 0), float(r["close"]))] for r in read("US", s)]
        for d in sorted(tail):                       # 매일 자료를 잇는다. 그날 분할이 있으면 그 앞을 모두 나눈다
            x = tail[d].get(s)
            if not x or d <= R[-1][0]: continue
            if x[5] != 1:
                for r in R: r[1] /= x[5]
            R.append([d, x[3], x[4], x[6], x[:4]])
        return R
    # 1) 어느 해에 "연초까지만 반영" 고장이 있었는지: 다섯 종목 넘게 겹쳐야 인정한다 (한두 개는 진짜 급등일 수 있다)
    st = Counter(); seam = Counter(); keep = {}; M = {b["symbol"]: merge(b["info"].get("splits") or {}, A.get(b["symbol"], {})) for b in B}
    def first(b):
        try: R = rows(b); return b, R, [f for f in stitch([list(r) for r in R], M[b["symbol"]], "모두")[1] if f[3] == "연초"]
        except Exception as e: return b, None, repr(e)
    sv = Saver("US", os.environ.get("SAVE") == "1"); ex, un, held, years = [], [], [], {}; BR = bars.Bars("US", os.environ.get("SAVE") == "1")
    def second(b, R):
        nonlocal ex, un
        s = b["symbol"]; R, fx, lp = stitch(R, M[s], seams); T = [r for r in R if r[2] > 0]
        if not T: st["거래 없음"] += 1; return
        ev = [[f[0], 1 / f[2], "출처가 빠뜨린 분할(" + f[4] + " 기록 " + f[1] + ")", 1] for f in fx]; sp = spikes(T, [q for q, r in enumerate(T) if r[3] == 2]); cut = amb = None
        for q in range(len(T) - 1, 0, -1):           # 기록 없이 4배 넘게 움직였고 한 곳에서만 확인된 날: 진짜인지 알 수 없어 그 앞을 쓰지 않는다
            if q in sp or q - 1 in sp or .25 <= T[q][1] / T[q - 1][1] <= 4: continue
            un.append((s, T[q][0], float(f"{T[q-1][1]:.6g}"), float(f"{T[q][1]:.6g}"), T[q][3]))
            if T[q][3] != 2 or T[q - 1][3] != 2: cut = T[q][0]; break
            amb = amb or T[q][0]                     # 두 곳이 확인했지만 두 곳 다 분할을 빠뜨렸을 수 있다: 그 앞은 추정으로 낮춘다
        S = [[r[0], r[1], 0 if q in sp or r[3] == 0 or (cut and r[0] < cut) else 1 if r[3] == 2 and not (amb and r[0] < amb) else 2] for q, r in enumerate(T)]
        k = sv.add(s, S, dict(events=ev, cut=cut, leaps=[u[1] for u in un if u[0] == s and u[4] == 2][:30])); st["종목"] += 1; st["고친 종목"] += bool(fx); st["튀는 값"] += len(sp); st["끊긴 종목"] += bool(cut); st["4배 넘는 움직임 앞을 추정으로 낮춘 종목"] += bool(amb)
        if sum(k): BR.add(s, S, {r[0]: (*r[4], r[2]) for r in T}, long_breaks([r[0] for r in T], [r[0] for r in R if r[2] <= 0]))
        st["못 씀"] += k[0]; st["확실"] += k[1]; st["추정"] += k[2]; ex += [(s, *f) for f in fx]
        for r in S: y = years.setdefault(r[0][:4], [0, 0, 0]); y[r[2]] += 1
    with ThreadPoolExecutor(8) as z:                 # 한 번에 다 들고 있으면 메모리가 모자라므로, 연초 고장이 없는 종목은 바로 끝내고 의심 종목만 남긴다
        seams = ()
        for i, (b, R, f) in enumerate(ordered(z, first, B)):
            if R is None: st["오류"] += 1; print("오류", b["symbol"], f); continue
            if f: held.append((b, R)); seam.update({x[1][:4] for x in f})
            else: second(b, R)
            if i % 1000 == 999: print("미국", i + 1, dict(st), round(time.time() - t0), "초", flush=True)
    seams = {y for y, n in seam.items() if n >= 5}; print("연초 고장 의심", dict(seam), "인정", seams)
    for b, R in held: second(b, R)
    print("끝 미국", dict(st), "바이트", sv.total, round(time.time() - t0), "초"); print("연도별 확실·추정%", {y: (round(100 * v[1] / sum(v)), round(100 * v[2] / sum(v))) for y, v in sorted(years.items())})
    for i in range(0, len(ex), 20): print("F", ex[i:i + 20])
    print("남은 4배 움직임", Counter(u[4] for u in un)); print("인정 안 한 연초 의심", [(b["symbol"]) for b, R in held][:80]); sv.flush(); BR.finish(max([end, *tail])); finish(sv, st)

if __name__ == "__main__": main()
