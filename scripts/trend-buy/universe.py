# -*- coding: utf-8 -*-
"""추세선 화면이 다루는 종목 목록: 한국 보통주 전체(네이버 상장 목록) + 미국 약 520종목. build.py 와 price-history/bars.py 가 같이 쓴다"""
import json, os, re
import requests

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36", "Accept-Language": "ko-KR,ko;q=0.9"}
US_ETF = {"SPY", "QQQ", "VOO", "SOXX", "ARKK"}
US_RENAMED = {"BK": "BNY", "SQ": "XYZ"}   # 기호가 바뀐 종목 (옛 기호로는 가격이 오지 않는다)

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
    us = [dict(symbol=x["symbol"], name=ko.get(x["symbol"]) or x.get("nameEn") or x["symbol"], market="US", cap=None, en=x.get("nameEn") or "") for x in S if x["market"] not in ("KOSPI", "KOSDAQ") and x["symbol"] not in US_ETF]
    for x in us: x["symbol"] = US_RENAMED.get(x["symbol"], x["symbol"])
    us = list({x["symbol"].replace(".", "-"): x for x in reversed(us)}.values())   # BRK.B 와 BRK-B 는 같은 종목
    try:
        kr = naver_list(); src = "naver"
        if len(kr) < 2000: raise RuntimeError(f"목록이 {len(kr)}개뿐")
    except Exception as e:
        print("네이버 상장 목록 실패 → 저장소 목록 사용:", repr(e)[:200]); src = "file"
        kr = [dict(symbol=x["symbol"], name=x["name"], market=x["market"], cap=None) for x in S if x["market"] in ("KOSPI", "KOSDAQ") and is_common(x["name"])]
    return kr + us, src
