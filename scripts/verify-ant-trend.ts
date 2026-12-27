/**
 * 개미 동향 판정 규칙 검증 (lib/ant-trend/summary-core.ts).
 * 실행: npx tsx scripts/verify-ant-trend.ts
 * 기대값은 손으로 계산한 값이다. 규칙을 바꾸면 기대값도 같이 다시 계산한다.
 */
import assert from "node:assert/strict";
import { behaviorFor, confirmedThrough, kstDate, moodFor, quadrantFor, weekStart } from "../lib/ant-trend/summary-core";
import { samplePosts } from "../lib/ant-trend/naver-board";
import { cleanText } from "../lib/ant-trend/text";
import type { MarketDailyRow } from "../lib/ant-trend/types";
import { fiveDay, money, netText, shortDate, upDown } from "../lib/ant-trend/view";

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
assert.deepEqual(behaviorFor("2026-11-27", market, "2026-11-27"), { side: "buy", sumEok: 1000, daysUsed: 5 });
// 주말(11-29)도 직전 5거래일을 쓴다
assert.deepEqual(behaviorFor("2026-11-29", market, "2026-11-29"), { side: "buy", sumEok: 1000, daysUsed: 5 });
// 11-26 기준 = 20~26일: 1200-2500+700+500-500 = -600 → 판다
assert.deepEqual(behaviorFor("2026-11-26", market, "2026-11-26"), { side: "sell", sumEok: -600, daysUsed: 5 });
// 거래일이 5일 안 되면 보류
assert.equal(behaviorFor("2026-11-24", market, "2026-11-24").side, null);
// 값이 빠진 날이 있으면 0으로 채우지 않고 보류
assert.equal(behaviorFor("2026-11-27", [...market.slice(0, 5), m("2026-11-27", null, 300)], "2026-11-27").side, null);

// 말 = 긍정 개수 vs 부정 개수, 빼기는 세지 않음 (2026-11-29 세 가지 분류로 바뀜)
assert.deepEqual(moodFor({ positive: 55, negative: 54, exclude: 50 }), { side: "bright", bright: 55, dark: 54 });
assert.deepEqual(moodFor({ positive: 50, negative: 60 }), { side: "dark", bright: 50, dark: 60 });
assert.equal(moodFor({ positive: 60, negative: 60 }).side, "even");
assert.equal(moodFor({ exclude: 10 }).side, null);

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

// ── 2026-12-27 점검에서 추가 ──
// 평일인데 그날 줄이 없고 수집도 확인되지 않았으면 전날까지의 합을 쓰지 않고 보류
const miss = market.filter((x) => x.date !== "2026-11-27").concat(m("2026-11-19", 1, 1));
assert.equal(behaviorFor("2026-11-27", miss, "2026-11-26").side, null);
// 수집이 그날까지 확인됐는데 줄이 없으면 휴장 → 직전 5거래일을 쓴다 (26일까지 = -600)
assert.deepEqual(behaviorFor("2026-11-27", miss, "2026-11-27"), { side: "sell", sumEok: -600, daysUsed: 5 });
// 받은 날의 전날까지만 확인된 것으로 본다 (당일 줄은 늦게 올라올 수 있다)
assert.equal(confirmedThrough(["2026-12-24T10:38:27Z"]), "2026-12-23"); // 19:38 KST
assert.equal(confirmedThrough(["2026-12-24T01:00:00Z"]), "2026-12-23"); // 10:00 KST
assert.equal(confirmedThrough(["2026-12-23T10:38:27Z", "2026-12-27T10:38:00Z"]), "2026-12-26"); // 일요일에 받음 → 25일(금)은 휴장 확정
// 댓글이 적으면 판정하지 않는다 (11-27 의 2대3)
assert.equal(moodFor({ positive: 2, negative: 3 }).side, null);
assert.equal(moodFor({ positive: 49, negative: 50 }).side, null);

// 글자 자르기: 이모지를 반으로 가르지 않고, 짝 잃은 반쪽과 NUL 을 지운다
assert.equal(cleanText("가나😀다", 3), "가나😀");
assert.equal(cleanText("가\u0000나\ud83d", 10), "가나");
assert.equal(/\p{Surrogate}/u.test("가나😀다".slice(0, 3)), true); // 예전 방식은 깨졌다

// 종토방 표본: 정해진 개수, 다시 돌려도 같은 글, 시간대에 고르게
const posts = Array.from({ length: 2400 }, (_, i) => ({
  id: `nv:005930:${400000000 + i}`, text: "t", publishedAt: "", kstDate: "", likeCount: i,
}));
const pick = samplePosts(posts, 300);
assert.equal(pick.length, 300);
assert.deepEqual(new Set(samplePosts([...posts].reverse(), 300).map((x) => x.id)), new Set(pick.map((x) => x.id)));
for (let q = 0; q < 4; q++) {
  const n = pick.filter((x) => Math.floor(x.likeCount / 600) === q).length; // 6시간씩, 기대 75개
  assert.ok(n > 45 && n < 105, `시간대 ${q}: ${n}개`);
}

// 화면 계산
const full = (date: string, close: number, chg: number, k: number | null, q: number | null): MarketDailyRow => ({
  date, kospi_close: close, kospi_chg_pct: chg, kosdaq_close: 1, kosdaq_chg_pct: 0, kospi_indiv_net_eok: k, kosdaq_indiv_net_eok: q,
  kospi_foreign_net_eok: null, kospi_inst_net_eok: null, kosdaq_foreign_net_eok: null, kosdaq_inst_net_eok: null,
});
const rows = [
  full("2026-12-17", 5153.66, 2.26, -4455, -1449),
  full("2026-12-18", 5150.48, -0.06, -2574, -1605),
  full("2026-12-21", 5290.34, 2.72, -8740, 144),
  full("2026-12-22", 5173.41, -2.21, 9833, 3072),
  full("2026-12-23", 5223.44, 0.97, -10044, 1042),
  full("2026-12-24", 5246.43, 0.44, -12012, 461),
];
const fd = fiveDay(rows)!;
assert.equal(fd.sum, -20423); // -4179 -8596 +12905 -9002 -11551
assert.equal(fd.kospi, -23537);
assert.equal(fd.kosdaq, 3114);
assert.equal(fd.kospiChgPct!.toFixed(2), "1.80"); // 5246.43 / 5153.66
assert.equal(fd.streak, 2);
assert.equal(fiveDay([...rows.slice(0, 5), full("2026-12-24", 1, 1, null, 1)]), null);
assert.deepEqual(upDown(rows), { days: 6, up: 4, upSold: 4, down: 2, downBought: 1 });
assert.equal(money(-20423), "2.0조 원");
assert.equal(money(8605), "8,605억 원");
assert.equal(netText(-20423), "2.0조 원 순매도");
assert.equal(shortDate("2026-12-24"), "12/24(목)");

console.log("개미 동향 판정 규칙: 모든 검증 통과");
