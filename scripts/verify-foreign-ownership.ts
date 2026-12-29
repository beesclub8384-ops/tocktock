/** 외국인 지분율 계산 규칙 점검: npx tsx scripts/verify-foreign-ownership.ts (외부 접속 없음) */
import assert from "node:assert/strict";
import { backDate, cleanSeries, idleSince, parseSiseJson, periodChange, unsettledDates, type FlowRow, type RatioRow } from "../lib/foreign-ownership-core.ts";

const day = (i: number) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
/** 주식 100만 주인 회사. 순매수 q 주면 지분율이 q/10000 %p 움직인다 */
function make(n: number, start = 30, shock: Record<number, number> = {}) {
  const rows: RatioRow[] = [];
  const flow: FlowRow[] = [];
  let r = start;
  for (let i = 0; i < n; i++) {
    const qty = i === 0 ? 0 : Math.round(Math.sin(i * 1.7) * 1500);
    r += qty / 10000 + (shock[i] ?? 0);
    rows.push({ date: day(i), ratio: Math.round(r * 100) / 100 });
    flow.push({ date: day(i), qty, amt: qty * 0.05 });
  }
  return { rows, flow };
}

// 1. 읽기: 빈 칸 있는 줄만 버리고 나머지는 살린다
const parsed = parseSiseJson(`[['날짜', '시가', '고가', '저가', '종가', '거래량', '외국인소진율'],\n["20260102", 1, 1, 1, 1, 1, 45.5],\n["20260105", 1, 1, 1, 1, 1, ],\n["20260106", , , , 1, 1, 45.7],\n["20260107", 1, 1, 1, 1, 1, " "]\n]`);
assert.deepEqual(parsed, [{ date: "2026-01-02", ratio: 45.5 }, { date: "2026-01-06", ratio: 45.7 }]);

// 2. 확정 전 날짜: 이틀이 모두 복사값이면 이틀 다 뺀다
const many = Array.from({ length: 20 }, (_, k) => {
  const { rows } = make(10, 20 + k);
  const moving = rows.map((r, i) => ({ ...r, ratio: 20 + k + i * 0.1 }));
  moving[8].ratio = moving[7].ratio;
  moving[9].ratio = moving[7].ratio;
  return moving;
});
assert.deepEqual(unsettledDates(many), [day(9), day(8)]);
assert.deepEqual(unsettledDates(many.map((s) => s.slice(0, 8))), []);

// 3. 동떨어진 0%·100% 는 빼고, 진짜 0% 는 남긴다
const broken = make(60).rows;
broken[30].ratio = 0;
broken[40].ratio = 100;
const c3 = cleanSeries(broken, []);
assert.equal(c3.rows.length, 58);
assert.deepEqual(c3.removed, [{ from: day(30), to: day(30) }, { from: day(40), to: day(40) }]);
const zero = [0.2, 0, 0, 0.1].map((ratio, i) => ({ date: day(i), ratio }));
assert.equal(cleanSeries(zero, []).rows.length, 4);

// 4. 자사주 소각처럼 매매 없이 오른 날은 표시하고, 실제로 산 급등은 표시하지 않는다
const burn = make(120, 45, { 60: 5 });
const c4 = cleanSeries(burn.rows, burn.flow);
assert.deepEqual(c4.odd.map((o) => o.date), [day(60)]);
assert.equal(c4.removed.length, 0);
const block = make(120, 20, { 60: 6 });
block.flow[60].qty += 60000;
assert.equal(cleanSeries(block.rows, block.flow).odd.length, 0);

// 5. 매매 없이 튀었다 돌아온 구간은 빼고, 실제로 샀다 판 구간은 남긴다
const spike = make(120, 13, { 60: -8.4, 64: 8.5 });
const c5 = cleanSeries(spike.rows, spike.flow);
assert.deepEqual(c5.removed, [{ from: day(60), to: day(63) }]);
assert.equal(c5.odd.length, 0);
const real = make(120, 13, { 60: 3, 62: -3 });
real.flow[60].qty += 30000;
real.flow[62].qty -= 30000;
assert.equal(cleanSeries(real.rows, real.flow).removed.length, 0);

// 6. 달력 계산
assert.equal(backDate("2026-03-31", "m1"), "2026-02-28");
assert.equal(backDate("2026-12-23", "m6"), "2026-06-23");
assert.equal(backDate("2026-01-15", "m3"), "2025-10-15");
assert.equal(backDate("2024-02-29", "y1"), "2023-02-28");
assert.equal(backDate("2026-01-03", "w1"), "2025-12-27");

// 7. 기간 변화: 이력이 모자라면 null, 순매수는 끝의 이틀까지 늦을 수 있고 중간이 비면 금액만 null
const p = make(40);
assert.equal(periodChange(cleanSeries(p.rows, p.flow), p.flow, "m3"), null);
const m1 = periodChange(cleanSeries(p.rows, p.flow), p.flow, "m1")!;
const base = p.rows.find((r) => r.date === m1.from)!;
assert.equal(m1.diff, Math.round((p.rows[39].ratio - base.ratio) * 100) / 100);
assert.equal(m1.eok, Math.round(p.flow.filter((f) => f.date > m1.from).reduce((s, f) => s + f.amt, 0) / 100));
assert.equal(m1.eokTo, p.rows[39].date);
const late = periodChange(cleanSeries(p.rows, p.flow), p.flow.slice(0, -1), "m1")!;
assert.equal(late.eok, Math.round(p.flow.slice(0, -1).filter((f) => f.date > m1.from).reduce((s, f) => s + f.amt, 0) / 100));
assert.equal(late.eokTo, p.flow[p.flow.length - 2].date);
assert.equal(periodChange(cleanSeries(p.rows, p.flow), p.flow.slice(0, -3), "m1")!.eok, null);
assert.equal(periodChange(cleanSeries(p.rows, p.flow), p.flow.filter((_, i) => i !== p.flow.length - 4), "m1")!.eok, null);

// 8. 순매수 자료가 없는 급변일은 "없음"이 아니라 null
const blind = cleanSeries(burn.rows, burn.flow.slice(70));
assert.deepEqual(blind.unknown, [day(60)]);
assert.equal(periodChange(blind, burn.flow.slice(70), "m3")!.other, null);
const seen = periodChange(c4, burn.flow, "m3")!;
assert.equal(seen.oddCount, 1);
assert.ok(Math.abs(seen.other! - 5) < 0.3);

// 9. 한 종목만 새 날짜를 먼저 받아도 기준일은 대다수를 따른다
const ahead = many.map((x, i) => (i === 0 ? x.slice(0, 8).concat({ date: day(8), ratio: 99 }) : x.slice(0, 8)));
assert.deepEqual(unsettledDates(ahead), [day(8)]);

// 10. 끝에서 이틀 이상 거래가 없을 때만 "거래 없음"
const f10 = (idle: boolean[]) => idle.map((v, i) => ({ date: day(i), qty: 0, amt: 0, idle: v }));
assert.equal(idleSince(f10([false, true, true, true])), day(1));
assert.equal(idleSince(f10([true, true, false, true])), null);
assert.equal(idleSince([]), null);

console.log("외국인 지분율 규칙 점검 통과");
