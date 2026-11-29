/**
 * 개미 동향 판정 규칙 검증 (lib/ant-trend/summary-core.ts).
 * 실행: npx tsx scripts/verify-ant-trend.ts
 * 기대값은 손으로 계산한 값이다. 규칙을 바꾸면 기대값도 같이 다시 계산한다.
 */
import assert from "node:assert/strict";
import { behaviorFor, kstDate, moodFor, quadrantFor, weekStart } from "../lib/ant-trend/summary-core";

const m = (date: string, k: number | null, q: number | null) => ({
  date,
  kospi_indiv_net_eok: k,
  kosdaq_indiv_net_eok: q,
});
const market = [
  m("2026-11-20", 1000, 200), // 1200
  m("2026-11-23", -3000, 500), // -2500
  m("2026-11-24", 800, -100), // 700
  m("2026-11-25", 400, 100), // 500
  m("2026-11-26", -200, -300), // -500
  m("2026-11-27", 2500, 300), // 2800
];

// 11-27 기준 최근 5거래일 = 23~27일: -2500+700+500-500+2800 = 1000 → 산다
assert.deepEqual(behaviorFor("2026-11-27", market), { side: "buy", sumEok: 1000, daysUsed: 5 });
// 주말(11-29)도 직전 5거래일을 쓴다
assert.deepEqual(behaviorFor("2026-11-29", market), { side: "buy", sumEok: 1000, daysUsed: 5 });
// 11-26 기준 = 20~26일: 1200-2500+700+500-500 = -600 → 판다
assert.deepEqual(behaviorFor("2026-11-26", market), { side: "sell", sumEok: -600, daysUsed: 5 });
// 거래일이 5일 안 되면 보류
assert.equal(behaviorFor("2026-11-24", market).side, null);
// 값이 빠진 날이 있으면 0으로 채우지 않고 보류
assert.equal(behaviorFor("2026-11-27", [...market.slice(0, 5), m("2026-11-27", null, 300)]).side, null);

// 밝음 = 수익자랑+추격, 어두움 = 손절+분노+비관+냉소, 버티기·물타기·관망은 제외
assert.deepEqual(moodFor({ profit_brag: 3, chase: 2, despair: 4, hold: 50 }), { side: "bright", bright: 5, dark: 4 });
assert.deepEqual(moodFor({ anger: 3, cynical: 3, chase: 5 }), { side: "dark", bright: 5, dark: 6 });
assert.equal(moodFor({ chase: 2, capitulate: 2 }).side, "even");
assert.equal(moodFor({ hold: 10, wait: 3 }).side, null);
// 전망 유형: 상승 전망은 밝음, 하락 전망은 어두움 (2026-11-29 추가)
assert.deepEqual(moodFor({ bull_view: 4, bear_view: 1, chase: 1 }), { side: "bright", bright: 5, dark: 1 });
assert.deepEqual(moodFor({ bull_view: 2, bear_view: 5 }), { side: "dark", bright: 2, dark: 5 });

assert.equal(quadrantFor("buy", "dark"), "dark_buy");
assert.equal(quadrantFor("sell", "bright"), "bright_sell");
assert.equal(quadrantFor("buy", "even"), null);
assert.equal(quadrantFor(null, "dark"), null);

// 한국 시간 날짜: UTC 15:30 = KST 다음날 00:30
assert.equal(kstDate("2026-11-28T15:30:00Z"), "2026-11-29");
assert.equal(kstDate("2026-11-28T14:59:00Z"), "2026-11-28");
// 주 시작(월요일)
assert.equal(weekStart("2026-11-29"), "2026-11-23"); // 일요일
assert.equal(weekStart("2026-11-23"), "2026-11-23"); // 월요일
assert.equal(weekStart("2026-11-28"), "2026-11-23"); // 토요일

console.log("개미 동향 판정 규칙: 모든 검증 통과");
