/**
 * 빚투 화면 요약 계산 점검 — `npx tsx scripts/verify-credit-summary.ts`
 * 손으로 따질 수 있는 작은 자료로 규칙을 확인한다. 하나라도 다르면 오류로 끝난다.
 */
import assert from "node:assert/strict";
import { monthsBefore, ratioLevel, sliceForRange, summarizeLoans, summarizeRatio } from "../lib/credit-summary";

assert.equal(monthsBefore("2026-12-23", 1), "2026-11-23");
assert.equal(monthsBefore("2026-01-15", 1), "2025-12-15");
assert.equal(monthsBefore("2026-03-31", 1), "2026-02-28");
assert.equal(monthsBefore("2024-03-31", 1), "2024-02-29");
assert.equal(monthsBefore("2026-12-23", 60), "2021-12-23");

assert.deepEqual([0.499, 0.5, 0.749, 0.75, 0.849, 0.85].map(ratioLevel), ["낮음", "보통", "보통", "높음", "높음", "매우 높음"]);

const row = (date: string, totalLoan: number) => ({ date, totalLoan, kospiLoan: totalLoan, kosdaqLoan: 0 });
const s = summarizeLoans([row("2026-10-01", 400), row("2026-11-20", 200), row("2026-11-24", 999), row("2026-12-23", 210)])!;
assert.equal(s.monthAgo.date, "2026-11-20"); // 11/23 자료가 없으면 그 앞 날
assert.equal(s.changeEok, 10);
assert.equal(Math.round(s.changePct * 100) / 100, 5);
assert.equal(s.peak.date, "2026-11-24");
assert.equal(summarizeLoans([]), null);

const r = summarizeRatio([
  { date: "2015-01-01", index: 0.1 }, // 5년 밖 — 세지 않는다
  { date: "2025-01-01", index: 0.4 },
  { date: "2025-06-01", index: 0.8 },
  { date: "2025-07-01", index: 0.8 },
  { date: "2026-12-23", index: 0.6 },
])!;
assert.equal(r.lowerSharePct, 25);
assert.equal(Math.round(r.avg5y * 1000) / 1000, 0.65);

// 해가 바뀌는 한 주(2025-12-29 월 ~ 2026-01-02 금)는 한 점, 5년은 주의 마지막 날만
const days = ["2025-12-26", "2025-12-29", "2025-12-31", "2026-01-02", "2026-01-05"].map((date) => ({ date }));
assert.deepEqual(sliceForRange(days, "5y").map((d) => d.date), ["2025-12-26", "2026-01-02", "2026-01-05"]);
assert.deepEqual(sliceForRange(days, "all").map((d) => d.date), ["2025-12-31", "2026-01-05"]);
assert.equal(sliceForRange(days, "1y").length, 5);
assert.deepEqual(sliceForRange([], "all"), []);

console.log("빚투 요약 계산 점검 통과");
