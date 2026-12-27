# -*- coding: utf-8 -*-
"""
계산 규칙 자동 점검 (네트워크 없음, 몇 초). 매일 갱신하기 전에 돌고, 하나라도 틀리면 갱신을 멈춘다.
사용: python selftest.py
"""
import numpy as np
import core

g = np.random.default_rng(3)
N = 3000
D = np.array([str(np.datetime64("2012-01-02") + np.timedelta64(int(i * 7 / 5), "D")) for i in range(N)])
walk = np.cumsum(g.normal(0, .02, N))
V = np.exp(3 + .0004 * np.arange(N) + .6 * (walk - np.linspace(0, walk[-1], N)))
U = np.ones(N)
TODAY = str(np.datetime64(D[-1]) + np.timedelta64(1, "D"))
full = core.analyze("T", "US", D, V, U, TODAY)

def check(name, ok):
    if not ok: raise SystemExit(f"자동 점검 실패: {name}")
    print("통과", name)

y, t = np.log(V), core.years(D)
for q, a, b in ((.5, full["a"], full["b"]), (.05, full["a5"], full["b5"])):
    check(f"{q:.0%} 선 아래에 {q:.0%}의 날", abs(np.mean(y < a + b * t) - q) < .002)
check("매수선이 나옴", full["hold"] is None and full["buy1"] >= full["buy2"] > 0)
cut = 2200   # 미래 자료를 잘라도 그때의 매수선은 같아야 한다 (미래를 훔쳐보지 않음)
L = core.find_lows(V); a1, _ = core.past_lines(V, y, t, L, core.low_seats(y, t, L))
v2, y2, t2 = V[:cut], y[:cut], t[:cut]; M = core.find_lows(v2); a2, _ = core.past_lines(v2, y2, t2, M, core.low_seats(y2, t2, M))
check("그때의 매수선은 나중 자료에 영향받지 않음", np.allclose(a1[:cut], a2, rtol=1e-6, equal_nan=True))
check("닿은 날은 선 아래, 전날은 선 위", all(V[i] <= a1[i] and V[i - 1] > a1[i - 1] for i in core.touches(V, a1)))
split = core.analyze("T", "US", D, V / 5, U, TODAY)   # 액면분할로 전체가 1/5 이 되면 매수선도 1/5
check("분할해도 결과가 같음", abs(split["buy1"] * 5 / full["buy1"] - 1) < 1e-4 and split["state"] == full["state"])
jump = V.copy(); jump[:1500] *= 10
check("하루 -90% 는 끊고 다시 시작", core.analyze("T", "US", D, jump, U, TODAY)["start"] == D[1500])
K = 200 * V   # 한국 종목처럼: 이틀 빠진 뒤 이틀치가 한꺼번에 올라도 자르지 않는다
i = 1500; three = np.r_[K[:i - 2], np.repeat(K[i - 3], 2), K[i:] * 1.6 * K[i - 3] / K[i]]; u3 = U.copy(); u3[i - 2:i] = 0
check("시장 전체가 멈춘 날 뒤의 큰 변동은 자르지 않음", core.trim("T", "KOSPI", D, three, u3, frozenset(D[i - 2:i]))[1] is None)
check("그 종목만 멈췄다 뛰면 자름", core.trim("T", "KOSPI", D, three, u3)[1] == "jump")
half = K.copy(); half[:i] *= 2
ref = dict(zip(D, K)); d2, c2, _, _, fx = core.repair("T", "KOSPI", D, half, U, ref=ref)
check("네이버로 이으면 옛 가격이 맞춰짐", len(fx) == 1 and np.allclose(c2, K, rtol=1e-6))
stuck = K.copy(); stuck[1400:1480] = K[1399]; us = U.copy(); us[1400:1480] = 0
check("야후만 멈춘 구간은 네이버로 채움", np.allclose(core.repair("T", "KOSPI", D, stuck, us, ref=ref)[1], K, rtol=1e-6) and core.trim("T", "KOSPI", D, stuck, us)[1] == "halt")
surge = V.copy(); surge[i:] *= 3; big = U.copy(); big[i] = 40
check("거래량이 터진 급등은 자르지 않고, 거래량 없는 세 배는 자름", core.trim("T", "US", D, surge, big)[1] is None and core.trim("T", "US", D, surge, U)[1] == "jump")
spike = K.copy(); spike[i] /= 5
check("하루 튀는 값은 그날만 뺌", core.repair("T", "KOSPI", D, spike, U)[3] == [D[i]] )
check("오래 내려간 종목은 보류", core.analyze("T", "US", D, V[::-1], U, TODAY)["hold"] == "downtrend")
check("오래된 가격은 보류", core.analyze("T", "US", D, V, U, str(np.datetime64(D[-1]) + np.timedelta64(30, "D")))["hold"] == "halted")
check("자료 3년 미만은 보류", core.analyze("T", "US", D[-700:], V[-700:], U[-700:], TODAY)["hold"] == "short")
print("모두 통과")
