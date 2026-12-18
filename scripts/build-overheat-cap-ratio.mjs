/**
 * 빚투 과열지수 예비 계산(지수 종가 근사)용 "지수 1포인트당 시가총액" 표 만들기
 *
 * 왜 필요한가 (2026-12-18):
 *   /api/credit-overheat 는 시가총액 API 가 실패하면 "코스피 지수 + 코스닥 지수" 로 시가총액을 어림한다.
 *   예전 배수(15,390,000)는 단위가 맞지 않아 결과가 늘 0 이었다.
 *   실제 "시가총액(억원) ÷ (코스피 지수 + 코스닥 지수)" 는 2001년 약 2,000 → 2026년 약 7,900 으로 크게 변한다.
 *   그래서 고정 배수 대신 월별 값(그 달 한가운데 값)을 표로 저장해 쓴다.
 *
 * 출처: 시가총액 = data/freesis-market-cap.csv(2001~2021-11, 억원) + 공공데이터포털 지수시세 V3(2020~, 원 → 억원)
 *       지수 = Yahoo Finance ^KS11, ^KQ11 종가
 * 결과: data/overheat-cap-per-index-point.json  { "YYYY-MM": 억원/포인트 }
 * 실행: node scripts/build-overheat-cap-ratio.mjs   (DATA_GO_KR_API_KEY 가 .env.local 또는 .env.vercel.local 에 있어야 함)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import YahooFinance from "yahoo-finance2";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const f of [".env.local", ".env.vercel.local"]) {
  try {
    for (const line of readFileSync(join(ROOT, f), "utf-8").split("\n")) {
      const m = line.trim().match(/^([A-Z0-9_]+)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, "");
    }
  } catch {
    // 파일이 없으면 넘어간다
  }
}
const key = process.env.DATA_GO_KR_API_KEY;
if (!key) throw new Error("DATA_GO_KR_API_KEY 가 없습니다");

const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
async function indexClose(sym) {
  const r = await yf.chart(sym, { period1: "2001-01-02", interval: "1d" });
  const m = new Map();
  for (const q of r.quotes) if (q.close != null) m.set(new Date(q.date).toISOString().slice(0, 10), q.close);
  return m;
}
const [ks, kq] = await Promise.all([indexClose("^KS11"), indexClose("^KQ11")]);

const capEok = new Map(); // 날짜 → 코스피+코스닥 시가총액 (억원)
for (const l of readFileSync(join(ROOT, "data", "freesis-market-cap.csv"), "utf-8").trim().split("\n").slice(1)) {
  const [d, a, b] = l.split(",");
  capEok.set(d, Number(a) + Number(b));
}
const api = {};
for (const nm of ["코스피", "코스닥"]) {
  const u = new URL("https://apis.data.go.kr/1160100/GetMarketIndexInfoService_V3/getStockMarketIndex_V3");
  u.searchParams.set("serviceKey", key);
  u.searchParams.set("resultType", "json");
  u.searchParams.set("numOfRows", "5000");
  u.searchParams.set("beginBasDt", "20200101");
  u.searchParams.set("idxNm", nm);
  const j = await (await fetch(u)).json();
  if (j.response?.header?.resultCode !== "00") throw new Error(`${nm} 지수시세 응답 오류`);
  api[nm] = new Map(j.response.body.items.item.map((it) => [
    `${it.basDt.slice(0, 4)}-${it.basDt.slice(4, 6)}-${it.basDt.slice(6)}`,
    Number(it.lstgMrktTotAmt) / 1e8, // 원 → 억원
  ]));
}
for (const [d, v] of api["코스피"]) if (api["코스닥"].has(d)) capEok.set(d, v + api["코스닥"].get(d));

const byMonth = {};
for (const [d, c] of capEok) {
  if (!ks.has(d) || !kq.has(d)) continue;
  (byMonth[d.slice(0, 7)] ??= []).push(c / (ks.get(d) + kq.get(d)));
}
const table = {};
for (const m of Object.keys(byMonth).sort()) {
  const a = byMonth[m].sort((x, y) => x - y);
  table[m] = Math.round(a[a.length >> 1]);
}
writeFileSync(join(ROOT, "data", "overheat-cap-per-index-point.json"), JSON.stringify(table, null, 0) + "\n");
console.log(`월 ${Object.keys(table).length}개 저장 (${Object.keys(table)[0]} ~ ${Object.keys(table).at(-1)})`);
