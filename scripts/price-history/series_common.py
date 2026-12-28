# -*- coding: utf-8 -*-
"""이어 붙인 종가 저장·읽기.
파일: {시장}_series/{종목}.csv.xz, 열 date,close,use. 거래가 있던 날만 있다.
close = 지금 주식 크기로 바꿔 적은 종가(만든 날 기준). 배당은 반영하지 않는다.
use: 1 = 확정된 값이고 지금까지 확실하게 이어짐, 2 = 이어지지만 추정이 섞임(인적분할처럼 비율을 어림한 사건 앞, 한 곳에서만 확인된 값),
     0 = 쓰지 말 것(출처가 서로 다름, 튀는 값, 가릴 수 없는 사건 앞)
장부 info.events = [적용일, 곱한 비율, 종류, 추정 여부], info.cut = 가릴 수 없는 사건 때문에 그 앞을 못 쓰는 날짜.
"""
import base64, lzma
from collect import server

class Saver:
    def __init__(self, m, save): self.m, self.save, self.f, self.r, self.n, self.total = m, save, {}, [], 0, 0
    def add(self, s, rows, info):
        b = lzma.compress(("date,close,use\n" + "".join(f"{d},{c:.6g},{u}\n" for d, c, u in rows)).encode(), preset=9); k = [sum(x[2] == i for x in rows) for i in range(3)]
        self.f[s] = base64.b64encode(b).decode(); self.n += len(self.f[s]); self.total += len(b)
        self.r.append(dict(symbol=s, first=rows[0][0], last=rows[-1][0], rows=len(rows), sure=k[1], approx=k[2], unusable=k[0], bytes=len(b), info=info))
        if self.n > 2_500_000 or len(self.r) >= 100: self.flush()
        return k
    def flush(self):
        if self.r and self.save: server(dict(op="series", market=self.m, files=self.f, rows=self.r))
        self.f, self.r, self.n = {}, [], 0

def read_series(m, s):
    f = server(dict(op="seriesget", market=m, symbol=s)).get("file")
    return [(d, float(c), int(u)) for d, c, u in (l.split(",") for l in lzma.decompress(base64.b64decode(f)).decode().strip().split("\n")[1:])] if f else None

def spikes(R):
    """하루이틀 크게 튀었다가 열흘 안에 제자리로 돌아온 값(출처의 잘못된 값)이 있는 자리. R: [날짜, 종가, ...]"""
    bad = set(); n = len(R)
    for i in range(1, n):
        x = R[i][1] / R[i - 1][1]
        if i - 1 in bad or .3333 <= x <= 3: continue
        for j in range(i + 1, min(n, i + 11)):
            if .7 <= R[j][1] / R[i - 1][1] <= 1.4: bad |= set(range(i, j)); break
    return bad
