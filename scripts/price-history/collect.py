# -*- coding: utf-8 -*-
"""한국·미국 전 종목 시가·고가·저가·종가를 매일 이어받는다 (.github/workflows/price-history.yml)

한국: 톡톡 서버에 "빠진 날을 받아라"고 시킨다. 서버가 거래소 공식 자료를 받고 증권사 종가와 대조한다.
미국: 목록 = 나스닥 공식 상장 목록. 가격 = 야후. 네이버 해외주식과 대조하고(지난 날은 종목별 일별 시세로),
      마지막 날에 다르거나 빠진 종목은 CNBC 까지 보고 두 곳이 같은 값을 쓴다.
      빠진 날과 빠진 종목은 다음 실행이 야후의 최근 한 달치로 채운다. 없는 값을 지어내지 않는다.
check 열: 2 = 두 곳 이상 일치, 1 = 한 곳에서만 확인, 0 = 서로 다름(야후 값을 적음)
거래량 0 = 정규 거래(100주 단위)가 없던 날. 거래소 관례대로 직전 종가를 그대로 적는다(지어낸 값이 아니라 그날의 유효한 종가).
가격은 그날 실제 거래된 값(뒤에 생긴 분할은 되돌림). split 열은 그날 적용된 분할 비율(예: 4 = 1주가 4주).
"""
import gzip, json, math, os, re, sys, time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import requests
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import direct

URL = "https://tocktock.vercel.app/api/cron/price-history-ingest"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36", "Accept-Language": "en-US,en;q=0.9"}
NY = ZoneInfo("America/New_York")
HEAD = "symbol,open,high,low,close,volume,split,check"
problems = []
RANGE = ["1mo"]   # 오래 멈췄다가 다시 돌면 빈 기간만큼 늘린다
YADJ = {}     # 야후가 준 그대로의(분할을 과거까지 반영한) 종가
SPLITS = {}   # 종목별 최근 한 달 분할 {날짜: 비율}

def get(url, tries=5, timeout=30, **k):
    for i in range(tries):
        try:
            r = requests.get(url, headers=UA, timeout=timeout, **k)
            if r.status_code in (400, 404): return r
            if r.status_code == 200: return r
        except requests.RequestException: pass
        time.sleep(3 * (i + 1))
    return None

DRY = os.environ.get("DRY") == "1"   # 시험: 서버에 저장하지 않고 dry/ 에 파일로 남긴다

def server(body):
    why = ""
    if DRY:
        if body["op"] == "put": os.makedirs("dry", exist_ok=True); json.dump(body, open(f"dry/{body['date']}.json", "w", encoding="utf-8"), ensure_ascii=False)
        return dict(days=[dict(date=f[:10], info={}) for f in os.listdir("dry")] if os.path.isdir("dry") else [])
    for i in range(4):
        try:
            t = requests.get(os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=tocktock-price-history", headers={"Authorization": "bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]}, timeout=30).json()["value"]
            r = requests.post(URL, headers={"Authorization": "Bearer " + t}, json=body, timeout=310)
            if r.status_code == 200: return r.json()
            why = f"{r.status_code} {r.text[:300]}"
            if r.status_code == 409: break
        except (requests.RequestException, KeyError, ValueError) as e: why = type(e).__name__
        print("서버 재시도", i + 1, why, flush=True); time.sleep(10 * (i + 1))
    raise RuntimeError("서버 요청 실패: " + why)

def day_csv(m, d):
    """저장된 하루치. 없으면 None"""
    if DRY: return None
    b = direct.fetch(server, m, "day", d)
    return gzip.decompress(b).decode("utf-8") if b else None

# ── 한국 ──
def kr_calendar():
    """2020년부터 한국 장이 열린 날(야후의 코스피 지수와 삼성전자). 공식 자료가 비었을 때 휴장인지 고장인지 가린다"""
    out = set()
    for s in ("^KS11", "005930.KS"):
        r = get(f"https://query1.finance.yahoo.com/v8/finance/chart/{s}", params=dict(period1=1577836800, period2=int(time.time()), interval="1d"))
        x = r.json()["chart"]["result"][0]
        out |= {datetime.fromtimestamp(t, timezone(timedelta(hours=9))).strftime("%Y-%m-%d") for t, c in zip(x["timestamp"], x["indicators"]["quote"][0]["close"]) if c}
    if len(out) < 1600: raise RuntimeError(f"한국 거래일이 {len(out)}일뿐")
    return sorted(out)

def korea():
    try: cal = kr_calendar()
    except Exception as e: cal = []; problems.append(f"한국 거래일 확인 실패(수집은 계속): {e!r}"[:200])
    stuck = 0
    for _ in range(60):
        r = server(dict(op="kr", openDays=cal)); print("한국", json.dumps(r, ensure_ascii=False)[:1500], flush=True)
        if r["remaining"] == 0 and not r["errors"]: break
        # 몇 날이 실패해도 나머지는 계속 받는다. 세 번 이어서 나아지지 않으면 멈추고 알린다
        stuck = 0 if r["ok"] + r["holiday"] > 0 else stuck + 1
        if stuck >= 3: break
    if r["errors"] or r["remaining"]: problems.append(f"한국: 아직 못 받은 날 {r['remaining'] + len(r['errors'])}일, 오류 {r['errors'][:3]}")
    today = datetime.now(timezone(timedelta(hours=9))).date()
    # 공식 자료는 다음 영업일 13시 이후에 올라온다. 닷새가 지나도 없으면 연휴인지 고장인지 사람이 봐야 한다
    late = [d for d in r["waiting"] if (today - datetime.strptime(d, "%Y-%m-%d").date()).days >= 5 and (not cal or d in cal)]
    if late: problems.append(f"한국: 닷새 넘게 자료가 없는 평일 {late}")
    D = server(dict(op="days", market="KR"))["days"]
    wrong = sorted({d["date"] for d in D if d["status"] == "holiday"} & set(cal))
    if wrong: problems.append(f"한국: 휴장으로 적혔는데 장이 열린 날 {wrong[:10]}")
    T = [d for d in D if d["status"] == "ok"]; print("한국 저장", len(T), "휴장", len(D) - len(T), flush=True)
    jump = [b["date"] for a, b in zip(T, T[1:]) if b["rows"] < .98 * a["rows"]]
    if jump: problems.append(f"한국: 종목 수가 갑자기 준 날 {jump[:10]}")
    for i, d in list(enumerate(T))[-15:-1]:   # 마지막 날은 다음 장이 열려야 대조할 수 있다
        k = d["info"].get("kis")
        if not k and (today - datetime.strptime(d["date"], "%Y-%m-%d").date()).days >= 14: problems.append(f"한국 {d['date']}: 증권사 종가와 대조하지 못함")
        if k and len(k["diff"]) > 5: problems.append(f"한국 {d['date']}: 증권사 종가와 다른 종목 {len(k['diff'])}개 {k['diff'][:5]}")
        if d["info"].get("badShape"): problems.append(f"한국 {d['date']}: 고가·저가가 맞지 않는 종목 {d['info']['badShape'][:5]}")

# ── 미국 ──
NOT_STOCK = re.compile(r"warrant|\brights?\b|preferred (stock|share|securit|unit)|preference share|\bpfd\b|\d%|debenture|\bnotes?\b (due|20)|senior notes|subordinated|\bETNs?\b|mortgage bonds|\bSTRATS\b|preferred class|trust preferred|exchange.traded note", re.I)
UNIT = re.compile(r"\bunits?\b", re.I)
REAL_UNIT = re.compile(r"common units?|limited partner|depositary units?|partnership|L\.?P\.?,? +units?|beneficial|trust units?", re.I)

ADR = re.compile(r"^(?!.*(\d%|warrant|series \w+ (cumulative|non|perpetual|preferred|pfd))).*(american depositary|\bADR\b)", re.I)   # 우선주를 담은 브라질 회사 등의 ADR 은 그 회사의 대표 주식이다

KEEP = {"BNS", "HPF", "PTA"}   # 이름에 Pfd·Preferred 가 들어 있지만 그 회사(펀드)의 보통주

def us_universe():
    out, made = {}, []
    for f, sym, etf, test in (("nasdaqlisted", 0, 6, 3), ("otherlisted", 0, 4, 6)):
        r = get(f"https://www.nasdaqtrader.com/dynamic/SymDir/{f}.txt")
        if r is None or r.status_code != 200: raise RuntimeError("나스닥 상장 목록을 받지 못함")
        L = r.text.splitlines(); made.append(L[-1][:35])
        if not L[-1].startswith("File Creation Time"): raise RuntimeError("상장 목록이 중간에 끊김")
        for l in L[1:-1]:
            p = l.split("|"); s, n = p[sym].strip(), p[1].strip()
            if p[etf] == "Y" or p[test] == "Y" or not re.fullmatch(r"[A-Z]+(\.[A-Z])?", s): continue
            if s not in KEEP and (re.search(r"\.[UWR]$", s) or (NOT_STOCK.search(n) and not ADR.search(n)) or (UNIT.search(n) and not REAL_UNIT.search(n) and not ADR.search(n))): continue
            out[s.replace(".", "-")] = n
    if len(out) < 5000: raise RuntimeError(f"상장 목록이 {len(out)}개뿐")
    print("미국 상장 목록", len(out), made, flush=True)
    return out

def settled(day):
    now = datetime.now(NY)
    return day < now.strftime("%Y-%m-%d") or (now.hour, now.minute) >= (20, 30)   # 마감 직후에는 출처마다 값이 덜 굳어 있다(2026-12-28 에서 확인). 시간외 거래까지 끝난 뒤에 저장한다

def yahoo(s):
    """{날짜: (시, 고, 저, 종, 거래량, 그날 분할)} 최근 한 달. 없는 종목은 {}, 받기 실패는 None"""
    r = get(f"https://query1.finance.yahoo.com/v8/finance/chart/{s}", params=dict(range=RANGE[0], interval="1d", events="splits"))
    if r is None: return None
    if r.status_code != 200: return {}
    try:
        x = r.json()["chart"]["result"][0]; q = x["indicators"]["quote"][0]
        day = lambda t: datetime.fromtimestamp(t, NY).strftime("%Y-%m-%d")
        sp = {day(v["date"]): v["numerator"] / v["denominator"] for v in ((x.get("events") or {}).get("splits") or {}).values() if v.get("denominator")}
        SPLITS[s] = sp; YADJ[s] = {day(t): c for t, c in zip(x.get("timestamp") or [], q["close"]) if c}; out = {}
        for i, t in enumerate(x.get("timestamp") or []):
            d = day(t); v = [q[k][i] for k in ("open", "high", "low", "close")]
            if any(a is None or a <= 0 for a in v) or q["volume"][i] is None or not settled(d): continue
            f = 1.0
            for e, k in sp.items():
                if e > d: f *= k
            out[d] = tuple(round(a * f, 4) for a in v) + (round(q["volume"][i] / f), sp.get(d, 1))
        return out
    except (KeyError, IndexError, TypeError, ValueError): return {}

num = lambda t: float(str(t).replace(",", ""))
def naver():
    """{종목: dict(date, row=(시,고,저,종,거래량), prev=전날 종가, dec=소수 자릿수)}"""
    out = {}
    def page(a):
        r = get(f"https://api.stock.naver.com/stock/exchange/{a[0]}/marketValue", params=dict(page=a[1], pageSize=100))
        return r.json() if r is not None and r.status_code == 200 else None
    for ex in ("NASDAQ", "NYSE", "AMEX"):
        first = page((ex, 1))
        if not first: print("네이버 실패", ex); continue
        with ThreadPoolExecutor(4) as z: ps = [first] + list(z.map(page, [(ex, i) for i in range(2, -(-first["totalCount"] // 100) + 1)]))
        for s in (s for p in ps if p for s in p["stocks"]):
            try:
                c = str(s["closePrice"]).replace(",", ""); t = s["localTradedAt"]
                row = tuple(num(s[k]) for k in ("openPrice", "highPrice", "lowPrice", "closePrice")) + (int(num(s["accumulatedTradingVolume"] or 0)),)
                out[re.sub(r"[./ ]", "-", s["symbolCode"])] = dict(code=s["reutersCode"], date=t[:10], live=s.get("marketStatus") != "CLOSE", row=row, prev=num(c) - num(s["compareToPreviousClosePrice"]), dec=len(c.partition(".")[2]))
            except (KeyError, TypeError, ValueError): pass
    print("네이버", len(out), Counter(v["date"] for v in out.values()).most_common(3), flush=True)
    return out

def jump(px, e):
    """e 날 시작할 때 가격이 몇 배로 뛰었나 (로그). 앞뒤 값이 없으면 None"""
    a = [d for d in px if d < e]; b = [d for d in px if d >= e]
    return math.log(px[min(b)] / px[max(a)]) if a and b else None

def naver_days(s, code, start):
    """종목별 일별 시세 {날짜: (시,고,저,종,거래량)}. 소수 넷째 자리까지 온다.
    종목에 따라 분할을 과거까지 반영한 값과 아닌 값이 섞여 온다. 분할일에 가격이 이어지면 반영된 것이므로 되돌려 그날 거래 가격으로 맞춘다"""
    r = get(f"https://api.stock.naver.com/chart/foreign/item/{code}/day", tries=3, params=dict(startDateTime=start.replace("-", "") + "0000", endDateTime=datetime.now(NY).strftime("%Y%m%d") + "0000"))
    out = {}
    try: J = r.json() if r is not None and r.status_code == 200 else []
    except ValueError: J = []
    for x in J:
        try:
            d = x["localDate"]; v = tuple(round(x[k], 4) for k in ("openPrice", "highPrice", "lowPrice", "closePrice"))
            if min(v) > 0: out[f"{d[:4]}-{d[4:6]}-{d[6:]}"] = v + (int(x["accumulatedTradingVolume"]),)
        except (KeyError, TypeError): pass
    for e, k in SPLITS.get(s, {}).items():
        j = jump({d: v[3] for d, v in out.items()}, e)
        if j is not None and abs(j) < abs(j + math.log(k)):   # 이어짐 = 이미 반영됨
            out = {d: (tuple(round(p * k, 4) for p in v[:4]) + (round(v[4] / k),) if d < e else v) for d, v in out.items()}
    return out

def yahoo_broken(s, h, d):
    """d 뒤의 분할에서 야후 값만 끊겨 있는가 (야후가 분할을 잘못 반영한 경우)"""
    for e, k in SPLITS.get(s, {}).items():
        if e <= d: continue
        a, b = jump(YADJ.get(s, {}), e), jump({x: v[3] for x, v in h.items()}, e)
        if a is not None and b is not None and abs(a) > .9 and abs(b + math.log(k)) < .5: return True
    return False

def cnbc(syms):
    out = {}
    def part(p):
        r = get("https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol", params=dict(symbols="|".join(s.replace("-", ".") for s in p), requestMethod="itv", noform=1, partnerId=2, fund=1, exthrs=1, output="json"))
        try: q = r.json()["FormattedQuoteResult"]["FormattedQuote"]
        except Exception: return []
        return q if isinstance(q, list) else [q]
    with ThreadPoolExecutor(3) as z:
        for x in (x for p in z.map(part, [syms[i:i+40] for i in range(0, len(syms), 40)]) for x in p):
            try:
                c = str(x["last"]).replace(",", "")
                out[x["symbol"].replace(".", "-")] = dict(date=str(x["last_time"])[:10], close=float(c), dec=len(c.partition(".")[2]))
            except (KeyError, TypeError, ValueError): pass
    return out

def same(a, b, dec):
    """b 가 보여 준 소수 자릿수까지 같은가"""
    return abs(a - b) <= .51 * 10 ** -(max(dec, 2) if a >= 1 else dec) + 2e-6 * a

def okshape(r): return r[2] <= min(r[0], r[3]) + 1e-3 and r[1] >= max(r[0], r[3]) - 1e-3

def load(d):
    got = day_csv("US", d)
    if not got: raise RuntimeError(f"{d} 장부에는 있는데 파일이 없음")
    return {p[0]: tuple(float(x) for x in p[1:5]) + (int(float(p[5])), float(p[6]), int(p[7])) for p in (l.split(",") for l in got.strip().split("\n")[1:])}

def usa():
    U = us_universe(); have = {d["date"]: d for d in server(dict(op="days", market="US"))["days"]}
    # 최근 닷새 안에 있던 종목은 상장 목록에서 빠졌어도 마지막 날까지 챙긴다
    if have:
        idle_days = (datetime.now(NY).date() - datetime.strptime(max(have), "%Y-%m-%d").date()).days
        RANGE[0] = "1mo" if idle_days < 25 else "3mo" if idle_days < 80 else "2y"
    before = set().union(*(load(d) for d in sorted(have)[-5:])) if have and not DRY else set()
    if have:
        gone = [s for s in have[max(have)]["info"].get("idle", []) if s not in U]
        if len(gone) > 10: problems.append(f"미국: 상장 목록에서 빠지면서 마지막 날을 못 받은 종목 {len(gone)}개 {gone[:10]}")
    ALL = sorted(set(U) | before); print("상장 목록에서 빠진 종목", sorted(before - set(U))[:30])
    with ThreadPoolExecutor(8) as z: Y = dict(zip(ALL, z.map(yahoo, ALL)))
    failed = [s for s, v in Y.items() if v is None]
    spy = yahoo("SPY") or {}
    if len(spy) < 15: raise RuntimeError("미국 거래일을 알 수 없음")
    days = sorted(spy)
    print("야후", sum(bool(v) for v in Y.values()), "받기 실패", len(failed), "거래일", days[0], "~", days[-1], flush=True)
    N = naver()
    with ThreadPoolExecutor(4) as z: P = dict(zip(sorted(have), z.map(lambda d: load(d) if d in days and not DRY else {}, sorted(have))))
    # 아직 한 곳에서만 확인됐거나 빠진 칸이 있는 종목은 네이버의 종목별 일별 시세를 받아 대조한다
    past = days[:-1]
    # 1달러 미만은 야후가 소수 둘째 자리로 잘라 주므로 늘 네이버의 자세한 값을 받는다
    penny = {s for s in ALL if Y[s] and min(v[3] for v in Y[s].values()) < 1}
    need = [s for s in ALL if s in N and (s in penny or any((not P.get(d) and d not in have) or s not in P.get(d, {}) or (s in P.get(d, {}) and P[d][s][6] < 2) for d in past))]
    with ThreadPoolExecutor(6) as z: H = dict(zip(need, z.map(lambda s: naver_days(s, N[s]["code"], days[0]), need)))
    print("종목별 대조", len(need), "받음", sum(bool(v) for v in H.values()), flush=True)
    for i, d in enumerate(days):
        try: us_day(i, d, days, U, ALL, Y, N, H, have.get(d), P.get(d), P.get(days[i - 1]) if i else None)
        except Exception as e: problems.append(f"미국 {d} 저장 실패: {e!r}"[:300])   # 하루가 막혀도 다른 날은 저장한다

def us_day(i, d, days, U, ALL, Y, N, H, old, prev, before):
    # 대조할 값: 네이버의 그날 종가, 이미 다음 거래일로 넘어갔으면 네이버의 "전날 종가"
    nx = days[i + 1] if i + 1 < len(days) else None; last = nx is None
    ref = {}
    for s, n in N.items():
        if n["date"] == d and not n["live"]: ref[s] = (n["row"][3], n["dec"], n["row"])
        elif i >= len(days) - 2 and (n["date"] == nx or (last and n["date"] > d)): ref[s] = (n["prev"], n["dec"], None)   # 반올림한 등락폭으로 되짚은 값이라 1칸까지 다를 수 있다
    fine = set()   # 소수 넷째 자리까지 있는 값으로 대조하는 종목
    for s, h in H.items():
        if d in h and (h[d][4] > 0 or s not in ref): ref[s] = (h[d][3], 2, h[d]); fine.add(s)
    rows, idle, unresolved, nodata, fix, Yd = {}, [], [], [], [], {}
    for s in ALL:
        y = (Y[s] or {}).get(d); r = ref.get(s); full = r and r[2] and okshape(r[2]) and r[2][4] > 0
        # 자투리(100주 미만) 거래만 있으면 공식 종가가 새로 생기지 않는다. 네이버·CNBC 는 자투리 가격을 보여 줘서 서로 다르다
        if y and y[4] == 0 and not (full and r[2][4] >= 1000): rows[s] = y + (1,); continue
        if y and not okshape(y): y = None   # 고가·저가가 맞지 않는 값은 쓰지 않는다
        if y and y[4] == 0: y = y[:4] + (r[2][4], y[5])
        Yd[s] = y
        if y and r and r[2] and (same(y[3], r[0], r[1]) or (s in fine and y[3] < 1 and abs(y[3] - r[0]) <= .00501)):
            # 같은 값인데 네이버가 더 자세하면 그쪽을 적는다 (예: 야후 0.11, 네이버 0.1131)
            rows[s] = (r[2] + (y[5], 2)) if s in fine and y[3] < 1 and full else y + (2,)
        elif y and r and not r[2]:   # 배당락이면 다르게 나오므로 틀렸다는 증거는 아니다
            rows[s] = y + (2 if abs(y[3] - r[0]) <= 1.51 * 10 ** -r[1] + 2e-6 * y[3] else 1,)
        elif y and not r: rows[s] = y + (1,)
        elif y or full: fix.append(s)
        elif s in N and N[s]["date"] < d: idle.append(s)       # 마지막 거래가 그 전날들 (거래정지)
        elif Y[s] and min(Y[s]) > d: idle.append(s)            # 아직 상장 전
        elif s in U and Y[s] == {} and s not in N: nodata.append(s)   # 상장 목록에는 있지만 아직 거래가 없어 어느 곳에도 가격이 없음
        elif s in U: unresolved.append(s)
        else: idle.append(s)                                   # 상장 목록에서 빠짐
    # 다르거나 야후에 없는 종목은 세 번째 출처로 가린다
    C = cnbc(fix + unresolved) if last else {}
    voted = []
    for s in fix:
        y = Yd[s]; r = ref[s]; c = C.get(s); c = c if c and c["date"] == d else None; full = okshape(r[2]) and r[2][4] > 0
        if y and c and same(y[3], c["close"], c["dec"]): rows[s] = y + (2,)
        elif full and c and same(r[0], c["close"], c["dec"]): rows[s] = r[2] + (SPLITS.get(s, {}).get(d, 1), 2 if s in SPLITS else 1); voted.append(s)   # 야후를 못 받아 분할을 모르면 확정하지 않는다
        elif y and full and s in fine and yahoo_broken(s, H[s], d): rows[s] = r[2] + (y[5], 1)
        elif y: rows[s] = y + (0,)
        else: rows[s] = r[2] + (SPLITS.get(s, {}).get(d, 1), 1)
    for s in list(unresolved):
        c = C.get(s)
        if c and c["date"] < d: unresolved.remove(s); idle.append(s)
    # 분할 당일에는 출처들이 전날 종가를 미리 고쳐 보여 줄 수 있다. 하루에 크게 뛴 값은 바로 확정하지 않고 다음 실행이 다시 대조한다
    for s, x in list(rows.items()) if last else []:
        b = (before or {}).get(s)
        if b and b[4] and x[4] and x[6] == 2 and x[5] == 1 and abs(math.log(x[3] / b[3])) > .4:
            y = Yd.get(s)
            rows[s] = (y if y and abs(math.log(y[3] / b[3])) < .4 else x)[:6] + (1,)
    early = old and (len(old["info"].get("voted") or []) > 1000 or old.get("updated_at") and datetime.fromisoformat(old["updated_at"].replace("Z", "+00:00")) < datetime.strptime(d + " 20:30", "%Y-%m-%d %H:%M").replace(tzinfo=NY))
    if early:
        for s in [s for s in rows if s in prev and abs(math.log(rows[s][3] / prev[s][3])) > .25]:
            # 다음 날 분할을 야후가 미리 과거까지 반영한 종목: 전날의 배율로 되돌려 그날 실제 가격으로 적는다
            b = (before or {}).get(s); y = (Y[s] or {}).get(days[i - 1]); k = b and y and y[3] / b[3]
            k = k and (round(k) if k >= 1.5 else 1 / round(1 / k) if k < .67 else None)
            if k and abs(math.log(rows[s][3] / k / prev[s][3])) < .15: rows[s] = tuple(v / k for v in rows[s][:4]) + (rows[s][4] * k,) + prev[s][5:6] + rows[s][6:]
            else: rows[s] = prev[s][:6] + (min(prev[s][6], 1),)
        diff = [f"{s} {prev[s][3]}→{rows[s][3]}" for s in rows if s in prev and abs(rows[s][3] / prev[s][3] - 1) > 1e-6]
        print(d, "값이 굳기 전에 저장한 날이라 통째로 다시 저장. 종가가 바뀐 종목", len(diff), diff[:30])
        rows = {**{s: x[:6] + (min(x[6], 1),) for s, x in prev.items()}, **rows}; old = None
    info = (old or {}).get("info", {})
    if old:
        add = [s for s in rows if s not in prev]
        up = [s for s in rows if s in prev and prev[s][6] < 2 and (rows[s][6] == 2 or rows[s][6] < prev[s][6])]
        up += [s for s in rows if s in prev and s in fine and prev[s][6] == rows[s][6] == 2 and rows[s][3] < 1 and rows[s][:4] != prev[s][:4] and abs(rows[s][3] - prev[s][3]) <= .00501]   # 더 자세한 값으로
        fixed = [s for s in rows if s in prev and s in fine and s not in up and prev[s][6] == rows[s][6] == 1 and prev[s][4] and rows[s][4] and abs(rows[s][3] / prev[s][3] - 1) > .005]
        if fixed: print(d, "확정 전 값을 고침", [f"{s} {prev[s][3]}→{rows[s][3]}" for s in fixed][:40])
        up += fixed
        moved = [f"{s} {prev[s][3]}→{rows[s][3]}" for s in rows if s in prev and s not in up and prev[s][4] and rows[s][4] and abs(rows[s][3] / prev[s][3] - 1) > .005]
        if moved: print(d, "저장한 뒤 야후 종가가 바뀐 종목(저장값 유지)", len(moved), moved[:10])
        if len(moved) > 20: problems.append(f"미국 {d}: 저장한 뒤 야후 종가가 바뀐 종목 {len(moved)}개 {moved[:5]}")
        late = [s for s in rows if s in prev and s not in up and prev[s][5] == 1 and rows[s][5] != 1]   # 분할 표시가 뒤늦게 온 종목: 가격은 두고 표시만 더한다
        for s in late: rows[s] = prev[s][:5] + (rows[s][5], prev[s][6])
        up += late
        if not add and not up and sorted(info.get("unresolved") or []) == sorted(unresolved): return
        print(d, "채움", len(add), add[:20], "확정", len(up))
        rows = {**prev, **{s: rows[s] for s in add + up}}
        unresolved = [s for s in unresolved if s not in rows]
    lv = Counter(r[6] for r in rows.values()); untraded = sum(1 for r in rows.values() if r[4] == 0); differ = [s for s, r in rows.items() if r[6] == 0]
    info = dict(universe=len(U), verified=lv[2], single=lv[1], differ=differ, voted=(info.get("voted") or []) + voted, untraded=untraded, unresolved=unresolved, nodata=[s for s in nodata if s not in rows], idle=[s for s in idle if s not in rows][:500], source="야후, 네이버 해외주식, CNBC")
    csv = HEAD + "\n" + "".join(",".join([s] + [f"{x:.12g}" for x in rows[s]]) + "\n" for s in sorted(rows))
    server(dict(op="put", date=d, csv=csv, info=info))
    print("미국 저장", d, len(rows), {k: (v if not isinstance(v, list) else (len(v), v[:15])) for k, v in info.items()}, flush=True)

def us_gaps():
    # 이번에 새로 저장한 날만이 아니라 최근 한 달을 장부에서 매번 다시 본다. 문제가 남아 있으면 계속 알린다
    for x in server(dict(op="days", market="US"))["days"][-20:]:
        n = x["info"]; d = x["date"]
        if len(n.get("nodata") or []) > 50: problems.append(f"미국 {d}: 어느 곳에도 가격이 없는 종목 {len(n['nodata'])}개 {n['nodata'][:10]}")
        if len(n["unresolved"]) > 5: problems.append(f"미국 {d}: 이유를 모르고 빠진 종목 {len(n['unresolved'])}개 {n['unresolved'][:10]}")
        if len(n["differ"]) > 20: problems.append(f"미국 {d}: 출처끼리 종가가 다른 종목 {len(n['differ'])}개 {n['differ'][:10]}")
        if n["verified"] < .95 * (x["rows"] - n["untraded"]): problems.append(f"미국 {d}: 두 곳에서 확인된 종목이 {n['verified']}/{x['rows'] - n['untraded']}개뿐")
    # 장부의 첫 날부터 지금까지 빠진 거래일이 없는지 (한 달보다 오래 멈췄던 경우까지)
    L = {x["date"] for x in server(dict(op="days", market="US"))["days"]}
    r = get("https://query1.finance.yahoo.com/v8/finance/chart/SPY", params=dict(period1=int(datetime.strptime(min(L), "%Y-%m-%d").replace(tzinfo=NY).timestamp()), period2=int(time.time()), interval="1d"))
    cal = {datetime.fromtimestamp(t, NY).strftime("%Y-%m-%d") for t in r.json()["chart"]["result"][0]["timestamp"]}
    gap = sorted(d for d in cal - L if settled(d)); print("미국 거래일", len(cal), "저장", len(L), "빠진 날", gap)
    if gap: problems.append(f"미국: 빠진 거래일 {gap[:10]}")

def audit():
    """저장분 전체 다시 검사: 파일이 장부와 같은지, 종목마다 중간에 빠진 날이 있는지, 한국은 기준가가 전날 종가와 이어지는지"""
    import hashlib
    for m, ci in (("KR", 6), ("US", 4)):
        D = [d for d in server(dict(op="days", market=m))["days"] if d["status"] == "ok"]
        last, bad, gaps, jumps, broken = {}, [], [], 0, []
        direct.prime(server, m, "day", [d["date"] for d in D])
        def one(d):
            t = day_csv(m, d["date"])
            if not t: return d, None
            return d, [l.split(",") for l in t.strip().split("\n")[1:]]
        with ThreadPoolExecutor(6) as z:
            for i, (d, rows) in enumerate(z.map(one, D)):
                h = rows and hashlib.sha256("\n".join(sorted(f"{r[0]}:{r[ci]}" for r in rows)).encode()).hexdigest()
                if not rows or len(rows) != d["rows"] or h != d["close_hash"]: bad.append(d["date"]); continue
                for r in rows:
                    k = r[0]; c = float(r[ci])
                    if k in last:
                        if last[k][0] != i - 1: gaps.append((k, D[last[k][0]]["date"], d["date"]))
                        elif m == "KR" and float(r[9]) != last[k][1]: jumps += 1
                    last[k] = (i, c)
                    o, hi, lo = (float(r[j]) for j in ((3, 4, 5) if m == "KR" else (1, 2, 3)))
                    if o > 0 and (lo > min(o, c) + 1e-3 or hi < max(o, c) - 1e-3): broken.append((k, d["date"]))
        print("검사", m, "날", len(D), "파일 이상", bad[:10], "중간에 빠진 칸", len(gaps), gaps[:60], "고저 이상", len(broken), broken[:10], "기준가 변경", jumps, flush=True)
        if bad: problems.append(f"검사 {m}: 파일이 장부와 다른 날 {bad[:10]}")
        if broken: problems.append(f"검사 {m}: 고가·저가가 맞지 않는 칸 {len(broken)}개 {broken[:5]}")
        fresh = [g for g in gaps if g[2] >= D[max(0, len(D) - 10)]["date"]]
        if len(fresh) > 5: problems.append(f"검사 {m}: 최근 중간에 빠진 종목 {len(fresh)}개 {fresh[:5]}")

def main():
    if os.environ.get("AUDIT") == "1": JOBS = (("전체 검사", audit),)
    else: JOBS = None
    for name, job in JOBS or ((("미국", usa), ("미국 거래일 검사", us_gaps)) if DRY else (("한국", korea), ("미국", usa), ("미국 거래일 검사", us_gaps))):
        try: job()
        except Exception as e: problems.append(f"{name} 실패: {e!r}"[:400])
    print("문제", problems)
    with open("problems.txt", "w", encoding="utf-8") as f: f.write("\n".join(f"- {p}" for p in problems))
    sys.exit(1 if problems else 0)

if __name__ == "__main__": main()
