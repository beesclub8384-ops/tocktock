# -*- coding: utf-8 -*-
"""차트용 보정 일봉(시·고·저·종·거래량). series_kr.py / series_us.py 가 이어 붙인 종가를 만들 때 같은 원본으로 함께 만든다.

파일: {시장}_bars/{종목}.json.gz. 가격은 "그날 실제 값(정수로 적음) × 배율"로 나눠 적는다. 배율은 이어 붙인 종가 ÷ 원본 종가라서
시가·고가·저가에도 똑같이 곱해지고, 원본 값은 파일 안에 그대로 남는다(되돌리면 거래소 원본과 같다).
  s 가격 단위(1/s) / d 날짜(1970-01-01 부터의 날 수, 앞 날과의 차이) / c 종가(앞 날과의 차이) / o·h·l 종가와의 차이(o 는 null = 시가 자료 없음)
  q 거래량 / k [[자리, 배율]] 그 자리부터의 배율 / u [[자리, 1 확실·2 추정 섞임]]
넣지 않는 날: 거래가 없던 날, 쓰지 말라고 표시된 날(use 0: 출처끼리 다르거나 가릴 수 없는 사건 앞).
bars/base_{시장}_{번호}.json.gz: 추세선 계산이 매일 읽는 묶음(주마다 마지막 종가 + 최근 일봉). 형식은 trend-buy/stored.py
주봉·월봉은 저장하지 않는다. 화면이 일봉을 묶어서 만든다(lib/candles.ts).
"""
import base64, gzip, hashlib, json, math, os, sys
from collections import Counter
from datetime import date, timedelta
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "trend-buy"))
from collect import server
import stored, universe

EPOCH = date(1970, 1, 1).toordinal()
num = lambda d: date.fromisoformat(d).toordinal() - EPOCH
day = lambda n: (date(1970, 1, 1) + timedelta(days=n)).isoformat()

def encode(rows):
    """rows: [(날짜, 시|None, 고, 저, 종, 거래량, 배율, use)]"""
    lo = min(r[3] for r in rows); s = 1
    if any(abs(v - round(v)) > 1e-9 for r in rows for v in r[1:5] if v is not None): s = 10 ** max(2, min(8, 5 - math.floor(math.log10(lo))))
    I = [(num(r[0]), None if r[1] is None else round(r[1] * s), round(r[2] * s), round(r[3] * s), round(r[4] * s), int(r[5])) for r in rows]
    K, U = [], []
    for i, r in enumerate(rows):
        if not K or abs(r[6] / K[-1][1] - 1) > 1e-9: K.append([i, float(f"{r[6]:.12g}")])
        if not U or U[-1][1] != r[7]: U.append([i, r[7]])
    diff = lambda a: [a[0]] + [y - x for x, y in zip(a, a[1:])]
    return dict(v=1, s=s, d=diff([x[0] for x in I]), c=diff([x[4] for x in I]), o=[None if x[1] is None else x[1] - x[4] for x in I], h=[x[2] - x[4] for x in I], l=[x[4] - x[3] for x in I], q=[x[5] for x in I], k=K, u=U)

def decode(f):
    """[(날짜, 시|None, 고, 저, 종, 거래량, 배율, use)] 가격은 원본(배율을 곱하기 전)"""
    out = []; n = c = 0; K = dict(map(tuple, f["k"])); U = dict(map(tuple, f["u"])); k = u = None
    for i in range(len(f["d"])):
        n += f["d"][i]; c += f["c"][i]; k = K.get(i, k); u = U.get(i, u); s = f["s"]
        out.append((day(n), None if f["o"][i] is None else (c + f["o"][i]) / s, (c + f["h"][i]) / s, (c - f["l"][i]) / s, c / s, f["q"][i], k, u))
    return out

# 이미 확인한 정답 (종목, 날짜, 그날 실제 종가, 지금 주식 크기로 바꾼 종가). 하나라도 다르면 저장하지 않는다
KNOWN = dict(KR=[("005930", "2018-04-27", 2650000, 53000), ("005930", "2020-03-09", 54200, 54200)], US=[])

class Bars:
    def __init__(self, m, save):
        U, src = universe.universe(); self.m, self.save, self.f, self.n, self.base, self.st, self.bad = m, save, {}, 0, {}, Counter(), []
        self.want = {}
        for x in U:
            if (x["market"] == "US") == (m == "US"): self.want[x["symbol"].split(".")[0] if m == "KR" else x["symbol"].replace(".", "-")] = x["symbol"]
        print("일봉 대상", m, len(self.want), src, flush=True); self.total = 0; self.sent = {}; self.put = 0
    def add(self, s, S, raw, breaks):
        try: self._add(s, S, raw, breaks)
        except Exception as e: self.st["오류"] += 1; print("일봉 오류", s, repr(e)[:200], flush=True)
    def _add(self, s, S, raw, breaks):
        """S: [[날짜, 이어 붙인 종가, use]], raw: {날짜: (시|None, 고, 저, 종, 거래량)}, breaks: 60거래일 넘게 쉬고 다시 거래된 날들"""
        if s not in self.want: return
        rows = []; st = self.st
        for d, c, u in S:
            if u == 0: st["뺀 날"] += 1; continue
            o, h, l, rc, v = raw[d]
            if o is not None and not o > 0: o = None
            if not (h > 0 and l > 0): st["고저 없음"] += 1; h, l = max(rc, o or rc), min(rc, o or rc)
            if h < max(rc, o or rc) * (1 - 1e-9) or l > min(rc, o or rc) * (1 + 1e-9):   # 종가는 대조를 통과했으니 고가·저가를 종가·시가까지 넓힌다
                st["고저 모순"] += 1; self.bad.append((s, d, o, h, l, rc)); h, l = max(h, rc, o or rc), min(l, rc, o or rc)
            rows.append((d, o, h, l, rc, v, c / rc, u))
        if not rows: st["쓸 날이 없음"] += 1; return
        f = encode(rows); b = gzip.compress(json.dumps(f, separators=(",", ":")).encode(), 9, mtime=0); st["종목"] += 1; st["행"] += len(rows); self.total += len(b)
        back = decode(f)                             # 적은 값을 다시 풀어 원본과 같은지 바로 확인한다
        for a, r in zip(rows, back):
            if a[0] != r[0] or any((x is None) != (y is None) or x is not None and abs(x - y) > 1e-5 * abs(x) for x, y in zip(a[1:5], r[1:5])): raise RuntimeError(f"{s} {a[0]} 되돌린 값이 다름 {a} {r}")
        for code, when, then, now in KNOWN[self.m]:
            if code == s and not any(x[0] == when and abs(x[4] - then) < .5 and abs(x[4] * x[6] - now) < .5 for x in back): raise RuntimeError(f"정답과 다름 {code} {when}")
        base = stored.entry([(d, (o or None) and o * k, h * k, l * k, c * k, v / k, u) for d, o, h, l, c, v, k, u in rows], breaks)
        if self.st["종목"] % 40 == 1: self.sent[s] = hashlib.sha256(b).hexdigest()
        self.f[s] = base64.b64encode(b).decode(); self.n += len(self.f[s]); self.base[s] = base; self.put += 1   # 묶음에는 파일이 있는 종목만 넣는다
        if self.n > 2_500_000 or len(self.f) >= 100: self.flush()
    def flush(self):
        if self.f and self.save: server(dict(op="bars", market=self.m, files=self.f))
        self.f, self.n = {}, 0
    def finish(self, asof):
        """asof: 원본 자료의 마지막 날. 이 날까지는 여기 담겼고, 그 뒤는 매일 계산이 매일 자료로 잇는다"""
        self.flush(); miss = sorted(set(self.want) - set(self.base))
        print("일봉", self.m, dict(self.st), "바이트", self.total, "없는 종목", len(miss), miss[:60], "고저 모순", len(self.bad), flush=True)
        far = [b for b in self.bad if max(max(b[5], b[2] or b[5]) / b[3] if b[3] else 9, b[4] / min(b[5], b[2] or b[5])) > 1.005]
        print("고저 모순 연도별", dict(sorted(Counter(b[1][:4] for b in self.bad).items())), "그중 0.5% 넘게 어긋난 것", dict(sorted(Counter(b[1][:4] for b in far).items())), far[-8:])
        for c, *_ in KNOWN[self.m]:
            if c not in self.base: raise RuntimeError(f"정답을 아는 {c} 가 빠짐. 저장하지 않음")
        if self.st["오류"] > .01 * len(self.want) or self.put != len(self.base) or not self.sent: raise RuntimeError(f"일봉 {self.m}: 오류 {self.st['오류']}개, 보낸 파일 {self.put}개, 묶음 {len(self.base)}개. 묶음을 바꾸지 않음")
        if len(self.base) < .9 * len(self.want): raise RuntimeError(f"일봉 {self.m}: 대상 {len(self.want)}개 가운데 {len(self.base)}개만 만들어져 저장하지 않음")
        it = sorted(self.base.items()); parts = []; cur = {}; size = 0
        for k, v in it:
            cur[k] = v; size += len(v["w"]) * 14 + 4000
            if size > 4_000_000: parts.append(cur); cur, size = {}, 0
        if cur: parts.append(cur)
        if self.save:                                # 저장한 파일을 몇 개 다시 꺼내 보낸 것과 똑같은지 본다
            wrong = [s for s, h in self.sent.items() if hashlib.sha256(base64.b64decode(server(dict(op="barsget", market=self.m, symbol=s)).get("file") or "")).hexdigest() != h]
            print("다시 꺼내 본 종목", len(self.sent), "다름", wrong)
            if wrong: raise RuntimeError(f"일봉 {self.m}: 저장한 파일이 보낸 것과 다름 {wrong[:5]}")
        G = [gzip.compress(json.dumps(p, separators=(",", ":")).encode(), 9, mtime=0) for p in parts]; print("추세선 묶음", self.m, [len(g) for g in G], "asof", asof)
        if not self.save: return
        run = f"{os.environ.get('GITHUB_RUN_ID', '0')}"
        for i, g in enumerate(G): server(dict(op="barsbase", market=self.m, name=f"base_{self.m}_{run}_{i}", file=base64.b64encode(g).decode()))
        # 목차를 맨 마지막에 바꾼다. 그전까지는 앞선 묶음이 쓰인다
        server(dict(op="barsbase", market=self.m, name=f"index_{self.m}", keep=[f"base_{self.m}_{run}_{i}" for i in range(len(G))], file=base64.b64encode(gzip.compress(json.dumps(dict(v=1, asof=asof, count=len(it), parts=[f"base_{self.m}_{run}_{i}" for i in range(len(G))])).encode())).decode()))
