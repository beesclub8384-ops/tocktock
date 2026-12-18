/**
 * 내일 방향 예측 2단계 — 해외 묶음 내려받기 (Yahoo Finance, 기존 사이트가 쓰는 yahoo-finance2)
 *
 * 받는 것: S&P500(^GSPC), 나스닥(^IXIC), 필라델피아 반도체(^SOX), VIX(^VIX), 미국 10년 금리(^TNX, % 단위 수익률),
 *          원/달러(KRW=X, 1달러당 원), WTI 유가 선물(CL=F, 달러/배럴)
 * 기간: 2019-09-01 ~ 2025-12-31 (개발 구간 + 앞쪽 여유). 2026년(금고 기간)은 받지 않는다.
 * 저장: data/predict/overseas.json  { ticker: [{ date: "YYYY-MM-DD"(그 시장의 날짜), close, ts: 원래 시각(UTC) }] }
 * 실행: node scripts/predict/download-overseas.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import YahooFinance from "yahoo-finance2";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = join(ROOT, "data", "predict", "overseas.json");
const TICKERS = ["^GSPC", "^IXIC", "^SOX", "^VIX", "^TNX", "KRW=X", "CL=F"];
const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

const out = {};
for (const t of TICKERS) {
  const r = await yf.chart(t, { period1: "2019-09-01", period2: "2026-01-01", interval: "1d" });
  const tz = r.meta?.exchangeTimezoneName;
  const rows = [];
  for (const q of r.quotes) {
    if (q.close == null) continue;
    const ts = new Date(q.date);
    // 그 시장의 현지 날짜로 바꾼다 (미국 지수는 뉴욕 날짜)
    const local = new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(ts);
    if (local > "2025-12-31") continue;
    rows.push({ date: local, close: q.close, ts: ts.toISOString() });
  }
  out[t] = { timezone: tz, rows };
  console.log(t, tz, rows.length, rows[0]?.date, rows.at(-1)?.date);
}
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out));
