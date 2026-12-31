# -*- coding: utf-8 -*-
"""저장된 종목별 과거를 전부 다시 읽어 검사하고, 매일 쌓이는 자료와 이음매가 맞는지 본다. 사용: python history_audit.py KR|US"""
import lzma, os, statistics, sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collect import day_csv, load, server
import direct

def read(m, s):
    f = direct.fetch(server, m, "history", s)
    if not f: return None
    L = lzma.decompress(f).decode().strip().split("\n"); H = L[0].split(",")
    return [dict(zip(H, l.split(","))) for l in L[1:]]

def main(m):
    B = server(dict(op="histlist", market=m))["rows"]; bad, order, shape, big, seam, seam_ok, seam_n = [], [], 0, Counter(), [], 0, 0
    days = [d["date"] for d in server(dict(op="days", market=m))["days"] if d["status"] == "ok"]
    if m == "KR":
        first = days[0]; F = {p[0]: p for p in (l.split(",") for l in day_csv("KR", first).split("\n")[1:-1])}
    else:
        recent = days[:21]; F = {d: load(d) for d in recent}
    direct.prime(server, m, "history", [b["symbol"] for b in B])
    def one(b):
        try: return b, read(m, b["symbol"])
        except Exception as e: return b, repr(e)
    jumps = Counter(); jex = []; dup = []
    with ThreadPoolExecutor(8) as z:
        for b, R in z.map(one, B):
            s = b["symbol"]
            if not isinstance(R, list) or len(R) != b["rows"] or R[0]["date"] != b["first"] or R[-1]["date"] != b["last"] or sum(r["check"] == "2" for r in R) != b["confirmed"]: bad.append((s, str(R)[:60])); continue
            D = [r["date"] for r in R]
            if D != sorted(set(D)): order.append(s)
            for r in R:
                if r["check"] != "0" and r["high"] and r["low"] and float(r["low"]) > float(r["close"]) * 1.001 or r["high"] and float(r["high"]) < float(r["close"]) * .999: shape += r["check"] != "0"
            for a, r in zip(R, R[1:]):           # 두 곳이 일치했다는 날의 하루 움직임이 제도상 한도를 넘는지
                if r["check"] != "2" or a["check"] != "2" or not int(r["volume"]) or not int(a["volume"]): continue
                p = float(r["base"]) if m == "KR" and float(r.get("base") or 0) > 0 else float(a["close"]); q = float(r["close"]) / p - 1
                lim = (.301 if r["date"] >= "2015-06-15" else .151) if m == "KR" else 3
                if abs(q) > lim + (2 / p if m == "KR" else 0): jumps[r["date"][:4]] += 1; jex.append((s, r["date"], p, float(r["close"])))
            if m == "KR":
                if s in F and R[-1]["date"] >= "2019-12-20" and float(R[-1]["check"]) == 2:
                    seam_n += 1; base = float(F[s][9])
                    if base == float(R[-1]["close"]): seam_ok += 1
                    else: seam.append((s, R[-1]["date"], float(R[-1]["close"]), base))
            else:
                H = {r["date"]: r for r in R[-40:]}; sp = [(d, F[d][s][5]) for d in recent if s in F[d] and F[d][s][5] != 1]
                for d in recent:
                    if d not in H or s not in F[d] or F[d][s][6] != 2 or H[d]["check"] != "2": continue
                    k = 1.0
                    for e, x in sp:
                        if e > d: k *= x
                    a, c = float(H[d]["close"]), F[d][s][3] / k; seam_n += 1
                    if abs(a / c - 1) <= .0006 + .0051 / F[d][s][3]: seam_ok += 1
                    else: seam.append((s, d, a, round(c, 4)))
    print("과거 검사", m, "종목", len(B), "행", sum(b["rows"] for b in B), "파일 이상", len(bad), bad[:5], "날짜 순서·중복 이상", order[:10], "확정인데 고저 이상", shape)
    print("이음매", m, "비교", seam_n, "일치", seam_ok, "다름", len(seam), seam[:40])
    print("한도 넘는 움직임(확정된 날)", sum(jumps.values()), dict(sorted(jumps.items())), jex[:40])
    if bad or order: sys.exit("저장된 과거에 이상이 있습니다")

if __name__ == "__main__": main(sys.argv[1])
