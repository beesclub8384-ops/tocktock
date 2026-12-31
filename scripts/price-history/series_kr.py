# -*- coding: utf-8 -*-
"""한국: 분할·감자·권리락으로 끊긴 종가를 이어 붙인다.
2020년부터: 거래소 공식 자료의 기준가와 상장주식수로 판정(kr_events.judge).
2019년까지: 주식수가 없어 기준가·쉰 날 수·야후 분할 기록·네이버 수정주가로 판정(rule). 이 규칙을 정답이 있는 2020년 이후에도 똑같이 적용해 점수를 낸다.
1995-05 이전(네이버의 수정된 가격)은 첫 실제 가격 날의 배율로 맞춰 앞에 붙인다.
"""
import math, os, statistics, sys, time
from collections import Counter
from fractions import Fraction
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, pandas as pd
from collect import day_csv, server
import direct
from history import KST, naver_kr, yahoo_all
from history_audit import read
import kr_events
from series_common import Saver, finish, long_breaks, ordered, spikes
import bars

def official():
    days = [d["date"] for d in server(dict(op="days", market="KR"))["days"] if d["status"] == "ok"]; R = []
    direct.prime(server, "KR", "day", days)
    def one(d): return d, day_csv("KR", d).split("\n")[1:-1]
    with ThreadPoolExecutor(8) as z:
        for i, (d, L) in enumerate(z.map(one, days)):
            for l in L:
                c, nm, mk, o, h, lo, cl, v, val, base, sh = l.split(",")
                R.append((d, c, nm, mk, float(cl), int(v), int(sh), float(base), int(int(v) > 0 and float(o) > 0), float(o), float(h), float(lo)))
            if i % 300 == 299: print("공식", i + 1, flush=True)
    return pd.DataFrame(R, columns="date code name market close volume shares base traded open high low".split())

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

def tick(p, old):
    new = 1 if p < 2000 else 5 if p < 5000 else 10 if p < 20000 else 50 if p < 50000 else 100 if p < 200000 else 500 if p < 500000 else 1000
    return max(new, 5 if p < 5000 else 10 if p < 10000 else 50 if p < 50000 else 100 if p < 100000 else 500 if p < 500000 else 1000) if old else new

def exact(pc, r, old):
    """기준가가 '전날 종가 x 간단한 분수'를 호가단위로 맞춘 값이면 그 분수"""
    for f in [x for k in range(2, 101) for x in (float(k), 1 / k)] + [1.5, 2 / 3, 2.5, .4, 4 / 3, .75, 5 / 3, .6]:
        if abs(pc * r - pc * f) <= 1.01 * tick(pc * f, old): return f

def neat(v):
    x = v if v >= 1 else 1 / v; f = float(Fraction(x).limit_denominator(5)); return abs(x / f - 1) < .004 and f > 1.02

def rule(e):
    """(배율, 종류, 상태) 상태: 1 확실, 2 추정, 0 가릴 수 없음"""
    r, pc, old = e["r"], e["pc"], e["date"] < "2020"; y = e["date"][:4]
    if abs(r - 1) <= .004: return 1.0, "호가단위", 1
    if e["halt"] <= 3:
        if e["kn"] and abs(e["kn"] * r - 1) < .015: return (exact(pc, r, old) if not .55 < r < 1.8 else None) or r, "권리락" if r < 1 else "기준가 변경", 1
        if y <= "1996" or r > 1: return 1.0, "기준가 잡음", 1 if e["kn"] and abs(e["kn"] - 1) < .003 else 2   # 1996년까지의 기준가는 잡음이 많다. 네이버도 고치지 않았으면 사건이 아니다
        if e["date"] >= "2013-07" and not e["ys"] and e["kn"] and abs(e["kn"] - 1) < .003: return 1.0, "시장 이전 추정", 2   # 코넥스에서 코스닥으로 옮긴 날은 기준가만 새로 매겨진다
        return exact(pc, r, old) if r < .55 and exact(pc, r, old) else r, "권리락", 1 if not e["kn"] or abs(e["kn"] - 1) < .003 or e["ys"] else 2   # 1997년부터는 네이버가 빠뜨린 권리락이 있다(2020년 이후 채점에서 확인)
    g = 1 / math.prod(e["ys"]) if e["ys"] else None; ex = exact(pc, r, old)
    if g and e["halt"] > 100 and abs(r / g - 1) >= .03: return 1.0, "가릴 수 없음", 0     # 오래 쉬는 동안 감자·증자가 겹친 경우가 많다
    if g and neat(g) and .45 <= r / g <= 2.1: return g, "분할·병합·감자", 1 if not .55 < g < 1.9 or abs(r / g - 1) < .03 else 2
    if g and ex and abs(r / g - 1) < .03: return ex, "분할·병합·감자", 1
    if g: return r, "인적분할 등", 2
    if ex and (ex >= 2.99 or ex <= .334): return ex, "분할·병합·감자", 1
    if ex in (2.0, .5) and e["halt"] < 40: return ex, "분할·병합·감자", 2
    if y >= "1997" and e["halt"] < 60 and .49 <= r < .8 and e["kn"] and abs(e["kn"] * r - 1) < .03: return r, "인적분할 등", 2
    if .49 <= r <= 2.05: return 1.0, "거래재개 평가가격", 1 if e["halt"] >= 30 and ex not in (2.0, .5) else 2
    return 1.0, "가릴 수 없음", 0

# 사무실 PC 정리본에서 채점 담당이 찾아 고친 것
OVERRIDE = {("036630", "2025-11-12"): "U", ("078590", "2021-08-24"): "SPIN", ("024950", "2026-04-20"): "V", ("223220", "2022-03-17"): "V", ("096300", "2021-11-16"): "DIST", ("096300", "2022-09-08"): "DIST", ("099340", "2020-02-27"): "DIST", ("152550", "2022-12-14"): "DIST", ("168490", "2023-12-27"): "DIST", ("417310", "2026-08-28"): "DIST"}
KIND = dict(R="권리락", S1="분할·병합·감자", S2="분할·병합·감자", S3="분할·병합·감자", SPIN="인적분할", DIST="분배")

def new_events(J):
    out = {}
    for j in J.itertuples():
        v = OVERRIDE.get((j.code, j.date), j.verdict)
        if v in ("T", "N0", "M", "V"): continue
        if v == "U": x = (1.0, "가릴 수 없음", 0)
        elif v in ("SPIN", "DIST"): sf = j.spinoff_ref_factor; x = (float(sf) if sf == sf and sf else j.base / j.prev_close, KIND[v], 2)
        else: x = (float(j.factor), KIND[v], 1)
        out.setdefault(j.code, []).append((j.date, *x))
    return out

def chain(T, ev):
    """T: [[날짜, 실제 종가, check]] 거래일만. ev: [(날짜, 배율, 종류, 상태)] -> [(날짜, 이어 붙인 종가, use)], 끊긴 날"""
    ev = sorted(ev, reverse=True); k, st, cut, i, out = 1.0, 1, None, 0, []
    for d, c, q in reversed(T):
        while i < len(ev) and ev[i][0] > d:
            k *= ev[i][1]
            if ev[i][3] == 0 and st: st = 0; cut = ev[i][0]
            elif ev[i][3] == 2 and st == 1: st = 2
            i += 1
        out.append([d, c * k, 0 if st == 0 or q == 0 else 1 if st == 1 and q == 2 else 2])
    return out[::-1], cut

def main():
    t0 = time.time(); o = official(); print("공식 행", len(o), round(time.time() - t0), "초", flush=True)
    H = {x["symbol"]: x for x in server(dict(op="histlist", market="KR"))["rows"]}
    direct.prime(server, "KR", "history", list(H))
    codes = sorted(o.code.unique()); mk = o.groupby("code").market.last().to_dict()
    SP = {c: dict(H[c]["info"].get("splits") or {}) for c in H}; miss = [c for c in codes if c not in H]
    with ThreadPoolExecutor(8) as z:
        for c, r in zip(miss, z.map(lambda c: yahoo_all(c + (".KQ" if mk[c] == "KOSDAQ" else ".KS"), KST), miss)): SP[c] = r[1] or {}
    G, F, cal = kr_events.gaps(o, {c: sorted(v.items()) for c, v in SP.items()}); J = kr_events.judge(G, F, cal); NEW = new_events(J)
    print("2020년 이후 판정", len(J), J.verdict.value_counts().to_dict(), round(time.time() - t0), "초", flush=True)
    by = {c: list(zip(g.date, g.close, g.traded, g.base)) for c, g in o.groupby("code")}
    px = {c: (g.date.tolist(), g[["open", "high", "low", "close", "volume"]].to_numpy(float), g.traded.to_numpy()) for c, g in o.groupby("code")}; BR = bars.Bars("KR", os.environ.get("SAVE") == "1")
    def one(c):
        try:
            h = H.get(c); N = naver_kr(c) or {}; P = read("KR", c) if h else []; off = by.get(c, []); sp = SP.get(c, {})
            raw = bool(h and h["info"].get("raw") and h["info"].get("level") is not False)
            D = [x for x in P if x["base"] not in ("", None)] if raw else []; T = [(x["date"], float(x["close"]), int(int(x["volume"]) > 0), float(x["base"])) for x in D]
            E = old_events(T + off, N, sp, "1995-01-01", "2027-01-01"); done = {x[0] for x in NEW.get(c, [])}
            ev = [(e["date"], *rule(e)) for e in E if e["date"] < "2020" or e["prev"] < "2020-01-02" and e["date"] not in done]   # 2019년에 멈춰 2020년에 다시 거래된 종목도 여기서 판정한다
            allev = ev + NEW.get(c, []); chk = {x["date"]: int(x["check"]) for x in P}
            L = [[d, p, chk[d]] for d, p, t, _ in T if t] + [[d, p, 2] for d, p, t, _ in off if t]
            if not L: return c, None
            S, cut = chain(L, allev); first = S[0][0]; pre = [x for x in P if x["date"] < first and int(x["volume"]) > 0]
            if pre:                                  # 네이버의 수정된 가격만 있는 앞부분
                m = [y[1] / N[y[0]][3] for y in S[:60] if y[0] in N][:15]
                if m: k = statistics.median(m); S = [[x["date"], float(x["close"]) * k, 2 if raw and S[0][2] and int(x["check"]) else 0] for x in pre] + S
            evd = {x[0] for x in allev}
            for q in range(len(S) - 1, 0, -1):
                a, b = S[q - 1], S[q]; x = b[1] / a[1]
                if b[0] >= "2020" or .45 <= x <= 2.2 or S[q][0] < first and .65 <= x <= 1.35: continue
                if b[0] <= first or b[0] in evd or .45 > x and len(S) - q > 15 or x > 2.2:
                    cut = max(cut or "", b[0]) or None
                    for w in S[:q]: w[2] = 0
                    break
            for w in S:                              # 네이버 자료는 1990-03-02 에 눈금이 통째로 바뀐다
                if w[0] < "1990-03-05": w[2] = 0
            for q in range(len(S) - 1, 0, -1):       # 2020년 전 하루 2배·반토막은 상하한가로 나올 수 없다: 빠뜨린 사건일 수 있어 그 앞은 추정
                if S[q][0] < "2020" and not .5 <= S[q][1] / S[q - 1][1] <= 2:
                    for w in S[:q]: w[2] = min(w[2], 1) * 2
                    break
            # 채점: 2020년 이후 사건을 옛 규칙으로 다시 판정했을 때 2020-01 가격이 정답과 얼마나 다른가
            old = [(e["date"], *rule({**e, "date": e["date"]})) for e in E if e["date"] >= "2020-01-03"]; new = [x for x in NEW.get(c, []) if x[0] >= "2020-01-03"]
            z = lambda q: (math.prod(x[1] for x in q), min([x[3] or 0 for x in q] or [1]) if all(x[3] for x in q) else 0)
            raw = {x["date"]: (float(x["open"] or 0) or None, float(x["high"] or 0), float(x["low"] or 0), float(x["close"]), int(x["volume"])) for x in P if int(x["volume"]) > 0}
            if c in px: raw.update({d: tuple(v) for d, v, t in zip(px[c][0], px[c][1].tolist(), px[c][2]) if t})
            idle = [x["date"] for x in P if int(x["volume"]) <= 0] + ([d for d, t in zip(px[c][0], px[c][2]) if not t] if c in px else [])
            return c, dict(raw=raw if c in BR.want else None, breaks=long_breaks([w[0] for w in S], idle), S=S, sure=[q for q, w in enumerate(S) if w[0] >= "2020" or chk.get(w[0]) == 2], ev=sorted([e for e in allev if e[1] != 1 or e[3] == 0]), cut=cut, score=(z(old), z(new), bool(new or any(x[1] != 1 for x in old))))
        except Exception as e: return c, repr(e)
    sv = Saver("KR", os.environ.get("SAVE") == "1"); st = Counter(); kinds = Counter(); sc = Counter(); leap = []; bad = []; years = {}
    with ThreadPoolExecutor(8) as z:
        for i, (c, x) in enumerate(ordered(z, one, sorted(set(codes) | set(H)))):
            if x is None: st["거래 없음"] += 1; continue
            if isinstance(x, str): st["오류"] += 1; print("오류", c, x); continue
            S = x["S"]
            for q in spikes(S, x["sure"]): S[q][2] = 0; st["튀는 값"] += 1
            for a, b in zip(S, S[1:]):               # 이어 붙인 뒤에도 하루에 2배 넘게 움직인 날
                if a[2] and b[2] and not .5 <= b[1] / a[1] <= 2: leap.append((c, b[0], float(f"{a[1]:.6g}"), float(f"{b[1]:.6g}")))
            k = sv.add(c, S, dict(events=[[d, float(f"{f:.8g}"), n, s] for d, f, n, s in x["ev"]], cut=x["cut"], market=mk.get(c)))
            if x["raw"] and sum(k): BR.add(c, S, x["raw"], x["breaks"])
            st["종목"] += 1; st["못 씀"] += k[0]; st["확실"] += k[1]; st["추정"] += k[2]; st["끊긴 종목"] += bool(x["cut"])
            for e in x["ev"]: kinds[e[2] + ("" if e[3] == 1 else "(추정)" if e[3] == 2 else "")] += 1
            for r in S: y = years.setdefault(r[0][:4], [0, 0, 0]); y[r[2]] += 1
            (fo, so), (fn, sn), has = x["score"]
            if has and sn == 1:
                sc[("맞음" if abs(fo / fn - 1) < .006 else "틀림") if so == 1 else "추정이라 함" if so == 2 else "모른다 함"] += 1
                if so == 1 and abs(fo / fn - 1) >= .006: bad.append((c, round(fo, 4), round(fn, 4)))
            if i % 500 == 499: print("한국", i + 1, dict(st), round(time.time() - t0), "초", flush=True)
    print("끝 한국", dict(st), "바이트", sv.total, round(time.time() - t0), "초"); print("사건", dict(kinds))
    print("옛 규칙 채점(정답 = 주식수 판정, 사건이 있던 종목)", dict(sc), bad[:40])
    print("연도별 확실%", {y: round(100 * v[1] / sum(v)) for y, v in sorted(years.items())}); print("이은 뒤에도 하루 2배 넘게", len(leap), leap[:80]); sv.flush(); BR.finish(o.date.max()); finish(sv, st)

if __name__ == "__main__": main()
