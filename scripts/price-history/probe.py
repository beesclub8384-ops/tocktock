# -*- coding: utf-8 -*-
"""보관함과 바로 주고받기가 되는지 몇 개만 시험한다. 이미 있는 파일을 같은 내용으로 다시 올리므로 자료는 바뀌지 않는다."""
import base64, gzip, sys
from collect import day_csv, server
import direct

def main():
    bad = []
    for m, s in (("KR", "005930"), ("US", "AAPL")):
        d = [x["date"] for x in server(dict(op="days", market=m))["days"] if x["status"] == "ok"][-1]
        same = day_csv(m, d) == server(dict(op="get", market=m, date=d))["csv"]; print(m, "하루치", d, "예전 길과 같음", same)
        if not same: bad.append((m, d))
        for kind, op in (("history", "histget"), ("series", "seriesget"), ("bars", "barsget")):
            b = direct.fetch(server, m, kind, s); same = b == base64.b64decode(server(dict(op=op, market=m, symbol=s))["file"]); print(m, s, kind, len(b), "예전 길과 같음", same)
            if not same: bad.append((m, s, kind))
        row = next(x for x in server(dict(op="serieslist", market=m))["rows"] if x["symbol"] == s); row.pop("path")
        a = direct.fetch(server, m, "series", s); direct.store(server, m, "series", {s: a}, "application/x-xz"); server(dict(op="seriesrows", market=m, rows=[row]))
        c = direct.fetch(server, m, "bars", s); direct.store(server, m, "bars", {s: c}, "application/gzip")
        same = direct.fetch(server, m, "series", s) == a and direct.fetch(server, m, "bars", s) == c; print(m, s, "다시 올린 뒤 같음", same)
        if not same: bad.append((m, s, "저장"))
    try: server(dict(op="seriesrows", market="US", rows=[dict(row, bytes=row["bytes"] + 1)])); bad.append("크기가 달라도 장부에 적힘")
    except RuntimeError: print("크기가 다르면 장부를 거절함: 맞음")
    print("시험 결과", "이상 없음" if not bad else bad)
    if bad: sys.exit(1)

if __name__ == "__main__": main()
