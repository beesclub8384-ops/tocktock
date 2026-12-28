# -*- coding: utf-8 -*-
"""
계산 규칙 자동 점검 (네트워크 없음, 몇 초). 매일 갱신하기 전에 돌고, 하나라도 틀리면 갱신을 멈춘다.
사용: python selftest.py
"""
import numpy as np
import core, tunnel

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

check("선이 나오고 순서가 맞음", full["hold"] is None and full["upper"] > full["lower"] > (full["low"] or 0) > 0)
check("반등+하락 합계", full["count"] == full["nl"] + full["nu"] == len(full["tl"]) + len(full["tu"]) == full["top"])

def brute(y, x):
    """다른 방법(기울기를 촘촘히 훑고 높이를 모두 대 봄)으로 센 최댓값. 답이 이보다 작으면 틀린 것이다"""
    lo, hi = tunnel.turns(y); best = 0
    for s in np.linspace(tunnel.SL_LO, tunnel.SL_HI, 4001):
        a, b = y[lo] - s * x[lo], y[hi] - s * x[hi]
        A = [(v, np.sum((a >= v) & (a <= v + 2 * tunnel.TOL))) for v in a]; B = [(v, np.sum((b >= v) & (b <= v + 2 * tunnel.TOL))) for v in b]
        best = max([best] + [m + k for v, m in A for u, k in B if u - v > 2 * tunnel.TOL])
    return best

for seed in range(12):
    q = np.cumsum(np.random.default_rng(seed).normal(.002, .05, 260)) + 3; x = np.arange(260.); f = tunnel.fit(q, x); m = brute(q, x)
    r = q - f["sl"] * x
    check(f"다른 방법보다 적게 세지 않음 ({m} <= {f['top']})", m <= f["top"] == f["count"] == len(f["tl"]) + len(f["tu"]))
    check("닿은 점이 모두 3% 안, 두 점이 선 위에 있음", all(abs(r[f["tl"]] - f["L"]) <= .0301) and all(abs(r[f["tu"]] - f["U"]) <= .0301) and (abs(r[f["i"]] - r[f["j"]]) < 1e-9 or not f["onclose"]) and f["U"] - f["L"] > .06)
wk = tunnel.weekly(["2026-12-23", "2026-12-24", "2026-12-28"], [1, 2, 3], "2026-12-28")
check("진행 중인 주는 쓰지 않음", list(wk[0]) == ["2026-12-24"] and wk[3] == "2026-12-21")
check("금요일 종가는 토요일부터 씀", len(tunnel.weekly(["2026-12-18"], [1], "2026-12-18")[0]) == 0 and len(tunnel.weekly(["2026-12-18"], [1], "2026-12-19")[0]) == 1)
check("상태 이름", [core.state_of(p, 100, 120, 80) for p in (70, 77.7, 84, 90, 97.1, 105, 110, 130)] == ["under", "low", "low", "between", "lower", "lower", "in", "over"])
split = core.analyze("T", "US", D, V / 5, U, TODAY)   # 액면분할로 전체가 1/5 이 되면 선도 1/5
check("분할해도 결과가 같음", abs(split["lower"] * 5 / full["lower"] - 1) < 1e-6 and split["count"] == full["count"] and split["state"] == full["state"])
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
check("오래된 가격은 보류", core.analyze("T", "US", D, V, U, str(np.datetime64(D[-1]) + np.timedelta64(30, "D")))["hold"] == "halted")
check("자료 3년 미만은 보류", core.analyze("T", "US", D[-700:], V[-700:], U[-700:], TODAY)["hold"] == "short")
print("모두 통과")
