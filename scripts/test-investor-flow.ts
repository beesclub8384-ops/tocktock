/** 투자자 동향 추적 계산 규칙 시험. 실행: npx tsx scripts/test-investor-flow.ts */
import assert from "node:assert/strict";
import {
  blankEmptyDay, flowOf, groupDays, isRealDate, kstDate, mergeDays, monthsBefore, scanStocks, sharesComparable, streakOf, totalOf,
  type Flow, type FlowDay, type ScanRow,
} from "../lib/investor-flow-core";
import { won, wonTick } from "../app/investor-flow/format";

const f = (v: number): Flow => [v / 100, v];
const day = (date: string, a: number, b: number, c: number, close: number | null = 100): FlowDay => ({
  date, close, foreign: f(a), institution: f(b), individual: f(c), trust: f(1), private: null, pension: null,
});

// 날짜
assert.equal(isRealDate("2026-13-45"), false);
assert.equal(isRealDate("2026-02-30"), false);
assert.equal(isRealDate("2028-02-29"), true);
assert.equal(monthsBefore("2026-12-31", 3), "2026-09-30");
assert.equal(monthsBefore("2026-01-15", 1), "2025-12-15");
assert.equal(monthsBefore("2026-12-26", 36), "2023-12-26");
assert.equal(kstDate(-1, Date.parse("2026-12-27T15:30:00Z")), "2026-12-27"); // 한국은 28일 0시 30분

// 합치기: 최근 값이 우선, 기관 세부는 저장분 유지
const m = mergeDays([day("2026-01-02", 1, 1, 1), day("2026-01-05", 1, 1, 1)], [{ ...day("2026-01-05", 9, 9, 9), trust: null }, day("2026-01-06", 2, 2, 2)]);
assert.deepEqual(m.map((d) => [d.date, d.foreign![1], d.trust?.[1]]), [["2026-01-02", 1, 1], ["2026-01-05", 9, 1], ["2026-01-06", 2, 1]]);

// 기타법인 = 나머지. 네 주체를 더하면 0
const d1 = day("2026-01-02", 300, -100, 50);
assert.equal(flowOf(d1, "other")![1], -250);
assert.equal(totalOf([d1], "foreign")!.value + totalOf([d1], "institution")!.value + totalOf([d1], "individual")!.value + totalOf([d1], "other")!.value, 0);

// 모두 0인 날은 자료 없음 — 날 수에도, 연속에도 세지 않는다
const z = blankEmptyDay(day("2026-01-05", 0, 0, 0));
assert.equal(z.foreign, null);
assert.equal(totalOf([d1, z], "foreign")!.days, 1);
assert.equal(totalOf([z], "foreign"), null);
assert.equal(streakOf([day("a", 1, 0, 0), day("b", 5, 0, 0), day("c", 5, 0, 0)], "foreign"), 3);
assert.equal(streakOf([day("a", 1, 0, 0), day("b", -5, 0, 0), day("c", -5, 0, 0)], "foreign"), -2);

// 주별·월별 묶음: 월요일 시작, 합은 보존
const g = groupDays([day("2026-01-02", 1, 1, 1, 10), day("2026-01-05", 2, 2, 2, 11), day("2026-01-09", 3, 3, 3, 12), day("2026-02-02", 4, 4, 4, 13)], "week");
assert.deepEqual(g.map((r) => [r.from, r.date, r.foreign![1], r.close]), [["2026-01-02", "2026-01-02", 1, 10], ["2026-01-05", "2026-01-09", 5, 12], ["2026-02-02", "2026-02-02", 4, 13]]);
assert.deepEqual(groupDays([day("2026-01-02", 1, 1, 1), z, day("2026-02-02", 4, 4, 4)], "month").map((r) => r.foreign![1]), [1, 4]);

// 분할·무상증자가 있던 종목은 주식 수를 견주지 않는다
const flow = (k: number, noise = 0): FlowDay => ({ ...day("x", 0, 0, 0, 1000), foreign: [2_000_000, 2_000_000_000 * k * (1 + noise)] });
const run = (k: number, n: number) => Array.from({ length: n }, (_, i) => flow(k, [0.03, -0.02, 0.01, -0.04, 0.02][i % 5]));
assert.equal(sharesComparable(run(1, 60)), true);
assert.equal(sharesComparable([...run(0.2, 30), ...run(1, 30)]), false); // 1주를 5주로
assert.equal(sharesComparable([...run(0.68, 30), ...run(1, 30)]), false); // 삼성바이오로직스 2025-11
assert.equal(sharesComparable([...run(1.3, 30), ...run(1, 30)]), false);
assert.equal(sharesComparable([flow(3), ...run(1, 60), flow(0.3)]), true); // 하루 이틀 튀는 값에는 흔들리지 않는다

// 눈금 글자
assert.deepEqual([1e8, 1e9, 1e10, -5e11, 2.5e12, 1e14, 2.5e9, 0, 5e7].map(wonTick), ["1억", "10억", "100억", "-5,000억", "2.5조", "100조", "25억", "0", "5,000만"]);
assert.deepEqual([-4.53e12, 99.96e10, 8.7e8, 9.96e8, 3000].map(won), ["-4.53조", "+1.00조", "+8.7억", "+10억", "0"]);

// 조건 검색
const dates = Array.from({ length: 11 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
const mk = (o: Partial<ScanRow> = {}, tweak: (r: ScanRow, i: number) => ScanRow | null = (r) => r) =>
  dates.map((date, i) => tweak({ date, close: 1000, foreign: 1e8, institution: 1e8, individual: -2e8, ...o }, i)).filter((r): r is ScanRow => !!r);
const rows = new Map<string, ScanRow[]>([
  ["ok", mk({}, (r, i) => ({ ...r, close: i === 0 ? 800 : 1000 }))], // 기간 첫날의 +25%도 등락률에 들어가야 한다
  ["oneSells", mk({ foreign: 5e8, institution: -1e8 })],
  ["antBuys", mk({ individual: 1e8 })],
  ["small", mk({ foreign: 1e6, institution: 1e6 })],
  ["big", mk()],
  ["hole", mk({}, (r, i) => (i === 5 ? null : r))],
  ["halt", mk({}, (r, i) => (i === 5 ? { ...r, foreign: 0, institution: 0, individual: 0 } : r))],
  ["split", mk({}, (r, i) => ({ ...r, close: i < 5 ? 5000 : 1000 }))],
  ["noCap", mk()],
  ...Array.from({ length: 20 }, (_, i): [string, ScanRow[]] => [`x${i}`, mk({ individual: 1 })]),
]);
// 일부 종목에만 먼저 들어온 날은 거래일로 치지 않는다
rows.get("ok")!.push({ date: "2026-12-12", close: 1, foreign: 1, institution: 1, individual: 1 });
const info = Object.fromEntries([...rows.keys()].filter((c) => c !== "noCap").map((c) => [c, { name: c, cap: c === "big" ? 5e12 : 2e11 }]));
const s = scanStocks(rows, info)!;
assert.deepEqual(s.signals.map((x) => x.code), ["ok"]);
assert.deepEqual([s.startDate, s.endDate, s.excluded], ["2026-12-02", "2026-12-11", 3]);
assert.equal(s.signals[0].foreignNet, 1e9);
assert.equal(s.signals[0].ratio, 1);
assert.equal(s.signals[0].priceChange, 25);
assert.equal(scanStocks(new Map([["ok", mk().slice(0, 5)]]), info), null);

console.log("모두 통과");
