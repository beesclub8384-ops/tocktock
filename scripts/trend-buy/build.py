# -*- coding: utf-8 -*-
"""
추세선 매수가 매일 갱신: 수집 → 계산 → 검사 → 톡톡 저장 창구(/api/cron/trend-buy-ingest)로 보내 Redis 에 저장
사용: python build.py [--out 결과.json] [--dump 가격.pkl] [--no-save]   (--dump 는 과거 시험 backtest.py 가 쓸 가격 묶음)
비밀번호나 키가 필요 없다. GitHub Actions 의 신분 확인서로 인증한다 (lib/github-oidc.ts).

조용한 실패 막기
 - 한국·미국 어느 한쪽이라도 가격을 받은 종목이 95% 미만이면 저장하지 않고 실패로 끝낸다(워크플로가 빨간색이 되고 이슈가 열린다).
   화면에는 앞선 날짜 값이 남고, 계산이 3일 넘게 멈추면 화면이 알린다.
 - 상장 목록에 있는데 이번에 가격을 못 받은 종목은 앞선 값을 날짜와 함께 남긴다(keep). 저장 창구가 옮겨 담는다.
 - 상세는 실행마다 새 묶음(run)에 담고, 목록을 저장할 때 한 번에 바꾼다. 목록과 상세가 다른 날 값이 되지 않는다.
 - 한국 종목은 네이버 일별 종가와 대조한다.
   ⚠ 네이버 일별 종가는 2026-09-14(한국거래소 저녁 거래 시작)부터 정규장 15:30 종가가 아니라 저녁 거래까지 반영한 값으로 보인다
     (2026-12-24 한화생명: 정규장 4,055원 = 야후, 네이버 4,100원. 전 종목의 약 76%가 다름). 그래서
     · 2026-08-31~09-11 은 0.1% 안에서 같은지 정확히 대조하고 (meta.exact)
       이틀 이상 1% 넘게 다르면 어느 쪽 옛 가격이 맞는지 모르므로 "가격 확인 중"으로 보류한다.
     · 마지막 날은 15% 넘게 다를 때만 보류한다. 이때는 종가도 믿을 수 없어 화면에 내지 않는다.
   대조한 종목이 한국 종목의 80% 미만이면 저장하지 않는다(틀린 가격이 걸러지지 않은 채 나가지 않게).
 - 네이버의 마지막 거래일보다 야후가 늦으면 meta.lagged 에 남긴다.
"""
import argparse, base64, gzip, json, os, pickle, re, sys, time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, ProcessPoolExecutor
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import numpy as np
import requests
import core, stored
sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "price-history"))
import direct
from universe import UA, universe

KST = timezone(timedelta(hours=9)); NY = ZoneInfo("America/New_York"); EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
# 그날 종가로 볼 수 있는 가장 이른 현지 시각. 한국은 마감 동시호가와 시간외 종가가 끝난 뒤
SETTLED = {"KR": (17, 30), "US": (16, 30)}
INGEST_URL = "https://tocktock.vercel.app/api/cron/trend-buy-ingest"

def yahoo(sym, short=False):
    """{날짜: (시, 고, 저, 종, 거래량)} 분할 반영 일봉. short = 최근 석 달만(보관함 일봉 뒤에 이을 때). 빈 시·고·저는 None"""
    kr = sym.endswith((".KS", ".KQ")); ys = sym if kr else sym.replace(".", "-")
    for k in range(5):
        try:
            r = requests.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{ys}", params=dict(range="3mo", interval="1d") if short else dict(period1=0, period2=int(time.time()), interval="1d"), headers=UA, timeout=30)
            if r.status_code == 404: return None
            if r.status_code != 200: time.sleep(4 * (k + 1)); continue
            x = r.json()["chart"]["result"][0]; q = x["indicators"]["quote"][0]; m = x["meta"]; rows = {}; tz = KST if kr else NY
            for t, *v in zip(x.get("timestamp") or [], *(q.get(n) or [] for n in ("open", "high", "low", "close", "volume"))):
                if v[3] is not None and v[3] > 0: rows[(EPOCH + timedelta(seconds=t)).astimezone(tz).strftime("%Y-%m-%d")] = (*v[:4], v[4] or 0)
            # 오늘 값은 정해진 시각이 지나야 종가로 본다. 야후가 주는 장 시간(한국 끝 = 15:00)은 실제 마감과 달라 이것만 믿지 않는다
            now = datetime.now(tz)
            if (now.hour, now.minute) < SETTLED["KR" if kr else "US"]: rows.pop(now.strftime("%Y-%m-%d"), None)
            end = ((m.get("currentTradingPeriod") or {}).get("regular") or {}).get("end")
            if end and time.time() < end + 1800: rows.pop(datetime.fromtimestamp(end, tz).strftime("%Y-%m-%d"), None)
            if not kr and len(rows) < 5: return None   # 인수·상장폐지된 미국 종목은 마지막 값 하나만 온다
            return {d: rows[d] for d in sorted(rows)}
        except Exception: time.sleep(2 * (k + 1))
    return None

def naver_close(sym, start="20260831"):
    """start 부터 일별 종가 {날짜: 원}. 실패하면 None"""
    now = datetime.now(KST)
    try:
        r = requests.get("https://api.finance.naver.com/siseJson.naver", params=dict(symbol=sym[:6], requestType=1, startTime=start, endTime=now.strftime("%Y%m%d"), timeframe="day"), headers=UA, timeout=20)
        r.raise_for_status(); out = {}
        for m in re.finditer(r'\[\s*"(\d{8})"\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)', r.text): out[f"{m[1][:4]}-{m[1][4:6]}-{m[1][6:]}"] = float(m[2])
        return out or None
    except Exception: return None

STORED = True    # 보관함 일봉으로 계산한다 (2026-12-30 전환. 야후로 되돌리려면 False)
ALERT_DAYS = 6   # 알림이 되짚어 보는 거래일 수. 며칠 빠지고 돌아도 그사이 닿은 날을 찾는다
JUMP = {"KR": .31, "US": .3}   # 확정 전 하루 변동이 이보다 크면 아직 모르는 분할·권리락으로 보고 확정될 때까지 보류한다 (한국의 하루 한도는 30%)

def calc(a):
    u, px, today, calm, ref, sv, cal, since = a; s, m = u["symbol"], u["market"]
    try:
        if sv:
            J = stored.join(*sv[:4], JUMP["US" if m == "US" else "KR"], sv[4])
            if J["why"]: return dict(symbol=s, market=m, src="stored", dataStart=sv[0]["first"], start=sv[0]["start"], trim=sv[0]["trim"], date=max(px) if px else sv[0]["r"][-1][0], price=None, days=sv[0]["n"], n=sv[0]["n"], turnover=0., cut=[], fix=[], hold="mismatch", why=J["why"])
            r = core.analyze_stored(s, m, sv[0], J, today, cal); r["event"] = J["event"]; rows = J["r"]
        else:
            D = list(px); r = core.analyze(s, m, D, [px[d][3] for d in D], [px[d][4] for d in D], today, calm, ref)
            rows = [[d, *(x if x and x > 0 else None for x in px[d][:4]), px[d][4], 1] for d in D[-40:] if px[d][4]]
        r["touch"] = core.touch_days(r, rows, [x for x in cal[-ALERT_DAYS:] if x >= since]); dv = r.pop("_dv", None)
        if dv and not r.get("hold"):   # 단기선. 알림(touch)을 다 구한 뒤에 따로 담는다. 여기서 틀려도 장기선과 알림은 나가야 한다
            try: r["recent"], r["chg1y"] = core.recent(*dv, today, r["date"], r["price"])
            except Exception as e: r["recentError"] = repr(e)[:200]
        if os.environ.get("COMPARE") and dv: r["wk"] = {stored.week(str(a)): float(b) for a, b in zip(*dv)}   # 견주기 시험에서만
        return r
    except Exception as e: return dict(symbol=s, error=repr(e)[:200])

def sig(x, n=7): return None if x is None else float(f"{x:.{n}g}")
def tidy(r): return {k: tidy(v) if k == "recent" and v else sig(v, 12 if k in ("sl", "L", "U", "D") else 10) if isinstance(v, float) else v for k, v in r.items() if k not in ("event", "recentError")}

def oidc_token():
    """GitHub 가 이 워크플로에 발급하는 신분 확인서. 비밀번호를 저장소에 넣지 않으려고 쓴다"""
    u, t = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL"), os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN")
    if not u or not t: sys.exit("GitHub 신분 확인서를 받을 수 없습니다 (워크플로 permissions 의 id-token: write 확인)")
    r = requests.get(u + "&audience=tocktock-trend-buy", headers={"Authorization": "bearer " + t}, timeout=30); r.raise_for_status()
    return r.json()["value"]

def send(body):
    """톡톡 저장 창구로 보낸다. 같은 내용을 여러 번 보내도 결과가 같다"""
    data = json.dumps(body, ensure_ascii=False).encode(); why = ""
    for k in range(5):
        try:
            r = requests.post(INGEST_URL, headers={"Authorization": "Bearer " + oidc_token(), "Content-Type": "application/json"}, data=data, timeout=90)
            if r.status_code == 200: return r.json()
            why = f"{r.status_code} {r.text[:300]}"
        except requests.RequestException as e: why = type(e).__name__
        print("저장 재시도", k + 1, why); time.sleep(15 * (k + 1))
    raise RuntimeError(f"저장 실패: {why}")

VERSION = 2   # lib/trend-buy.ts 의 TREND_BUY_VERSION 과 같아야 한다. 행 끝에 칸을 덧붙이기만 할 때는 올리지 않는다(올리면 새 계산이 올 때까지 화면이 빈다)

def load_base(m):
    """보관함의 추세선 묶음 {코드: entry} 과 그 뒤의 확정 일봉 {코드: [(날짜, 시, 고, 저, 종, 거래량, 앞 가격에 곱할 배율)]}. 아직 만든 적이 없으면 None"""
    ask = lambda b: send(dict(run="0-0", **b))   # 파일은 보관함에서 바로 받는다(서버를 지나면 Vercel 전송량으로 잡힌다)
    get = lambda name: (lambda f: json.loads(gzip.decompress(f)) if f else None)(direct.fetch(ask, m, "base", name))
    ix = get(f"index_{m}")
    if not ix: return None
    E = {}
    for p in ix["parts"]: E.update(get(p) or sys.exit(f"추세선 묶음 {p} 이 없습니다"))
    if len(E) != ix["count"]: sys.exit(f"추세선 묶음 {m}: {ix['count']}개여야 하는데 {len(E)}개")
    if m == "KR": E = {c: stored.clip(e, c) for c, e in E.items()}
    days = [d for d in send(dict(run="0-0", op="days", market=m))["days"] if d >= ix["asof"]]; O = {}; prev = {}
    for d in days:
        L = [l.split(",") for l in gzip.decompress(direct.fetch(ask, m, "day", d)).decode("utf-8").strip().split("\n")[1:]]; now = {}
        for x in L:
            if m == "KR": c, o, h, l, cl, v, b = x[0], *map(float, x[3:8]), float(x[9] or 0); f = b / prev[c] if b > 0 and prev.get(c) else 1.0 if c not in prev else None
            else: c, o, h, l, cl, v, sp = x[0], *map(float, x[1:7]); f = 1 / sp
            now[c] = cl
            if d > ix["asof"]: O.setdefault(c, []).append((d, o, h, l, cl, v, f))
        prev = {**prev, **now}
    print("보관함", m, "종목", len(E), "기준일", ix["asof"], "그 뒤 확정된 날", [d for d in days if d > ix["asof"]], flush=True)
    return dict(asof=ix["asof"], E=E, O=O, last=days[-1] if days else ix["asof"], days=[d for d in days if d > ix["asof"]])

LINE_KEYS = "onclose w0 weekEnd sl L U D top count nl nu nd base p1 p2 p3 p4 tl tu td lower upper low slope state recent chg1y".split()

def compare(got, new, old):
    """보관함 일봉으로 계산한 선과 예전 방식(야후)으로 계산한 선을 견준다 (저장하지 않는 시험)"""
    n = Counter(); far = []
    for (u, _), a, b in zip(got, new, old):
        if a.get("src") != "stored": n["보관함 없음"] += 1; continue
        if "error" in a or "error" in b: n["오류"] += 1; continue
        if a["hold"] or b["hold"]: n[f"보류 {b['hold'] or '선 있음'}→{a['hold'] or '선 있음'}"] += 1; continue
        q = [abs(a[k] / b[k] - 1) if a[k] and b[k] else 0 if a[k] is b[k] else 9 for k in ("lower", "upper", "low")]; m = max(q)
        n["선 1% 안에서 같음" if m < .01 else "5% 안" if m < .05 else "20% 안" if m < .2 else "크게 다름"] += 1; n["합계 " + ("같음" if a["count"] == b["count"] else "늘어남" if a["count"] > b["count"] else "줄어듦")] += 1; n["시작일 " + ("같음" if a["start"] == b["start"] else "앞당겨짐" if a["start"] < b["start"] else "늦춰짐")] += 1
        near = abs((np.datetime64(a["start"]) - np.datetime64(b["start"])).astype(int)) <= 7; q = [abs(a["wk"][k] / b["wk"][k] - 1) for k in a["wk"].keys() & b["wk"].keys()]; dif = sum(x > .005 for x in q)
        why = "시작일이 다름" if not near else "주봉 종가가 다른 주가 있음" if dif else "주봉은 같음"; size = "1% 안" if m < .01 else "20% 안" if m < .2 else "크게"; n[f"[{size}] {why}"] += 1
        if m >= .2 and near: far.append((u["symbol"], a["start"], a["count"], b["count"], round(m, 2), f"다른 주 {dif}/{len(q)}", f"최대 {max(q):.3f}", len(a["wk"]) - len(b["wk"])))
    print("앞뒤 비교", json.dumps(dict(n), ensure_ascii=False)); print("시작일이 같은데 크게 다른 종목", len(far), far[:70])
    for s in ("005930.KS", "000660.KS", "TSLA", "AAPL"):
        for t, L in (("새", new), ("옛", old)): print("비교", s, t, json.dumps(next(({k: r.get(k) for k in "start hold count nl nu nd lower upper low price date p1 p2 p3 p4 touch error".split()} for r in L if r["symbol"] == s), None), ensure_ascii=False))

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--out"); ap.add_argument("--dump"); ap.add_argument("--yahoo", action="store_true"); ap.add_argument("--compare", action="store_true"); ap.add_argument("--late", action="store_true"); ap.add_argument("--no-save", action="store_true"); A = ap.parse_args()
    if A.late:   # 예비 실행: 오늘 이미 갱신됐고 알림도 나갔으면 아무것도 하지 않는다
        c = send(dict(run="0-0", check=True)); print("예비 실행 확인", c)
        if c.get("fresh"): return
    if A.compare: os.environ["COMPARE"] = "1"
    t0 = time.time(); today = datetime.now(KST).strftime("%Y-%m-%d"); us_today = datetime.now(NY).strftime("%Y-%m-%d"); U, src = universe(); print("대상", len(U), src)
    # 보관함은 운영(master)에서 도는 이 작업만 읽을 수 있다. 다른 가지에서는 예전처럼 야후로만 계산해 본다
    B = {m: None if A.yahoo or A.dump or not (STORED or A.compare) or os.environ.get("GITHUB_REF") != "refs/heads/master" else load_base(m) for m in ("KR", "US")}
    code = lambda u: u["symbol"].replace(".", "-") if u["market"] == "US" else u["symbol"][:6]; side = lambda u: "US" if u["market"] == "US" else "KR"
    ent = lambda u: (B[side(u)] or {"E": {}})["E"].get(code(u))
    get = lambda u: yahoo(u["symbol"], bool(ent(u)) and not A.compare)
    with ThreadPoolExecutor(12) as z: P = list(z.map(get, U))
    again = [i for i, p in enumerate(P) if not p]   # 잠깐 막힌 종목을 한 번 더 받는다
    if again:
        time.sleep(20)
        with ThreadPoolExecutor(4) as z:
            for i, p in zip(again, z.map(lambda i: get(U[i]), again)): P[i] = p
    got = [(u, p) for u, p in zip(U, P) if p]; print("가격", len(got), round(time.time() - t0), "초", "보관함 일봉을 쓰는 종목", sum(bool(ent(u)) for u, _ in got))
    for nm, f in (("한국", lambda u: u["market"] != "US"), ("미국", lambda u: u["market"] == "US")):
        a, b = sum(f(u) for u, _ in got), sum(f(u) for u in U)
        if a < .95 * b: sys.exit(f"{nm} 가격을 받은 종목이 {a}/{b}개뿐이라 저장하지 않습니다")
    miss = sorted({u["symbol"] for u in U} - {u["symbol"] for u, _ in got}); print("가격 없음", len(miss), miss[:80])
    kr = [u for u, _ in got if u["market"] != "US"]
    with ThreadPoolExecutor(12) as z: nv = {u["symbol"]: c for u, c in zip(kr, z.map(lambda u: naver_close(u["symbol"]), kr)) if c}
    # 장이 열린 최근 날: 절반 넘는 종목에 값이 있는 날 + 확정 자료가 있는 날
    cal = {}
    for m in ("KR", "US"):
        n = Counter(d for u, p in got if side(u) == m for d in list(p)[-15:] if p[d][4]); seen = {d for d, c in n.items() if c > .5 * sum(side(u) == m for u, _ in got)}
        hole = min((d for d in seen if B[m] and B[m]["asof"] < d < B[m]["last"] and d not in B[m]["days"]), default=None)
        if hole: print("::warning::확정 자료에 빠진 날", m, hole); B[m]["days"] = [d for d in B[m]["days"] if d < hole]; B[m]["O"] = {c: [x for x in L if x[0] < hole] for c, L in B[m]["O"].items()}
        cal[m] = sorted(seen | set((B[m] or {"days": []})["days"]))
    # 알림이 아직 판단하지 않은 날부터만 그때의 선을 되짚는다(주가 바뀌면 선을 한 번 더 그어야 해서 오래 걸린다). 기억이 없으면 마지막 이틀
    # 종목마다 따로 본다. 며칠 보류됐던 종목은 더 앞에서부터 되짚어야 한다
    SINCE = {m: send(dict(run="0-0", op="since", market=m))["dates"] if B[m] else {} for m in cal}; print("알림이 판단할 날", {m: Counter(v.values()).most_common(4) for m, v in SINCE.items()})
    print("최근 거래일", {m: v[-7:] for m, v in cal.items()})
    # 야후로만 계산하는 종목: 가격이 끊겨 보이면 네이버 수정주가를 상장일부터 받아 이을 수 있는지 본다
    arr = lambda p: (np.array(list(p)), np.array([v[3] for v in p.values()], float), np.array([v[4] for v in p.values()], float))
    old = [(u, p) for u, p in got if u["market"] != "US" and (A.compare or not ent(u))]
    calm = core.calm_days((list(p), [v[4] for v in p.values()]) for u, p in old); none = frozenset()
    J = [u["symbol"] for u, p in old if core.events(u["symbol"], u["market"], *arr(p), calm)]
    with ThreadPoolExecutor(6) as z: ref = {s: c for s, c in zip(J, z.map(lambda s: naver_close(s, "19900101"), J)) if c}
    print("멈춘 날", len(calm), "끊겨 보이는 종목", len(J), "그중 네이버 자료 받음", len(ref))
    if A.dump: pickle.dump(dict(got=[(u, (list(p), [v[3] for v in p.values()], [v[4] for v in p.values()], [v[2] for v in p.values()])) for u, p in got], calm=calm, ref=ref, today=today), open(A.dump, "wb"))
    def job(u, p, st):
        e = ent(u) if st else None
        return (u, p, us_today if u["market"] == "US" else today, calm if u["market"] != "US" else none, ref.get(u["symbol"]), e and (e, B[side(u)]["O"].get(code(u), []), {d: v for d, v in p.items() if None not in v[:4]}, nv.get(u["symbol"]), B[side(u)]["asof"]), cal[side(u)], SINCE[side(u)].get(u["symbol"]) or (cal[side(u)][-2:] or [""])[0])
    # 끝난 주인지는 그 나라 날짜로 본다. 한국은 토요일이어도 미국은 금요일 장중일 수 있다
    with ProcessPoolExecutor() as z:
        R = list(z.map(calc, [job(u, p, True) for u, p in got], chunksize=8))
        if A.compare: compare(got, R, list(z.map(calc, [job(u, p, False) for u, p in got], chunksize=8)))
    print("계산", round(time.time() - t0), "초", "못 이은 종목", [(r["symbol"], r["why"]) for r in R if r.get("why")][:40], "그사이 분할·권리락", [(r["symbol"], r["event"]) for r in R if r.get("event")][:40])
    fixed = [(r["symbol"], r["fix"]) for r in R if r.get("fix")]; print("네이버로 이은 종목", len(fixed), fixed[:12])
    print("자료를 자른 종목", Counter(r.get("trim") for r in R), "튀는 값을 뺀 종목", sum(bool(r.get("cut")) for r in R))
    for r in R:
        if r["symbol"] in ("005930.KS", "000660.KS", "TSLA"): print("확인용", json.dumps(r, ensure_ascii=False))
    print("종가 세 점으로 안 되는 종목", sum(r.get("onclose") is False for r in R), "합계가 최댓값보다 적은 종목", sum(r.get("count", 0) < r.get("top", 0) for r in R))
    touch = {}; rows, detail, err, checked, bad, lagged, exact, off, far = [], {}, [], 0, [], 0, 0, [], []
    for (u, p), r in zip(got, R):
        if "error" in r: err.append((u["symbol"], r["error"])); continue
        N = nv.get(u["symbol"]) or {}; c = N.get(r["date"])
        if N and max(N) > r["date"]: lagged += 1
        q = [abs(p[dd][3] / N[dd] - 1) for dd in p if dd in N and dd <= "2026-09-11"] if N and r.get("src") != "stored" else []
        if q:
            exact += 1
            if max(q) > .001: off.append((u["symbol"], round(max(q), 3)))
            if sum(x > .01 for x in q) >= 2: far.append(u["symbol"]); r["hold"] = "mismatch"
        if c:
            checked += 1
            if r["price"] and abs(r["price"] / c - 1) > .15: bad.append((u["symbol"], r["price"], c)); r["hold"] = "mismatch"; r["price"] = None
        h = r.get("hold"); base = [u["symbol"], u["name"], u["market"], sig(r["price"], 10), r["date"], u["cap"]]
        rows.append(base + ([h, None, None, None] if h else [None, sig(r["lower"]), sig(r["low"]), r["state"]]) + [u.get("en") or ""] + [None if h else sig(r["upper"]), sig(r["turnover"], 4)] + ([None] * 3 if h else [sig(r["slope"], 4), r["count"], r["nd"]]) + ([None] * 3 if h else [sig(r["recent"].get("slope"), 4), sig(r["chg1y"], 4), r["recent"].get("pos")] if r.get("recent") else []))   # 단기선 계산이 틀린 종목은 칸을 붙이지 않는다(화면에 "준비 중")
        touch[u["symbol"]] = r.pop("touch", None) or []; d = tidy(r)
        d["name"] = u["name"]
        if h: [d.pop(k, None) for k in LINE_KEYS]
        detail[u["symbol"]] = d
    if len(err) > .02 * len(got): sys.exit(f"계산 오류가 {len(err)}개라 저장하지 않습니다: {err[:3]}")
    if exact > 500 and len(far) > .05 * exact: sys.exit(f"정규장 종가가 네이버와 다른 종목이 {len(far)}/{exact}개라 저장하지 않습니다: {far[:5]}")
    if checked < .8 * len(kr): sys.exit(f"네이버 대조가 {checked}/{len(kr)}개뿐이라 저장하지 않습니다")
    if checked > 500 and len(bad) > .05 * checked: sys.exit(f"네이버와 다른 종목이 {len(bad)}/{checked}개라 저장하지 않습니다: {bad[:5]}")
    kd = Counter(r[4] for r in rows if r[2] != "US").most_common(1); ud = Counter(r[4] for r in rows if r[2] == "US").most_common(1)
    meta = dict(v=VERSION, updatedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"), krDate=kd[0][0] if kd else None, usDate=ud[0][0] if ud else None, universe=len(U), priced=len(got), listSource=src,
                checked=checked, krPriced=len(kr), mismatched=len({*far, *(b[0] for b in bad)}), exact=exact, exactOff=len(far), lagged=lagged, unpriced=len(miss), missing=[next(u["name"] for u in U if u["symbol"] == s) for s in miss[:40]], errors=len(err), holds=dict(Counter(r[6] for r in rows if r[6])), states=dict(Counter(r[9] for r in rows if r[9])))
    wrong = [(r["symbol"], r["recentError"]) for r in R if r.get("recentError")]
    if wrong: print("::warning::단기선을 계산하지 못한 종목", len(wrong), wrong[:5])
    Q = [r["recent"] for r in R if r.get("recent")]; print("단기선", len(Q), "없음", sum(bool(q["hold"]) for q in Q), "시작점과 반대 방향", sum(not q["hold"] and (q["sl"] < 0) != q["peak"] for q in Q), "장기 상승·단기 하락", sum(len(r) > 16 and r[13] is not None and r[16] is not None and r[13] > 0 > r[16] for r in rows))
    print(json.dumps(meta, ensure_ascii=False)); print("마지막 날 다름", len(bad), bad[:10]); print("정규장 날짜 대조", exact, "그중 다름", len(off), off[:40]); print("오류", err[:5])
    if A.out: json.dump(dict(list=dict(meta=meta, rows=rows), detail=detail), open(A.out, "w"), ensure_ascii=False)
    if not A.no_save:
        it = list(detail.items()); run = f"{os.environ.get('GITHUB_RUN_ID', '0')}-{os.environ.get('GITHUB_RUN_ATTEMPT', '1')}"
        for i in range(0, len(it), 80): send(dict(run=run, detail=dict(it[i:i+80])))
        # 목록은 상세가 다 들어간 뒤 마지막에 바꾼다. keep = 상장돼 있는데 이번에 값을 못 낸 종목
        s = send(dict(run=run, keep=sorted({*miss, *(e[0] for e in err)}), list=dict(meta=meta, rows=rows))); print("저장", s)
        if s.get("skipped"): print("::warning::저장하지 않고 앞선 값을 남겼습니다:", s["skipped"]); return   # 다음 예약 실행이 새 값으로 채운다
        a = send(dict(run=run, alert=True, days={k: v for k, v in touch.items() if v and detail[k].get("hold") is None})); print("알림", a)   # 저점선에 닿은 종목을 텔레그램으로 (lib/trend-alert.ts)
        if not a.get("connected"): print("::warning::텔레그램이 연결되지 않아 알림을 보내지 못했습니다")
    if lagged > .2 * max(1, len(kr)): print(f"::warning::야후가 네이버보다 늦은 종목이 {lagged}개입니다")
    print("끝", round(time.time() - t0), "초")

if __name__ == "__main__": main()
