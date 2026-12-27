# -*- coding: utf-8 -*-
"""상장 이후 과거 일별 시세를 종목마다 두 곳에서 받아 날짜별로 대조해 저장한다 (한 번 돌리는 작업, 멈추면 이어받음)

사용: python history.py KR|US   (price-history.yml 의 history 입력)
미국: 야후(상장일부터)를 네이버(2010-07부터)와 대조. 가격은 분할을 과거까지 반영한 값(만든 날 기준, 분할 목록은 장부 info.splits).
한국: 다음 금융(1995-05부터, 그날 거래된 가격 그대로)·네이버(1990년부터)·야후(2000년부터) 세 곳의 다수결. 2019년까지만 저장한다(2020년부터는 거래소 공식 자료).
     base = 그날의 기준가(다음 금융의 종가 - 전일비). 전날 종가와 다르면 그날 분할·권리락 등이 있었다는 뜻. base 가 0 이거나 빈칸이면 모름(상장 첫날 등). 1995-05 이전은 네이버의 수정된 가격이라 눈금이 다르고 base 가 비어 있다.
배당은 반영하지 않는다. 거래량 0 = 거래 없는 날(시가·고가·저가 빈칸, 종가는 직전 종가).
check: 2 = 두 곳 이상 일치, 1 = 한 곳에만 있음, 0 = 서로 다름(기준 출처의 값을 적음)
대조 방법: 두 곳은 분할·분사 반영 방식이 달라 값의 배율이 다를 수 있다. 앞뒤 날들의 배율(가운데 값)과 그날 배율이 같으면 같은 가격으로 본다.
"""
import base64, bisect, json, lzma, math, os, statistics, sys, time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collections import Counter
import requests
from collect import DRY, NY, UA, datetime, get, naver, re, server, timedelta, timezone, us_universe
KST = timezone(timedelta(hours=9))
VERSION = dict(US=3, KR=3)   # 대조 방법이 바뀌면 올린다. 다른 판으로 저장된 종목은 다시 받는다
HEAD = "date,open,high,low,close,volume,check"

def yahoo_all(s, tz):
    r = get(f"https://query1.finance.yahoo.com/v8/finance/chart/{s}", params=dict(period1=-2208988800, period2=int(time.time()), interval="1d", events="splits"), timeout=60)
    if r is None: return None, {}
    if r.status_code != 200: return {}, {}
    try:
        x = r.json()["chart"]["result"][0]; q = x["indicators"]["quote"][0]; out = {}
        day = lambda t: (datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=t)).astimezone(tz).strftime("%Y-%m-%d")
        for i, t in enumerate(x.get("timestamp") or []):
            v = [q[k][i] for k in ("open", "high", "low", "close")]
            if any(a is None or a <= 0 for a in v): continue
            out[day(t)] = tuple(v) + (q["volume"][i] or 0,)
        return out, {day(v["date"]): v["numerator"] / v["denominator"] for v in ((x.get("events") or {}).get("splits") or {}).values() if v.get("denominator")}
    except (KeyError, IndexError, TypeError, ValueError): return {}, {}

def naver_us(code):
    r = get(f"https://api.stock.naver.com/chart/foreign/item/{code}/day", params=dict(startDateTime="196001010000", endDateTime=datetime.now(NY).strftime("%Y%m%d") + "0000"), timeout=60)
    out = {}
    if r is None: return None
    try: J = r.json() if r.status_code == 200 else []
    except ValueError: return None
    for x in J:
        try:
            d = x["localDate"]; v = tuple(float(x[k]) for k in ("openPrice", "highPrice", "lowPrice", "closePrice"))
            if min(v) > 0: out[f"{d[:4]}-{d[4:6]}-{d[6:]}"] = v + (int(x["accumulatedTradingVolume"] or 0),)
        except (KeyError, TypeError, ValueError): pass
    return out

def naver_kr(code):
    r = get("https://api.finance.naver.com/siseJson.naver", params=dict(symbol=code, requestType=1, startTime="19800101", endTime=datetime.now(KST).strftime("%Y%m%d"), timeframe="day"), timeout=60)
    if r is None: return None
    out = {}
    for m in re.finditer(r'\["(\d{8})",\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)', r.text):
        d = m[1]; v = tuple(float(m[i]) for i in range(2, 6))
        if v[3] > 0: out[f"{d[:4]}-{d[4:6]}-{d[6:]}"] = v + (int(float(m[6])),)
    return out

LABEL = Counter(); DAUM = Counter()   # 다음 금융 응답 종류별 횟수 (막혔는지 보려고)

def daum(code):
    """그날 거래된 가격 그대로 {날짜: (시,고,저,종,거래량,기준가)}"""
    out, page, total = {}, 1, 1
    while page <= total:
        r = None
        for i in range(5):
            try:
                r = requests.get(f"https://finance.daum.net/api/quote/A{code}/days", params=dict(symbolCode=f"A{code}", page=page, perPage=1000, pagination="true"), headers={**UA, "Referer": f"https://finance.daum.net/quotes/A{code}"}, timeout=(10, 30))
                if r.status_code == 200: j = r.json(); break
                DAUM[r.status_code] += 1
                if r.status_code in (400, 404): return out      # 다음에 없는 종목
                if r.status_code == 500 and i >= 2: return out
                if r.status_code in (403, 429): time.sleep(20)
            except (requests.RequestException, ValueError) as e: DAUM[type(e).__name__] += 1
            time.sleep(3 * (i + 1))
        else: return None
        total = j.get("totalPages") or 0
        for x in j.get("data") or []:
            try:
                c = float(x["tradePrice"]); k = str(x["change"]); LABEL[k] += 1   # RISE·EVEN·UPPER… 는 오름, FALL·LOWER… 는 내림
                ch = abs(float(x["changePrice"] or 0)) * (1 if k[:1] in "RUE" else -1)
                if c > 0: out[x["date"][:10]] = (float(x["openingPrice"] or 0), float(x["highPrice"] or 0), float(x["lowPrice"] or 0), c, int(x["accTradeVolume"] or 0), c - ch)
            except (KeyError, TypeError, ValueError): pass
        page += 1
    return out

def agree(A, B, tol, event=()):
    """두 곳의 종가가 같은 날들. 그날 배율이 앞뒤 15일의 가운데 값과 같고, 다른 날 5일 이상이 그 배율을 받쳐 줘야 한다.
    배율이 잠깐 바뀌었다 제자리로 돌아온 구간(실제 분할·권리락 event 가 아닌 것)은 한쪽 오류다. 다른 날들의 배율은 가까운 일치한 날의 것을 쓴다(앞뒤가 다르면 None)"""
    both = sorted(d for d in A if d in B); n = len(both); R = [B[d][3] / A[d][3] for d in both]
    T = [tol(d, A[d][3], B[d][3]) for d in both]; S = [statistics.median(R[max(0, i - 7):i + 8]) for i in range(n)]; ok = []
    for i in range(n):
        near = sum(abs(R[j] / S[i] - 1) <= T[j] for j in range(max(0, i - 7), min(n, i + 8)) if j != i)
        ok.append(abs(R[i] / S[i] - 1) <= T[i] and near >= 5 or n < 15 and abs(R[i] - 1) <= T[i])
    runs = []                                    # 배율이 같은 구간 [처음, 끝, 배율]
    for i in range(n):
        if ok[i]:
            if runs and abs(S[i] / runs[-1][2] - 1) <= max(.01, T[i]): runs[-1][1] = i
            else: runs.append([i, i, S[i]])
    k = 1
    while k < len(runs) - 1:
        p, x, q = runs[k - 1:k + 2]
        if abs(p[2] / q[2] - 1) <= .01 and x[1] - x[0] < 130 and not (both[x[0]] in event and both[q[0]] in event):
            for i in range(x[0], x[1] + 1): ok[i] = False
            p[1] = q[1]; del runs[k:k + 2]; k = max(1, k - 1)
        else: k += 1
    good = [i for i in range(n) if ok[i]]; seg = {}
    for i, d in enumerate(both): seg[d] = S[i] if ok[i] else scale(both, S, good, d)
    return dict(zip(both, ok)), seg, both, (S, good)

def scale(both, S, good, d):
    """일치하지 않거나 한쪽에 없는 날의 배율. 앞뒤 일치한 날의 배율이 다르면 어느 쪽인지 알 수 없어 None"""
    k = bisect.bisect_left(good, d, key=lambda i: both[i]); near = [S[good[x]] for x in (k - 1, k) if 0 <= x < len(good)]
    return None if not near or abs(near[0] / near[-1] - 1) > .01 else near[-1]

def okrow(v): return v[2] > 0 and v[2] <= min(v[0], v[3]) * 1.0005 and v[1] >= max(v[0], v[3]) * .9995

def compare_us(A, B, sp):
    es = sorted(sp); A = dict(A)
    for e in es:                                 # 야후가 과거 값에 반영하지 않은 분할: 그날 두 곳의 배율이 꼭 분할 비율만큼 바뀐다
        c = sorted(d for d in A if d in B); i = bisect.bisect_left(c, e); r = lambda x: statistics.median(B[d][3] / A[d][3] for d in x)
        if i < 5 or len(c) - i < 5 or abs(math.log(sp[e])) < .1: continue
        if abs(r(c[i:i + 7]) / r(c[max(0, i - 7):i]) / sp[e] - 1) < .03 and abs(math.log(A[c[i]][3] / A[c[i - 1]][3] * sp[e])) < abs(math.log(A[c[i]][3] / A[c[i - 1]][3])):
            for d in A:
                if d < e: A[d] = tuple(x / sp[e] for x in A[d][:4]) + A[d][4:]
    def raw(d):                                  # 분할로 고친 값 1달러가 그날에는 몇 달러였나
        k = 1.0
        for e in es:
            if e > d: k *= sp[e]
        return k
    ok, seg, both, g = agree(A, B, lambda d, a, b: .0007 + 1.2 * .005 / (a * raw(d)) + 1.2 * .00005 / b); out, breaks = {}, []
    for d, v in A.items():
        c = 1 if d not in ok else 2 if ok[d] else 0
        # 그날 값이 1달러 미만이면 야후는 둘째 자리로 잘려 있다. 같은 값이면 더 자세한 네이버 쪽을 적는다
        if c == 2 and v[3] * raw(d) < 1 and okrow(B[d]): m = 1 if abs(seg[d] - 1) <= .006 / (v[3] * raw(d)) else seg[d]; v = tuple(x / m for x in B[d][:4]) + (v[4],)
        if v[4] > 0 and not okrow(v): c = 0
        out[d] = v[:5] + (None, c)
    for i, d in enumerate(both[1:], 1):
        if ok[d] and ok[both[i - 1]] and abs(math.log(seg[d] / seg[both[i - 1]])) > .01: breaks.append((d, round(seg[d] / seg[both[i - 1]], 4)))
    for d in B:                                  # 야후에 빠진 날
        if d not in A and okrow(B[d]):
            m = scale(both, *g, d) if both else 1
            out[d] = tuple(x / (m or 1) for x in B[d][:4]) + (B[d][4], None, 1 if m else 0)
    return out, breaks, []

def compare_kr(D, N, Y):
    # 다음은 실제 가격이라 반올림이 없고, 네이버는 수정가를 1원 단위로 자른다
    tol = lambda d, a, b: .0007 + .6 / min(a, b)
    ds = sorted(D); ev = {d for p, d in zip(ds, ds[1:]) if abs(D[d][5] / D[p][3] - 1) > .01}   # 다음의 기준가로 본 실제 분할·권리락 날
    dn, sn, bn, g = agree(D, N, tol, ev); dy = agree(D, Y, tol, ev)[0]; ny = agree(N, Y, tol)[0]; out, voted = {}, []
    fine = lambda d: 2 if N[d][3] >= 1000 else 0      # 1원 단위로 잘린 수정가가 작으면 실제 가격으로 되돌려도 정확하지 않다
    for d in set(D) | {d for d in N if not D or d < min(D) or d in ny or N[d][4] > 0}:
        v = D.get(d)
        if v:
            if dn.get(d) or dy.get(d): c = 2
            elif ny.get(d) and sn.get(d): v = tuple(float(round(x / sn[d])) for x in N[d][:4]) + (v[4], None); c = fine(d); voted.append(d)   # 나머지 두 곳이 같으면 그 값
            else: c = 1 if d not in dn and d not in dy else 0
        elif D and d > min(D): m = scale(bn, *g, d); v = tuple(float(round(x / (m or 1))) for x in N[d][:4]) + (N[d][4], None); c = 0 if not m else fine(d) if ny.get(d) else 1
        elif not D or d < min(D): v = N[d] + (None,); c = 2 if ny.get(d) else 1
        else: continue
        if v[4] == 0 or v[2] <= 0: v = (0, 0, 0, v[3], 0, v[5])
        elif not okrow(v): c = 0
        out[d] = v[:6] + (c,)
    return out, [], voted

def pack(rows, us):
    L = [HEAD if us else HEAD.replace("volume,", "volume,base,")]
    for d in sorted(rows):
        o, h, l, c, v, base, k = rows[d]
        if not us:
            L.append(f"{d}," + (f"{o:.0f},{h:.0f},{l:.0f}" if v else ",,") + f",{c:.0f},{int(v)}," + ("" if not base or base <= 0 else f"{base:.0f}") + f",{k}"); continue
        o = "" if d < "1992-06-15" else f"{o:.6g}"   # 이때까지 미국 일별 시가는 원래 기록이 없어 전일 종가 등으로 채워진 값이다
        L.append(f"{d},{o},{h:.6g},{l:.6g},{c:.6g},{int(v)},{k}")
    return lzma.compress(("\n".join(L) + "\n").encode(), preset=9)

def leaps(R):
    """하루에 4배 넘게 뛰거나 4분의 1 밑으로 떨어진 날 [날짜, 전날, 그날]. 진짜 급등락일 수도, 출처들이 병합·분할을 빠뜨린 것일 수도 있어 고치지 않고 적어만 둔다"""
    D = [d for d in sorted(R) if R[d][4] > 0]
    return [[d, float(f"{R[p][3]:.6g}"), float(f"{R[d][3]:.6g}")] for p, d in zip(D, D[1:]) if not .25 <= R[d][3] / R[p][3] <= 4][:50]

def main(m):
    us = m == "US"; done = {x["symbol"] for x in server(dict(op="histlist", market=m)).get("rows", []) if x["info"].get("v") == VERSION[m]}
    if us:
        N = naver(); U = [(s, s, N[s]["code"] if s in N else None) for s in sorted(us_universe())]
    else:
        # 2020년부터 지금까지 한 번이라도 상장돼 있던 종목 (폐지 종목 포함)
        C = {}
        days = [d["date"] for d in server(dict(op="days", market="KR")).get("days", []) if d.get("status") == "ok"]
        truth = {}                               # 거래소 공식 종가 표본: 다수결 방식이 얼마나 맞는지 재는 정답지
        for d in days[::25] + days[-1:]:
            truth[d] = {}
            for l in server(dict(op="get", market="KR", date=d))["csv"].split("\n")[1:-1]:
                p = l.split(","); C[p[0]] = p[2]; truth[d][p[0]] = float(p[6])
        if DRY:
            for mk, sx in (("KOSPI", 25), ("KOSDAQ", 18)):
                for pg in range(1, sx, 4):
                    for x in get(f"https://m.stock.naver.com/api/stocks/marketValue/{mk}?page={pg}&pageSize=100").json().get("stocks", [])[::20]:
                        if x.get("stockEndType") == "stock": C[x["itemCode"]] = mk
        U = [(c, c + (".KQ" if k == "KOSDAQ" else ".KS"), c) for c, k in sorted(C.items()) if k != "KONEX"]
    if DRY and us: U = U[::39]
    todo = [u for u in U if u[0] not in done]; print(m, "전체", len(U), "남음", len(todo), flush=True)
    score = [[0, 0] for _ in range(3)]; wrong = []; years = {}; stat = dict(voted=0, rows=0, c2=0, c1=0, c0=0, bytes=0, sym=0, none=0, fail=[]); t0 = time.time(); allb = []
    def one(u):
        s, ys, nc = u
        try:
            if us: A, sp = yahoo_all(ys, NY); B = naver_us(nc) if nc else {}
            else: D, A, (B, sp) = daum(nc), naver_kr(nc), yahoo_all(ys, KST)
            if A is None or B is None or (not us and D is None): return s, None
            if not A and not B and (us or not D): return s, {}
            rows, br, vt = compare_us(A, B, sp) if us else compare_kr(D, A, B)
            test = []
            if not us:
                test = [(d, rows[d][6], rows[d][3], t[nc]) for d, t in truth.items() if d < "2026-09-14" and nc in t and d in rows]
                rows = {d: v for d, v in rows.items() if d < "2020-01-01"}
                hit = [got == t for _, _, got, t in test[:12]]
                level = None if len(hit) < 3 else sum(hit) > len(hit) / 2   # 2020년 이후 거래소 종가와 눈금이 같은가
                if level is False: rows = {d: v[:6] + (0,) for d, v in rows.items()}
            return s, dict(kr={} if us else dict(level=level, raw=bool(D)), rows=rows, splits=sp, breaks=br, voted=vt, test=test)
        except Exception as e: return s, repr(e)[:200]
    batch, meta, size = {}, [], 0
    def flush():
        nonlocal batch, meta, size
        if batch: server(dict(op="hist", market=m, files=batch, rows=meta))
        batch, meta, size = {}, [], 0
    with ThreadPoolExecutor(10 if us else 8) as z:
        for i, (s, x) in enumerate(z.map(one, todo)):
            if i % 100 == 99: print(i + 1, {k: v for k, v in stat.items() if k != "fail"}, "실패", len(stat["fail"]), "다음 응답", dict(DAUM), round(time.time() - t0), "초", flush=True)
            if len(stat["fail"]) >= 60 and len(stat["fail"]) > .5 * (i + 1): sys.exit(f"대부분 받지 못해 멈춥니다. 다음 응답 {dict(DAUM)} {stat['fail'][:3]}")
            if not isinstance(x, dict): stat["fail"].append((s, x)); continue
            for d, k, got, t in (x or {}).get("test", []):
                score[k][0] += 1; score[k][1] += got != t
                if k == 2 and got != t and len(wrong) < 40: wrong.append((s, d, got, t))
            if not x or not x["rows"]: stat["none"] += 1; continue
            R = x["rows"]; b = pack(R, us); D = sorted(R); n = [sum(v[6] == k for v in R.values()) for k in range(3)]
            stat["rows"] += len(R); stat["c0"] += n[0]; stat["c1"] += n[1]; stat["c2"] += n[2]; stat["bytes"] += len(b); stat["sym"] += 1; stat["voted"] += len(x["voted"])
            for d, v in R.items(): y = years.setdefault(d[:4], [0, 0, 0]); y[v[6]] += 1
            info = dict(**x["kr"], v=VERSION[m], jumps=leaps(R) if us else [], splits=x["splits"], breaks=x["breaks"][:30], voted=len(x["voted"]), asof=datetime.now(KST).strftime("%Y-%m-%d"))
            allb.append((n[0], s, len(R), [(d, R[d][3]) for d in D if R[d][6] == 0][:3]))
            batch[s] = base64.b64encode(b).decode(); size += len(b) * 4 // 3
            meta.append(dict(symbol=s, first=D[0], last=D[-1], rows=len(R), bytes=len(b), confirmed=n[2], single=n[1], differ=n[0], info=info))
            if size > 2_500_000 or len(batch) >= 40: flush()
    flush()
    print("끝", m, {k: v for k, v in stat.items() if k != "fail"}, "실패", len(stat["fail"]), stat["fail"][:20], round(time.time() - t0), "초")
    print("연도별 확정% (확정, 한 곳, 다름)", {y: (round(100 * v[2] / sum(v), 1), round(100 * v[1] / sum(v), 1), round(100 * v[0] / sum(v), 2)) for y, v in sorted(years.items())})
    print("어긋난 날 많은 종목", sorted(allb, reverse=True)[:25])
    if not us: print("거래소 공식 종가로 채점 [다름, 한 곳, 확정] = (표본, 틀림)", score, "확정인데 틀린 예", wrong, "등락 표시", dict(LABEL))
    if len(stat["fail"]) > .02 * max(50, len(todo)): sys.exit("받지 못한 종목이 많습니다. 다시 돌리면 남은 것부터 받습니다")

if __name__ == "__main__": main(sys.argv[1])
