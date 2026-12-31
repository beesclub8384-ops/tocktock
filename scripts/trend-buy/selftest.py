# -*- coding: utf-8 -*-
"""
계산 규칙 자동 점검 (네트워크 없음, 몇 초). 매일 갱신하기 전에 돌고, 하나라도 틀리면 갱신을 멈춘다.
사용: python selftest.py
"""
import numpy as np
import core, stored, tunnel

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
def brute2(y, x, up):
    """한쪽 방향만 본 최댓값"""
    a, b = tunnel.SL_LO, tunnel.SL_HI
    try: tunnel.SL_LO, tunnel.SL_HI = (1e-9, b) if up else (a, -1e-9); return brute(y, x)
    finally: tunnel.SL_LO, tunnel.SL_HI = a, b
for seed in range(8):
    n = 60 + 12 * seed; dd = np.datetime64("2023-01-06") + 7 * np.arange(156); q = np.cumsum(np.random.default_rng(50 + seed).normal(0, .06, 156)) + 3
    i, peak = core.recent_start(np.exp(q)); r, _ = core.recent(dd.astype(str), np.exp(q), "2030-01-01", str(dd[-1]), float(np.exp(q[-1]))); m = brute2(q[i:], np.arange(156.)[i:], not peak)
    check(f"단기선: 방향이 시작점과 맞고 다른 방법보다 적게 세지 않음 ({m} <= {r.get('count')})", (r["hold"] == "nolines" and m < 3) or ((r["sl"] < 0) == peak and m <= r["count"] == len(r["tl"]) + len(r["tu"])))
z = np.full(156, 10.); z[100] = 20; z[60] = 5
check("단기 시작점: 나중 것, 26주 이내면 이전 것", core.recent_start(z) == (100, True) and core.recent_start(np.r_[z[:129], 30, z[130:]]) == (60, False) and core.recent_start(np.r_[z[:128], 30, z[129:]]) == (128, True))
gap = np.delete(np.arange(156), [100, 120]); g1 = core.recent((np.datetime64("2023-01-06") + 7 * gap).astype(str), 10. + gap, "2030-01-01", "2025-12-26", 200.)[1]
check("1년 등락은 빠진 주가 있어도 52주 전과 견줌", abs(g1 - (200 / 113 - 1)) < 1e-9 and core.recent((np.datetime64("2023-01-06") + 7 * np.arange(40)).astype(str), 10. + np.arange(40), "2030-01-01", "2023-10-06", 50.)[1] is None)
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
# 보관함 일봉을 잇는 쪽: 한 번에 계산한 것과 나눠 잇고 계산한 것이 같아야 한다
rows = [(str(d), float(v) * .999, float(v) * 1.01, float(v) * .98, float(v), 1000., 1) for d, v in zip(D, K)]
E = stored.entry(rows[:-9], []); cal = [r[0] for r in rows[-15:]]
off = [(*r[:6], 1.0) for r in rows[-9:-2]]; ya = {r[0]: r[1:6] for r in rows[-40:]}
J = stored.join(E, off, ya, {r[0]: r[4] for r in rows[-40:]}, .31); got = core.analyze_stored("T", "KOSPI", E, J, TODAY, cal); one = core.analyze("T", "KOSPI", D, K, U, TODAY)
check("이어서 계산해도 같은 선", all(abs(got[k] / one[k] - 1) < 1e-6 for k in ("lower", "upper", "low", "price")) and got["count"] == one["count"] and got["td"][0][0] == one["td"][0][0] and got["date"] == D[-1])
check("잠정·확정 표시", [t[6] for t in got["bars"]["tail"]] == [1] * 7 + [0] * 2)
half5 = lambda r, k: (r[0], *(x / k for x in r[1:5]), r[5] * k)
off5 = [(*r[:6], 1.0) for r in rows[-9:-5]] + [(*half5(r, 5), 1 / 5 if i == 0 else 1.0) for i, r in enumerate(rows[-5:-2])]; ya5 = {r[0]: half5(r, 5)[1:6] for r in rows[-40:]}
J5 = stored.join(E, off5, ya5, None, .31); g5 = core.analyze_stored("T", "KOSPI", E, J5, TODAY, cal)
check("주중에 액면분할해도 이어짐(확정 자료의 기준가)", J5["why"] is None and abs(J5["k"] * 5 - 1) < 1e-9 and abs(g5["low"] * 5 / one["low"] - 1) < 1e-6 and g5["count"] == one["count"])
J6 = stored.join(E, off, ya5, None, .31)
check("오늘 분할했고 확정 자료가 아직 없어도 이어짐", J6["why"] is None and abs(J6["k"] * 5 - 1) < 1e-6 and len(J6["event"]) == 1)
check("앞뒤가 안 맞으면 보류", stored.join(E, off, {**ya, rows[-1][0]: half5(rows[-1], 3)[1:6]}, None, .31)["why"] == "event" and stored.join(E, off, {rows[-1][0]: rows[-1][1:6]}, None, .31)["why"] == "compare")
check("오래 쉰 뒤 기준가가 바뀌면 보류", stored.join(E, [(d, 0, 0, 0, 5, 0, 1.0) for d in cal[-9:-3]] + [(*rows[-3][:6], 3.0)], {}, None, .31)["why"] == "event")
drop = [(*r[:6], 1.0) for r in rows[-9:-4]] + [(r[0], *(x * .9 for x in r[1:5]), r[5], .9 if i == 0 else 1.0) for i, r in enumerate(rows[-4:-1])]; T1 = rows[-1]
stale = {r[0]: r[1:6] for r in rows[-40:-4]} | {r[0]: (*(x * .9 for x in r[1:5]), r[5]) for r in rows[-4:]}; good = {d: v[3] * (.9 if d < rows[-4][0] else 1) for d, v in stale.items()}
for nm, nav in (("네이버가 맞을 때", good), ("네이버가 없을 때", None)):
    J7 = stored.join(E, drop, stale, nav, .31); check("확정된 권리락을 옛 값에 머문 야후가 되돌리지 못함: " + nm, J7["why"] is None and abs(J7["k"] - .9) < 1e-9 and abs(J7["r"][-1][4] - T1[4] * .9) < 1e-6)
check("야후 혼자 다르다고 하면 곱하지 않음", stored.join(E, off, {r[0]: half5(r, 1.25)[1:6] for r in rows[-40:]}, {r[0]: r[4] for r in rows[-40:]}, .31)["why"] == "event")
check("쉬던 종목이 주중에 다시 열리며 기준가가 바뀌면 보류", stored.join(E, [("2099-01-02", *(x * .6 for x in rows[-1][1:5]), 9, .6)], {}, None, .31, "2098-12-31")["why"] == "event" and stored.join(E, [(*rows[-9][:6], .6)], {}, None, .31, E["r"][-1][0])["why"] is None)
check("미국 분할 당일 야후가 아직 옛 값이면 보류", stored.join(E, off, {**ya, rows[-1][0]: half5(rows[-1], 4)[1:6]}, None, .5)["why"] == "event")
J8 = stored.join(E, [], {"2099-01-02": (*rows[-1][1:5], 0)}, None, .31, "2099-01-01"); check("거래정지 종목은 값을 견주지 못해도 거래정지로 둠", J8["why"] is None and J8["date"] == "2099-01-02" and J8["k"] == 1 and len(J8["r"]) == len(E["r"]))
fri = str(np.busday_offset(D[-1], 0, roll="backward", weekmask="Fri")); sat = str(np.datetime64(fri) + 1); q = [r for r in rows if r[0] <= fri]
A1 = core.analyze("T", "KOSPI", [r[0] for r in q], [r[4] for r in q], [r[5] for r in q], sat); A0 = core.analyze("T", "KOSPI", [r[0] for r in q], [r[4] for r in q], [r[5] for r in q], fri)
t1 = core.touch_days(A1, [[*r[:6], 1] for r in q[-40:]], [r[0] for r in q[-6:]]); wk0 = str(np.datetime64(fri) - 4)
check("금요일 저가는 토요일에 새로 그은 선이 아니라 그 주에 있던 선과 견줌", t1[-1][0] <= fri and A1["weekEnd"] == t1[-1][0] and abs(t1[-1][5] / A0["low"] - 1) < 1e-6 and all(x[0] < wk0 or abs(np.log(x[5]) - (A0["D"] + A0["sl"] * core.at_ms(x[0], A0["w0"]))) < 1e-6 for x in t1))
print("모두 통과")
