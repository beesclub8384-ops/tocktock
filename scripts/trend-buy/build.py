# -*- coding: utf-8 -*-
"""
추세선 매수가 매일 갱신: 수집 → 계산 → 검사 → 톡톡 저장 창구(/api/cron/trend-buy-ingest)로 보내 Redis 에 저장
사용: python build.py [--out 결과.json] [--px 가격폴더] [--no-save]
비밀번호나 키가 필요 없다. GitHub Actions 의 신분 확인서로 인증한다 (lib/github-oidc.ts).

조용한 실패 막기
 - 한국·미국 어느 한쪽이라도 가격을 받은 종목이 85% 미만이면 저장하지 않고 실패로 끝낸다(워크플로가 빨간색이 된다).
   화면에는 앞선 날짜 값이 남고, 종가 날짜가 오래되면 화면이 알린다.
 - 한국 종목은 네이버 일별 종가와 대조한다.
   ⚠ 네이버 일별 종가는 2026-09-14(한국거래소 저녁 거래 시작)부터 정규장 15:30 종가가 아니라 저녁 거래까지 반영한 값으로 보인다
     (2026-12-24 한화생명: 정규장 4,055원 = 야후, 네이버 4,100원. 전 종목의 약 76%가 다름). 그래서
     · 2026-08-31~09-11 은 0.1% 안에서 같은지 정확히 대조하고 (meta.exact)
     · 마지막 날은 15% 넘게 다를 때만 "가격 확인 중"으로 보류한다.
   대조한 개수(meta.checked)가 한국 종목의 80% 미만이면 워크플로 경고를 남기고 화면에도 대조하지 못했다고 적는다.
 - 네이버의 마지막 거래일보다 야후가 늦으면 meta.lagged 에 남긴다.
"""
import argparse, csv, json, os, re, sys, time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, ProcessPoolExecutor
from datetime import datetime, timedelta, timezone
import numpy as np
import requests
import core

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36", "Accept-Language": "ko-KR,ko;q=0.9"}
KST = timezone(timedelta(hours=9))
US_ETF = {"SPY", "QQQ", "VOO", "SOXX", "ARKK"}
INGEST_URL = "https://tocktock.vercel.app/api/cron/trend-buy-ingest"

def is_common(n):
    """보통주만 (lib/stock-universe.ts 의 isRegularStock 과 같은 뜻. '메리츠금융지주'처럼 이름 중간의 '리츠'는 남긴다)"""
    if re.search(r"ETF|ETN|REIT", n, re.I) or re.search(r"리츠$", n) or "스팩" in n: return False
    if re.match(r"^(맥쿼리|KB발해)인프라", n): return False
    # lib/stock-universe.ts 의 ETF_BRAND_RE 와 같은 목록
    if re.match(r"^(KODEX|TIGER|KBSTAR|ACE|ARIRANG|HANARO|SOL|KOSEF|KINDEX|TIMEFOLIO|PLUS|FOCUS|WOORI|BNK|RISE|KIWOOM|KoAct|WON|HK|1Q|TIME|DAISHIN\d+|UNICORN|TRUSTON|VITA|에셋플러스|마이다스|더제이|파워|마이티|히어로)\s", n): return False
    return True   # 우선주는 이름('우')이 아니라 코드 끝자리(보통주 = 0)로 가린다. 성우·이오플로우 같은 보통주가 빠지지 않게

def naver_list():
    """현재 상장 목록과 시가총액(원). 실패하면 빈 목록"""
    out = []
    for mk, sfx in (("KOSPI", ".KS"), ("KOSDAQ", ".KQ")):
        page, total = 1, 1
        while page <= total:
            r = requests.get(f"https://m.stock.naver.com/api/stocks/marketValue/{mk}", params=dict(page=page, pageSize=100), headers=UA, timeout=15); r.raise_for_status(); j = r.json()
            total = -(-int(j.get("totalCount") or 0) // 100)
            for s in j.get("stocks") or []:
                c, n = s.get("itemCode"), s.get("stockName")
                # 끝자리 0 = 보통주. 우선주 이름 규칙에만 기대지 않는다
                if c and n and re.fullmatch(r"[0-9A-Z]{5}0", c) and str(s.get("stockEndType") or "stock").lower() not in ("etf", "etn", "elw", "reits") and is_common(n):
                    out.append(dict(symbol=c + sfx, name=n, market=mk, cap=float(str(s.get("marketValueRaw") or 0).replace(",", "") or 0)))
            page += 1
    return out

def universe():
    S = json.load(open(os.path.join(ROOT, "data", "stock-names.json"), encoding="utf-8"))
    ko = json.load(open(os.path.join(ROOT, "data", "us-stock-names-ko.json"), encoding="utf-8"))
    us = [dict(symbol=x["symbol"], name=ko.get(x["symbol"]) or x.get("nameEn") or x["symbol"], market="US", cap=None) for x in S if x["market"] not in ("KOSPI", "KOSDAQ") and x["symbol"] not in US_ETF]
    us = list({x["symbol"].replace(".", "-"): x for x in reversed(us)}.values())   # BRK.B 와 BRK-B 는 같은 종목
    try:
        kr = naver_list(); src = "naver"
        if len(kr) < 2000: raise RuntimeError(f"목록이 {len(kr)}개뿐")
    except Exception as e:
        print("네이버 상장 목록 실패 → 저장소 목록 사용:", repr(e)[:200]); src = "file"
        kr = [dict(symbol=x["symbol"], name=x["name"], market=x["market"], cap=None) for x in S if x["market"] in ("KOSPI", "KOSDAQ") and is_common(x["name"])]
    return kr + us, src

def yahoo(sym):
    ys = sym if sym.endswith((".KS", ".KQ")) else sym.replace(".", "-")
    for k in range(5):
        try:
            r = requests.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{ys}", params=dict(period1=0, period2=int(time.time()), interval="1d"), headers=UA, timeout=30)
            if r.status_code == 404: return None
            if r.status_code != 200: time.sleep(4 * (k + 1)); continue
            x = r.json()["chart"]["result"][0]; q = x["indicators"]["quote"][0]; m = x["meta"]
            off = timedelta(seconds=m.get("gmtoffset") or 0); rows = {}
            tz = timezone(off)
            # 옛 날짜의 서머타임 1시간 차이는 날짜를 바꾸지 않는다(장 시작 시각이 한낮에서 떨어져 있음)
            for t, c, v in zip(x.get("timestamp") or [], q.get("close") or [], q.get("volume") or []):
                if c is not None: rows[datetime.fromtimestamp(t, tz).strftime("%Y-%m-%d")] = (c, v or 0)
            # 장이 끝나기 전이면 오늘 값은 종가가 아니므로 뺀다 (한국은 마감 30분 뒤부터 종가로 본다)
            end = ((m.get("currentTradingPeriod") or {}).get("regular") or {}).get("end")
            if end and time.time() < end + 1800: rows.pop(datetime.fromtimestamp(end, tz).strftime("%Y-%m-%d"), None)
            d = sorted(rows); return d, [rows[k][0] for k in d], [rows[k][1] for k in d]
        except Exception: time.sleep(2 * (k + 1))
    return None

def naver_close(sym):
    """2026-08-31 부터 일별 종가 {날짜: 원}. 실패하면 None"""
    now = datetime.now(KST)
    try:
        r = requests.get("https://api.finance.naver.com/siseJson.naver", params=dict(symbol=sym[:6], requestType=1, startTime="20260831", endTime=now.strftime("%Y%m%d"), timeframe="day"), headers=UA, timeout=10)
        r.raise_for_status(); out = {}
        for m in re.finditer(r'\[\s*"(\d{8})"\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)', r.text): out[f"{m[1][:4]}-{m[1][4:6]}-{m[1][6:]}"] = float(m[2])
        return out or None
    except Exception: return None

def calc(a):
    u, px, today = a
    try: return core.analyze(u["symbol"], u["market"], *px, today)
    except Exception as e: return dict(symbol=u["symbol"], error=repr(e)[:200])

def sig(x, n=7): return None if x is None else float(f"{x:.{n}g}")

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

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--out"); ap.add_argument("--px"); ap.add_argument("--no-save", action="store_true"); A = ap.parse_args()
    t0 = time.time(); today = datetime.now(KST).strftime("%Y-%m-%d"); U, src = universe(); print("대상", len(U), src)
    if A.px:
        def get(u):
            f = os.path.join(A.px, u["symbol"] + ".csv")
            if not os.path.exists(f): return None
            r = list(csv.DictReader(open(f))); return [x["date"] for x in r], [float(x["close"]) for x in r], [float(x["volume"] or 0) for x in r]
        P = [get(u) for u in U]
    else:
        with ThreadPoolExecutor(12) as z: P = list(z.map(lambda u: yahoo(u["symbol"]), U))
    got = [(u, p) for u, p in zip(U, P) if p and len(p[0]) > 0]; print("가격", len(got), round(time.time() - t0), "초")
    for nm, f in (("한국", lambda u: u["market"] != "US"), ("미국", lambda u: u["market"] == "US")):
        a, b = sum(f(u) for u, _ in got), sum(f(u) for u in U)
        if a < .85 * b: sys.exit(f"{nm} 가격을 받은 종목이 {a}/{b}개뿐이라 저장하지 않습니다")
    miss = sorted({u["symbol"] for u in U} - {u["symbol"] for u, _ in got}); print("가격 없음", len(miss), miss[:80])
    kr = [u for u, _ in got if u["market"] != "US"]
    nv = {}
    if not A.px:
        with ThreadPoolExecutor(12) as z: nv = {u["symbol"]: c for u, c in zip(kr, z.map(lambda u: naver_close(u["symbol"]), kr)) if c}
    with ProcessPoolExecutor() as z: R = list(z.map(calc, [(u, p, today) for u, p in got], chunksize=16))
    rows, detail, err, checked, bad, lagged, exact, off = [], {}, [], 0, [], 0, 0, []
    for (u, p), r in zip(got, R):
        if "error" in r: err.append((u["symbol"], r["error"])); continue
        N = nv.get(u["symbol"]) or {}; c = N.get(r["date"])
        if N and max(N) > r["date"]: lagged += 1
        q = [abs(vv / N[dd] - 1) for dd, vv in zip(p[0], p[1]) if dd in N and dd <= "2026-09-11"] if N else []
        if q:
            exact += 1
            if max(q) > .001: off.append((u["symbol"], round(max(q), 3)))
        if c:
            checked += 1
            if abs(r["price"] / c - 1) > .15: bad.append((u["symbol"], r["price"], c)); r["hold"] = "mismatch"
        h = r.get("hold"); base = [u["symbol"], u["name"], u["market"], sig(r["price"]), r["date"], u["cap"]]
        rows.append(base + ([h, None, None, None] if h else [None, sig(r["buy1"]), sig(r["buy2"]), r["state"]]))
        d = {k: (sig(v, 10) if isinstance(v, float) else v) for k, v in r.items() if k not in ("lows", "state") or not h}
        d["name"] = u["name"]
        d["lows"] = [[x["d"], sig(x["p"]), x["cd"], sig(x["cp"]), sig(x["k"], 4), x["r"]] for x in r.get("lows", [])]
        if h: [d.pop(k, None) for k in ("k", "center", "buy1", "buy2")]
        detail[u["symbol"]] = d
    if len(err) > .02 * len(got): sys.exit(f"계산 오류가 {len(err)}개라 저장하지 않습니다: {err[:3]}")
    if exact > 500 and len(off) > .05 * exact: sys.exit(f"정규장 종가가 네이버와 다른 종목이 {len(off)}/{exact}개라 저장하지 않습니다: {off[:5]}")
    if checked > 500 and len(bad) > .05 * checked: sys.exit(f"네이버와 다른 종목이 {len(bad)}/{checked}개라 저장하지 않습니다: {bad[:5]}")
    kd = Counter(r[4] for r in rows if r[2] != "US").most_common(1); ud = Counter(r[4] for r in rows if r[2] == "US").most_common(1)
    meta = dict(updatedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"), krDate=kd[0][0] if kd else None, usDate=ud[0][0] if ud else None, universe=len(U), priced=len(got), listSource=src,
                checked=checked, krPriced=len(kr), mismatched=len(bad), exact=exact, exactOff=len(off), lagged=lagged, unpriced=len(miss), errors=len(err), holds=dict(Counter(r[6] for r in rows if r[6])), states=dict(Counter(r[9] for r in rows if r[9])))
    print(json.dumps(meta, ensure_ascii=False)); print("마지막 날 다름", len(bad), bad[:10]); print("정규장 날짜 대조", exact, "그중 다름", len(off), off[:40]); print("오류", err[:5])
    if A.out: json.dump(dict(list=dict(meta=meta, rows=rows), detail=detail), open(A.out, "w"), ensure_ascii=False)
    if not A.no_save:
        it = list(detail.items())
        for i in range(0, len(it), 400): send(dict(detail=dict(it[i:i+400])))
        print("저장", send(dict(list=dict(meta=meta, rows=rows))))   # 목록은 상세가 다 들어간 뒤 마지막에 바꾼다
    if not A.px and checked < .8 * len(kr): print(f"::warning::네이버 대조가 {checked}/{len(kr)}개뿐입니다")
    if lagged > .2 * max(1, len(kr)): print(f"::warning::야후가 네이버보다 늦은 종목이 {lagged}개입니다")
    print("끝", round(time.time() - t0), "초")

if __name__ == "__main__": main()
