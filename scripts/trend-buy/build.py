# -*- coding: utf-8 -*-
"""
추세선 매수가 매일 갱신: 수집 → 계산 → 검사 → Redis 저장
사용: python build.py [--out 결과.json] [--px 가격폴더] [--no-redis]
필요한 환경변수: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN (--no-redis 면 필요 없음)

조용한 실패 막기
 - 가격을 받은 종목이 85% 미만이면 저장하지 않고 실패로 끝낸다(워크플로가 빨간색이 된다). 화면에는 앞선 날짜 값이 남고 날짜가 보인다.
 - 한국 종목은 네이버 일별 종가와 같은 날짜로 대조한다. 1% 넘게 다르면 그 종목은 "가격 확인 중"으로 보류한다.
   네이버를 못 받으면 대조한 개수를 meta.checked 에 그대로 남긴다(대조한 척하지 않는다).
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
KEY_LIST, KEY_DETAIL = "trend-buy:list", "trend-buy:detail"

def is_common(n):
    """보통주만 (lib/stock-universe.ts 의 isRegularStock 과 같은 뜻. '메리츠금융지주'처럼 이름 중간의 '리츠'는 남긴다)"""
    if re.search(r"ETF|ETN|REIT", n, re.I) or re.search(r"리츠$", n) or "스팩" in n: return False
    if re.match(r"^(맥쿼리|KB발해)인프라", n) or re.search(r"우[A-C]?$", n) and n not in ("미래에셋대우", "연우", "대우", "신우", "동우", "선우"): return False
    return True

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
                if c and n and re.fullmatch(r"[0-9A-Z]{5}0", c) and s.get("stockEndType", "stock") == "stock" and is_common(n):
                    out.append(dict(symbol=c + sfx, name=n, market=mk, cap=float(str(s.get("marketValueRaw") or 0).replace(",", "") or 0)))
            page += 1
    return out

def universe():
    S = json.load(open(os.path.join(ROOT, "data", "stock-names.json"), encoding="utf-8"))
    ko = json.load(open(os.path.join(ROOT, "data", "us-stock-names-ko.json"), encoding="utf-8"))
    us = [dict(symbol=x["symbol"], name=ko.get(x["symbol"]) or x.get("nameEn") or x["symbol"], market="US", cap=None) for x in S if x["market"] not in ("KOSPI", "KOSDAQ")]
    us = list({x["symbol"]: x for x in us}.values())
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
    """최근 약 3주 일별 종가 {날짜: 원}. 실패하면 None"""
    now = datetime.now(KST)
    try:
        r = requests.get("https://api.finance.naver.com/siseJson.naver", params=dict(symbol=sym[:6], requestType=1, startTime=(now - timedelta(days=25)).strftime("%Y%m%d"), endTime=now.strftime("%Y%m%d"), timeframe="day"), headers=UA, timeout=10)
        r.raise_for_status(); out = {}
        for m in re.finditer(r'\[\s*"(\d{8})"\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)', r.text): out[f"{m[1][:4]}-{m[1][4:6]}-{m[1][6:]}"] = float(m[2])
        return out or None
    except Exception: return None

def calc(a):
    u, px, today = a
    try: return core.analyze(u["symbol"], u["market"], *px, today)
    except Exception as e: return dict(symbol=u["symbol"], error=repr(e)[:200])

def sig(x, n=7): return None if x is None else float(f"{x:.{n}g}")

def redis_cmd(cmd):
    r = requests.post(os.environ["UPSTASH_REDIS_REST_URL"], headers={"Authorization": "Bearer " + os.environ["UPSTASH_REDIS_REST_TOKEN"]}, data=json.dumps(cmd, ensure_ascii=False).encode(), timeout=60)
    if r.status_code != 200 or "error" in r.json(): raise RuntimeError(f"Redis 실패 {r.status_code} {r.text[:200]}")
    return r.json()["result"]

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--out"); ap.add_argument("--px"); ap.add_argument("--no-redis", action="store_true"); A = ap.parse_args()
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
    if len(got) < .85 * len(U): sys.exit(f"가격을 받은 종목이 {len(got)}/{len(U)}개뿐이라 저장하지 않습니다")
    kr = [u for u, _ in got if u["market"] != "US"]
    nv = {}
    if not A.px:
        with ThreadPoolExecutor(12) as z: nv = {u["symbol"]: c for u, c in zip(kr, z.map(lambda u: naver_close(u["symbol"]), kr)) if c}
    with ProcessPoolExecutor() as z: R = list(z.map(calc, [(u, p, today) for u, p in got], chunksize=16))
    rows, detail, err, checked, bad = [], {}, [], 0, []
    for (u, p), r in zip(got, R):
        if "error" in r: err.append((u["symbol"], r["error"])); continue
        c = (nv.get(u["symbol"]) or {}).get(r["date"])
        if c:
            checked += 1
            if abs(r["price"] / c - 1) > .01: bad.append((u["symbol"], r["price"], c)); r["hold"] = "mismatch"
        h = r.get("hold"); base = [u["symbol"], u["name"], u["market"], sig(r["price"]), r["date"], u["cap"]]
        rows.append(base + ([h, None, None, None] if h else [None, sig(r["buy1"]), sig(r["buy2"]), r["state"]]))
        d = {k: (sig(v, 10) if isinstance(v, float) else v) for k, v in r.items() if k not in ("lows", "state") or not h}
        d["name"] = u["name"]
        d["lows"] = [[x["d"], sig(x["p"]), x["cd"], sig(x["cp"]), sig(x["k"], 4), x["r"]] for x in r.get("lows", [])]
        if h: [d.pop(k, None) for k in ("k", "center", "buy1", "buy2")]
        detail[u["symbol"]] = d
    if len(err) > .02 * len(got): sys.exit(f"계산 오류가 {len(err)}개라 저장하지 않습니다: {err[:3]}")
    if checked > 500 and len(bad) > .05 * checked: sys.exit(f"네이버와 다른 종목이 {len(bad)}/{checked}개라 저장하지 않습니다: {bad[:5]}")
    kd = Counter(r[4] for r in rows if r[2] != "US").most_common(1); ud = Counter(r[4] for r in rows if r[2] == "US").most_common(1)
    meta = dict(updatedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"), krDate=kd[0][0] if kd else None, usDate=ud[0][0] if ud else None, universe=len(U), priced=len(got), listSource=src,
                checked=checked, mismatched=len(bad), errors=len(err), holds=dict(Counter(r[6] for r in rows if r[6])), states=dict(Counter(r[9] for r in rows if r[9])))
    print(json.dumps(meta, ensure_ascii=False)); print("다름", bad[:10]); print("오류", err[:5])
    if A.out: json.dump(dict(list=dict(meta=meta, rows=rows), detail=detail), open(A.out, "w"), ensure_ascii=False)
    if not A.no_redis:
        it = [(k, json.dumps(v, ensure_ascii=False)) for k, v in detail.items()]
        for i in range(0, len(it), 150): redis_cmd(["HSET", KEY_DETAIL] + [z for kv in it[i:i+150] for z in kv])
        redis_cmd(["SET", KEY_LIST, json.dumps(dict(meta=meta, rows=rows), ensure_ascii=False)])   # 목록은 상세가 다 들어간 뒤 마지막에 바꾼다
        back = json.loads(redis_cmd(["GET", KEY_LIST])); assert len(back["rows"]) == len(rows) and int(redis_cmd(["HLEN", KEY_DETAIL])) >= len(detail)
        print("Redis 저장 확인", len(rows))
    print("끝", round(time.time() - t0), "초")

if __name__ == "__main__": main()
