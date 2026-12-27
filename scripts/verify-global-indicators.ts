/**
 * 글로벌 지표 계산 규칙 점검: npx tsx scripts/verify-global-indicators.ts
 * 기대값은 2026-12-27 에 운영 사이트 일봉(/api/stock/{기호}/chart)과 공식 발표표에서 손으로 옮긴 것이다.
 */
import assert from "node:assert/strict";
import { dailyMarket, fxMarket, isStale, latestWithPrev, monthlyDiffWithPrev, yoyWithPrev, type Bar } from "../lib/global-indicators-core";
import { INDICATORS } from "../lib/global-indicators-catalog";
import { preferNewerSaved } from "../lib/global-indicators";
import { formatChange, formatValue } from "../app/global-indicators/format";

const NY = "America/New_York";
const CHI = "America/Chicago";
const bar = (iso: string, close: number | null): Bar => ({ time: new Date(iso), close });
const def = (id: string) => INDICATORS.find((d) => d.id === id)!;
let n = 0;
const test = (name: string, fn: () => void) => { fn(); n++; console.log("통과:", name); };

test("휴장일 VIX: quote 는 변화 0 을 주지만 실제는 15.68 → 14.82", () => {
  const r = dailyMarket(14.82, new Date("2026-12-24T18:15:00Z"), CHI, [bar("2026-12-22T14:30:00Z", 17.35), bar("2026-12-23T14:30:00Z", 15.68), bar("2026-12-24T14:30:00Z", 14.82)], { pct: true, eveningSession: false });
  assert.equal(r.change, -0.86);
  assert.equal(r.changePct!.toFixed(1), "-5.5");
  assert.equal(r.date, "2026-12-24");
});
const gold = [bar("2026-12-22T05:00:00Z", 3607.3), bar("2026-12-23T05:00:00Z", 3618.6), bar("2026-12-24T05:00:00Z", 3651.5)];
test("금 선물 낮 거래: 전 거래일 3618.6 과 비교", () => {
  assert.equal(dailyMarket(3651.5, new Date("2026-12-24T18:44:00Z"), NY, gold, { pct: true, eveningSession: true }).change, 32.9);
});
test("선물 저녁 거래(뉴욕 18시 이후)는 그날 종가와 비교하고, 거래 중인 봉은 건너뛴다", () => {
  const t = new Date("2026-12-22T01:00:00Z"); // 뉴욕 21일 20시
  const r = dailyMarket(3640, t, NY, [bar("2026-12-18T05:00:00Z", 3677.9), bar("2026-12-21T05:00:00Z", 3635.9), bar(t.toISOString(), 3640)], { pct: true, eveningSession: true });
  assert.equal(r.change, 4.1);
});
test("일요일 저녁 선물은 금요일 종가와 비교", () => {
  const t = new Date("2026-12-21T00:30:00Z"); // 뉴욕 20일(일) 19:30
  assert.equal(dailyMarket(3680, t, NY, [bar("2026-12-17T05:00:00Z", 3734.6), bar("2026-12-18T05:00:00Z", 3677.9), bar(t.toISOString(), 3680)], { pct: true, eveningSession: true }).change, 2.1);
});
test("비교할 봉이 없으면 0 이 아니라 null", () => {
  assert.equal(dailyMarket(10, new Date("2026-12-24T18:00:00Z"), NY, [bar("2026-12-24T14:30:00Z", 10), bar("2026-12-23T14:30:00Z", null)], { pct: true, eveningSession: false }).change, null);
});
test("직전 거래일 칸이 비면 더 옛날 값과 비교하지 않는다", () => {
  assert.equal(dailyMarket(100, new Date("2026-12-24T18:00:00Z"), NY, [bar("2026-12-22T14:30:00Z", 110), bar("2026-12-23T14:30:00Z", null), bar("2026-12-24T14:30:00Z", 100)], { pct: true, eveningSession: false }).change, null);
  assert.equal(dailyMarket(100, new Date("2026-12-24T18:00:00Z"), NY, [bar("2026-12-15T14:30:00Z", 110)], { pct: true, eveningSession: false }).change, null);
});
test("저녁 선물: 거래 중인 봉의 시각이 시세와 어긋나도 건너뛴다", () => {
  for (const live of ["2026-12-22T00:55:00Z", "2026-12-21T23:00:00Z", "2026-12-22T05:00:00Z"])
    assert.equal(dailyMarket(105, new Date("2026-12-22T01:00:00Z"), NY, [bar("2026-12-21T05:00:00Z", 100), bar(live, 104.9)], { pct: true, eveningSession: true }).change, 5);
});
test("환율: 월요일은 금요일 마지막 봉과 비교, 평일에 오래 비면 null", () => {
  assert.equal(fxMarket(1340, new Date("2026-12-21T06:00:00Z"), "Europe/London", [bar("2026-12-18T20:00:00Z", 1338)]).change, 2);
  assert.equal(fxMarket(1340, new Date("2026-12-23T12:00:00Z"), "Europe/London", [bar("2026-12-21T10:00:00Z", 1330)]).change, null);
});
test("구인 건수: 받아 둔 새 값이 손으로 넣은 옛 값에 밀리지 않는다", () => {
  const d = { id: "jolts", value: 773.9, change: 21.4, changePct: null, date: "2026-10-01", manual: true };
  preferNewerSaved(d, { value: 760, change: -13.9, date: "2026-11-01", receivedOn: "2027-01-06" });
  assert.deepEqual([d.value, d.change, d.date, d.manual], [760, -13.9, "2026-11-01", undefined]);
  const e = { id: "jolts", value: 773.9, change: 21.4, changePct: null, date: "2026-10-01", manual: true };
  preferNewerSaved(e, { value: 752.5, date: "2026-09-01", receivedOn: "2026-11-05" });
  assert.equal(e.value, 773.9);
});
test("환율: 24시간 전까지 끝난 마지막 1시간봉과 비교", () => {
  const t = new Date("2026-12-23T12:00:00Z");
  const r = fxMarket(1336, t, "Europe/London", [bar("2026-12-22T10:00:00Z", 1330), bar("2026-12-22T11:00:00Z", 1331), bar("2026-12-22T12:00:00Z", 1332), bar("2026-12-23T11:00:00Z", 1335)]);
  assert.equal(r.change, 5);
});
test("환율: 가까운 봉이 없으면 null", () => {
  assert.equal(fxMarket(1336, new Date("2026-12-23T12:00:00Z"), "Europe/London", [bar("2026-12-15T10:00:00Z", 1330)]).change, null);
});
test("금리차: 최신 관측과 앞 관측, 빈 칸(.) 건너뛰기", () => {
  assert.deepEqual(latestWithPrev([{ date: "2026-12-22", value: "0.17" }, { date: "2026-12-21", value: "." }, { date: "2026-12-18", value: "0.20" }]), { value: 0.17, change: -0.03, changePct: null, date: "2026-12-22" });
});
const month = (i: number) => `${2025 + Math.floor((i + 8) / 12)}-${String(((i + 8) % 12) + 1).padStart(2, "0")}-01`; // 0 = 2025-09
test("물가: 1년 전 달이 빠지면(2025-10) 그달은 건너뛰고, 앞 달을 못 구하면 비교 없음", () => {
  const all = Array.from({ length: 15 }, (_, i) => ({ date: month(i), value: String(100 + i * 0.3) }));
  const nov = yoyWithPrev(all.filter((o) => o.date !== "2025-10-01").reverse());
  assert.equal(nov.date, "2026-11-01");
  assert.equal(nov.change, null);
  assert.equal(yoyWithPrev(all.filter((o) => o.date !== "2025-10-01" && o.date <= "2026-10-01").reverse()).date, "2026-09-01");
  assert.notEqual(yoyWithPrev([...all].reverse()).change, null);
});
test("고용: 이번 달 −6천 명, 앞 달 +144천 명 → −0.6만 명, 15.0만 명 감소", () => {
  const r = monthlyDiffWithPrev([{ date: "2026-11-01", value: "159138" }, { date: "2026-10-01", value: "159144" }, { date: "2026-09-01", value: "159000" }], 0.1);
  assert.equal(r.value, -0.6);
  assert.equal(r.change, -15);
});
test("고용: 앞 달이 빠지면 실패로 처리", () => {
  assert.throws(() => monthlyDiffWithPrev([{ date: "2026-11-01", value: "1" }, { date: "2026-09-01", value: "2" }]));
});
test("오래된 자료 표시", () => {
  assert.equal(isStale("2026-10-01", 105, new Date("2026-12-27T00:00:00Z")), false);
  assert.equal(isStale("2026-10-01", 105, new Date("2027-01-20T00:00:00Z")), true);
});
test("화면 글자: 0 에 가까운 변화, 천 단위 쉼표, 부호", () => {
  assert.equal(formatChange(def("us10y"), { change: -0.004, changePct: null }).text, "변동 없음");
  assert.equal(formatChange(def("us10y"), { change: null, changePct: null }).text, "비교 자료 없음");
  assert.equal(formatChange(def("gold"), { change: 32.9, changePct: 0.909 }).text, "▲ 32.9 달러 (0.9%)");
  assert.equal(formatValue(def("gold"), 3651.5), "3,651.5");
  assert.equal(formatValue(def("t10y2y"), 0.17), "+0.17");
  assert.equal(formatValue(def("nfp"), -0.6), "−0.6");
});
test("지표 id 중복 없음, 17개", () => {
  assert.equal(new Set(INDICATORS.map((d) => d.id)).size, 17);
});
console.log(`\n${n}개 모두 통과`);
