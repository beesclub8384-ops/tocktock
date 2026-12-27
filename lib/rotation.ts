/**
 * 순환매 점검 — 가격 수집·대조·저장.
 *
 * 수집 순서 (시리즈마다):
 *   1) 업종 ETF 를 네이버(siseJson)와 야후에서 함께 받는다. 각각 한 번씩 다시 시도한다.
 *   2) 네이버를 쓴다. 네이버가 안 되거나, 야후보다 마지막 날이 늦거나, 앞쪽이 잘려 있으면 같은 ETF 의 야후 값을 쓴다.
 *   3) 두 곳 모두 안 될 때만 대표 종목 한 개로 대신한다(있는 업종만).
 *   4) 네이버를 썼으면 야후와 날짜별로 대조해 결과를 남긴다(화면에 표시).
 *   5) 대표 종목의 당일 값은 야후 정규장 종가와 같을 때만 쓴다. 2026-09-14 부터 주식은 16~20시에도 거래돼
 *      저녁 가격이 섞일 수 있어서다(ETF 는 저녁 거래 대상이 아니다).
 *
 * 날짜·시간: 모든 날짜는 KST 'YYYY-MM-DD'. 장 마감(15:30) 뒤 여유를 두어 15:40 전에는
 * 당일 값을 버린다 — 장중 값을 종가처럼 쓰지 않기 위해서다.
 *
 * 조용한 실패 방지:
 *   - 코스피·기준 업종(반도체)을 못 받으면 저장하지 않고 오류를 던진다(이전 저장값 유지).
 *   - 기준일이 오늘에서 10일 넘게 떨어져 있으면 저장하지 않는다.
 *   - 시리즈의 마지막 날짜가 기준일보다 하루라도 뒤처지면 "갱신 지연"을 표시하고, 없는 날은 채우지 않고 빈칸으로 둔다.
 *   - 새 결과가 저장값보다 뒤로 가거나 나빠지면 저장하지 않는다(shouldReplace).
 *
 * 계산 규칙은 lib/rotation-core.ts, 검증은 scripts/verify-rotation.mjs.
 */
import YahooFinance from "yahoo-finance2";
import { redis } from "@/lib/redis";
import {
  buildSinceChart,
  closedThrough,
  computeExtras,
  computeRotation,
  crossCheck,
  dedupeSorted,
  impossibleJumps,
  kstDate,
  missingDays,
  parseSiseJson,
  shouldReplace,
  toCoreInput,
  type CheckStatus,
  type CrossCheckResult,
  type DailyPoint,
  type Extras,
  type RotationResult,
  type SinceChart,
} from "@/lib/rotation-core";

export { kstDate };
export type { CheckStatus };

export const ROTATION_KEY = "rotation:data";
// 저장 형식·대조 기준이 바뀌면 올린다 → 이전 저장값을 무시하고 새로 만든다 (6: 3개월·1년 최고, 대조 규칙 강화)
export const ROTATION_VERSION = 6;
const LOCK_KEY = "rotation:lock";

/**
 * 긴 흐름 차트의 출발선(0%). 날짜를 고정한다 — 매일 움직이면 볼 때마다 숫자가 달라지기 때문이다.
 *
 * 고른 기준 (2026-11-27 사용자와 정함): "불장이 오기 전, 시장이 가장 조용했던 때".
 * 조용함은 세 숫자로 봤다 — 거래대금, 하루 등락 크기, 예탁금.
 *  - 거래대금(코스피+코스닥 일평균, 한국거래소): 2024-07 19.5조원 → 09 16.7조원 → 10 15.8조원.
 *    11월 17.7조원, 12월 15.3조원(계엄 급락 포함), 2025-01 16.6조원, 02(1~14일) 21.1조원으로 깨어남.
 *  - 예탁금(금융투자협회): 2024-10-30 에 49.6조원 — 그해 1월 26일 이후 최저.
 *  - 하루 등락 크기(일간 등락률 표준편차, 일별 종가로 직접 계산): 2024-09~2025-02 의 20거래일 구간 가운데
 *    2024-10-02~10-31 이 코스피 0.86%·코스닥 1.11% 로 두 지수 평균이 가장 낮았다.
 * 세 숫자를 함께 보면 조용했던 달이 2024년 10월이라(거래대금만 보면 12월이 더 적고, 등락만 보면 2024년 6월이 더 작다) 그 달의 마지막 거래일을 출발선으로 삼았다.
 *
 * 견줘 본 다른 날: 2024-12-30(2024년 마지막 거래일 — 12월 하순~1월도 등락은 0.85% 로 조용했지만
 * 계엄 급락 뒤이고, 조선 ETF 가 11~12월에 이미 28% 오른 구간이 잘린다), 2025-05(대체거래소를 합치면
 * 거래대금 20.5조원으로 덜 조용했다).
 *
 * 바꿀 때는 근거 숫자를 다시 확인하고 화면(app/sector-flow/page.tsx)의 설명도 같이 고친다.
 */
export const FLOW_BASE_DATE = "2024-10-31";

const yf = new YahooFinance({ suppressNotices: ["yahooSurvey", "ripHistorical"] });

const NAVER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  Accept: "*/*",
  "Accept-Language": "ko-KR,ko;q=0.9",
};

export type InstrumentKind = "지수" | "ETF" | "종목";

interface Candidate {
  /** 네이버 siseJson symbol (종목코드 6자리 또는 KOSPI·KOSDAQ) */
  naver: string;
  /** 야후 심볼 */
  yahoo: string;
  name: string;
  kind: InstrumentKind;
}

/** 업종 묶음 — 화면에서 표를 이 순서로 나눠 보여 준다 */
export const SECTOR_CATEGORIES = ["지수", "기술·성장", "산업재", "금융", "소비·콘텐츠"] as const;
export type SectorCategory = (typeof SECTOR_CATEGORIES)[number];

export interface SeriesConfig {
  key: string;
  /** 화면에 쓰는 업종 이름 */
  label: string;
  group: "지수" | "업종";
  category: SectorCategory;
  candidates: Candidate[];
  /** ETF 구성 때문에 오해하기 쉬운 점 (화면에 그대로 나온다) */
  caution?: string;
}

const etf = (code: string, name: string): Candidate => ({ naver: code, yahoo: `${code}.KS`, name, kind: "ETF" });
/** 대표 종목. 코스닥 종목은 야후 심볼 끝이 .KQ 라 market 으로 구분한다 */
const stock = (code: string, name: string, market: "KS" | "KQ" = "KS"): Candidate => ({
  naver: code,
  yahoo: `${code}.${market}`,
  name,
  kind: "종목",
});

/**
 * 시리즈 목록. 업종은 대표 ETF 가격으로 본다(업종지수가 아니다).
 * ETF 를 먼저 받고, 안 되면 대표 종목 한 개로 대신한다(후보가 둘인 업종).
 * ETF 코드는 2026-11-27 에 운용사 공지·ETF 정보 사이트로 이름을 확인했다.
 *
 * 업종 고르는 기준 (2026-11-27 사용자와 정함):
 *  1) 최근 3년 사이 한 번이라도 주도 업종으로 꼽혔던 업종은 넣는다 (원전·운송·로봇 추가)
 *  2) 시가총액이 큰 업종은 빠짐없이 넣는다 (인터넷·통신, 철강, 화학 추가)
 *  3) 휴대폰에서 읽을 수 있게 업종은 20개 안팎으로 둔다
 */
export const ROTATION_SERIES: SeriesConfig[] = [
  { key: "kospi", label: "코스피", group: "지수", category: "지수", candidates: [{ naver: "KOSPI", yahoo: "^KS11", name: "코스피 지수", kind: "지수" }] },
  { key: "kosdaq", label: "코스닥", group: "지수", category: "지수", candidates: [{ naver: "KOSDAQ", yahoo: "^KQ11", name: "코스닥 지수", kind: "지수" }] },
  // 기술·성장
  { key: "semi", label: "반도체", group: "업종", category: "기술·성장", candidates: [etf("091160", "KODEX 반도체")] },
  { key: "battery", label: "2차전지", group: "업종", category: "기술·성장", candidates: [etf("305720", "KODEX 2차전지산업")] },
  { key: "power", label: "전력기기", group: "업종", category: "기술·성장", candidates: [etf("487240", "KODEX AI전력핵심설비")] },
  { key: "nuclear", label: "원전", group: "업종", category: "기술·성장", candidates: [etf("434730", "HANARO 원자력iSelect"), stock("034020", "두산에너빌리티")], caution: "이 ETF에는 전력기기 회사도 많이 담겨 있습니다. 그래서 전력기기와 비슷하게 움직입니다." },
  { key: "robot", label: "로봇", group: "업종", category: "기술·성장", candidates: [etf("445290", "KODEX 로봇액티브"), stock("277810", "레인보우로보틱스", "KQ")], caution: "이 ETF에는 삼성전자·LG전자·네이버 같은 큰 회사도 담겨 있습니다." },
  { key: "internet", label: "인터넷·통신", group: "업종", category: "기술·성장", candidates: [etf("315270", "TIGER 200커뮤니케이션서비스"), stock("035420", "NAVER")] },
  { key: "bio", label: "바이오", group: "업종", category: "기술·성장", candidates: [etf("244580", "KODEX 바이오"), stock("068270", "셀트리온")] },
  // 산업재
  { key: "ship", label: "조선", group: "업종", category: "산업재", candidates: [etf("466920", "SOL 조선TOP3플러스")], caution: "이 ETF는 큰 조선사 세 곳의 비중이 높습니다." },
  { key: "defense", label: "방산", group: "업종", category: "산업재", candidates: [etf("463250", "TIGER K방산&우주")] },
  { key: "build", label: "건설", group: "업종", category: "산업재", candidates: [etf("117700", "KODEX 건설")] },
  { key: "transport", label: "운송", group: "업종", category: "산업재", candidates: [etf("140710", "KODEX 운송"), stock("011200", "HMM")] },
  { key: "auto", label: "자동차", group: "업종", category: "산업재", candidates: [etf("091180", "KODEX 자동차"), stock("005380", "현대차")] },
  { key: "steel", label: "철강", group: "업종", category: "산업재", candidates: [etf("117680", "KODEX 철강"), stock("005490", "POSCO홀딩스")] },
  { key: "chem", label: "화학·정유", group: "업종", category: "산업재", candidates: [etf("117460", "KODEX 에너지화학"), stock("051910", "LG화학")] },
  // 금융
  { key: "bank", label: "은행", group: "업종", category: "금융", candidates: [etf("091170", "KODEX 은행"), stock("105560", "KB금융")] },
  { key: "broker", label: "증권", group: "업종", category: "금융", candidates: [etf("102970", "KODEX 증권")] },
  { key: "insure", label: "보험", group: "업종", category: "금융", candidates: [etf("140700", "KODEX 보험")] },
  // 소비·콘텐츠
  { key: "beauty", label: "화장품", group: "업종", category: "소비·콘텐츠", candidates: [etf("228790", "TIGER 화장품"), stock("278470", "에이피알")] },
  { key: "ent", label: "엔터", group: "업종", category: "소비·콘텐츠", candidates: [etf("475050", "ACE KPOP포커스"), stock("352820", "하이브")], caution: "이 ETF는 큰 기획사 네 곳의 비중이 대부분입니다." },
  { key: "staples", label: "필수소비재", group: "업종", category: "소비·콘텐츠", candidates: [etf("266410", "KODEX 필수소비재"), stock("033780", "KT&G")], caution: "이 ETF에는 화장품 회사도 여럿 담겨 있습니다. 그래서 화장품과 비슷하게 움직일 때가 많습니다." },
];

export const ROTATION_BASE_KEY = "semi";
export const ROTATION_MARKET_KEY = "kospi";
export const ROTATION_TARGET_KEYS = ["ship", "defense"];

export interface InstrumentInfo {
  key: string;
  label: string;
  group: "지수" | "업종";
  category: SectorCategory;
  kind: InstrumentKind;
  /** 실제로 받은 상품·종목 이름 */
  name: string;
  code: string;
  /** 실제로 쓴 출처 */
  source: "네이버" | "야후";
  /** ETF 를 못 받아 대표 종목으로 대신했나 */
  fallback: boolean;
  firstDate: string;
  lastDate: string;
  /** 마지막 날짜가 기준일보다 하루라도 뒤처졌나 */
  stale: boolean;
  /** 최근 8주 안에서 거래일인데 값이 없는 날 */
  missing: string[];
  /** 하루 ±30% 를 넘게 움직인 날 (자료 오류 의심. 지수는 보지 않는다) */
  jumps: string[];
  caution: string | null;
  check: CrossCheckResult;
}

export interface RotationSnapshot {
  version: number;
  /** 계산한 시각 (ISO, UTC) */
  builtAt: string;
  asOf: string;
  result: RotationResult;
  instruments: InstrumentInfo[];
  /** 출발선(FLOW_BASE_DATE)부터의 긴 흐름. 출발선 자료를 못 받았으면 base = null */
  since: SinceChart;
  extras: Extras;
  /** 어느 출처에서도 받지 못해 화면에서 빠진 업종 이름 */
  dropped: string[];
  /** 코스피 지수만 늦게 들어와 기준일이 업종 자료보다 앞날인가 */
  marketLate: boolean;
  /** 문제 개수 — 저장값을 바꿔도 되는지 판단할 때 쓴다 */
  problems: number;
  /** 수집 중 생긴 문제. 화면에 나오므로 쉬운 말로만 적고, 원문 오류는 로그로 보낸다 */
  notes: string[];
}

/* ───────────────────────── 수집 ───────────────────────── */

const HISTORY_DAYS = 1160; // 약 38개월 (36개 월말 + 여유)
const BASE_MARGIN_DAYS = 14; // 출발선 앞으로 더 받는 날 수 (출발선 당일 종가를 확실히 포함하려고)
const MIN_ROWS = 40;
const NAVER_TIMEOUT_MS = 8_000;
const YAHOO_TIMEOUT_MS = 8_000;
/** 수집을 시작하고 이 시간이 지나면 새 요청을 보내지 않는다 (화면에서 수집할 때 한도가 60초다) */
const BUDGET_MS = 40_000;
/** 야후보다 이만큼 넘게 짧으면 네이버 자료가 잘린 것으로 본다 */
const SHORT_ROWS = 10;

function ymd(d: string): string {
  return d.replace(/-/g, "");
}

export async function fetchNaver(symbol: string, start: string, end: string): Promise<DailyPoint[]> {
  const url = `https://api.finance.naver.com/siseJson.naver?symbol=${encodeURIComponent(symbol)}&requestType=1&startTime=${ymd(start)}&endTime=${ymd(end)}&timeframe=day`;
  const res = await fetch(url, { headers: NAVER_HEADERS, signal: AbortSignal.timeout(NAVER_TIMEOUT_MS), cache: "no-store" });
  if (!res.ok) throw new Error(`네이버 ${symbol} HTTP ${res.status}`);
  return parseSiseJson(await res.text());
}

/**
 * 야후 일봉.
 *  adjusted=true  → 분배금·배당을 반영한 수정종가(adjclose). 네이버 siseJson 과 같은 기준이라 대조에 쓴다.
 *  adjusted=false → 거래소 종가 그대로(close).
 *
 * ⚠ 2026-11-27 미리보기 배포에서 확인: 네이버 siseJson 의 ETF 종가는 분배금을 반영한 수정주가다.
 *   (KODEX 보험: 네이버가 야후 close 와 최대 12.90% 달랐고, 야후 adjclose 와 close 의 차이도 2023-12 기준 12.9%)
 *   그래서 대조는 야후 adjclose 와 해야 한다. close 와 비교하면 분배금이 있는 ETF 는 전부 "불일치"가 된다.
 */
async function fetchYahoo(symbol: string, start: string, adjusted: boolean): Promise<DailyPoint[]> {
  const r = (await yf.chart(symbol, { period1: new Date(`${start}T00:00:00Z`), interval: "1d" }, {
    // 기다림만 끊으면 멈춘 요청이 라이브러리의 동시 요청 자리(4개)를 계속 차지한다 → 요청 자체를 끊는다
    fetchOptions: { signal: AbortSignal.timeout(YAHOO_TIMEOUT_MS) },
  })) as {
    quotes?: { date: Date; close: number | null; adjclose?: number | null }[];
  };
  const out: DailyPoint[] = [];
  for (const q of r.quotes ?? []) {
    const v = adjusted ? (q.adjclose ?? q.close) : q.close;
    if (v === null || v === undefined || !Number.isFinite(v) || v <= 0) continue;
    // 야후의 한국 일봉 시각은 장 시작(KST 09:00 = UTC 00:00). KST 날짜로 바꾼다.
    out.push({ date: kstDate(new Date(q.date)), close: v });
  }
  return dedupeSorted(out);
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} 응답 없음 (${ms / 1000}초)`)), ms);
  });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

/** 실패하거나 행이 모자라면 한 번 더 받는다(시간 초과는 다시 하지 않는다). 원문 오류는 로그에만 남긴다 */
async function fetchTwice(what: string, deadline: number, fn: () => Promise<DailyPoint[]>): Promise<DailyPoint[]> {
  for (let n = 1; n <= 2; n++) {
    if (Date.now() > deadline) {
      console.warn(`[rotation] ${what}: 수집 시간이 다 돼 받지 않음`);
      return [];
    }
    const t0 = Date.now();
    try {
      const pts = await fn();
      if (pts.length >= MIN_ROWS) return pts;
      console.warn(`[rotation] ${what}: ${pts.length}행뿐 (${n}번째)`);
    } catch (e) {
      console.warn(`[rotation] ${what}: ${e instanceof Error ? e.message : String(e)} (${n}번째)`);
      if (Date.now() - t0 >= NAVER_TIMEOUT_MS - 500) return [];
    }
    if (n === 1) await new Promise((r) => setTimeout(r, 400));
  }
  return [];
}

interface Fetched {
  cfg: SeriesConfig;
  cand: Candidate;
  candIdx: number;
  source: "네이버" | "야후";
  pts: DailyPoint[];
  other: DailyPoint[];
}

const lastOf = (pts: DailyPoint[]): string => (pts.length ? pts[pts.length - 1].date : "");

async function fetchSeries(cfg: SeriesConfig, start: string, limit: string, deadline: number, notes: string[]): Promise<Fetched | null> {
  // 두 출처를 같은 기간으로 맞춘다
  const clip = (pts: DailyPoint[]) => pts.filter((p) => p.date >= start && p.date <= limit);
  for (let i = 0; i < cfg.candidates.length; i++) {
    const c = cfg.candidates[i];
    const [n0, y] = await Promise.all([
      fetchTwice(`네이버 ${c.name}`, deadline, () => fetchNaver(c.naver, start, limit)).then(clip),
      // 네이버와 같은 기준(분배금 반영)으로 맞추려고 수정종가를 쓴다
      fetchTwice(`야후 ${c.name}`, deadline, () => withTimeout(fetchYahoo(c.yahoo, start, true), YAHOO_TIMEOUT_MS + 1_000, `야후 ${c.yahoo}`)).then(clip),
    ]);
    let n = n0;
    let evening = false;
    // 대표 종목의 마지막 날: 저녁 거래(16~20시) 가격이 섞이지 않았는지 야후 정규장 종가로 확인한다
    if (c.kind === "종목" && n.length > 0) {
      const last = n[n.length - 1];
      const same = y.find((p) => p.date === last.date);
      if (!same || Math.abs(last.close / same.close - 1) > 0.001) {
        n = n.slice(0, -1);
        evening = true;
      }
    }
    const naverOk = n.length >= MIN_ROWS;
    const yahooOk = y.length >= MIN_ROWS;
    const naverBehind = yahooOk && lastOf(n) < lastOf(y);
    const naverShort = yahooOk && n.length < y.length - SHORT_ROWS;
    if (naverOk && !naverBehind && !naverShort) {
      if (evening) notes.push(`${cfg.label}: ${c.name}의 마지막 날 값은 정규장 종가인지 확인되지 않아 쓰지 않았습니다`);
      if (!yahooOk) notes.push(`${cfg.label}: 야후 자료를 받지 못해 대조하지 못했습니다`);
      return { cfg, cand: c, candIdx: i, source: "네이버", pts: n, other: y };
    }
    if (yahooOk) {
      const why = !naverOk ? "네이버 자료를 받지 못해" : evening ? "네이버 값에 저녁 거래 가격이 섞였을 수 있어" : naverBehind ? "네이버 자료가 하루 이상 늦어" : "네이버 자료의 앞부분이 빠져 있어";
      notes.push(`${cfg.label}: ${why} 야후 자료를 썼습니다`);
      return { cfg, cand: c, candIdx: i, source: "야후", pts: y, other: n };
    }
    notes.push(`${cfg.label}: ${c.name} 자료를 네이버와 야후 모두에서 받지 못했습니다`);
  }
  return null;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/** 가격을 받아 계산한다. 저장은 하지 않는다. */
export async function buildRotationSnapshot(now: Date = new Date()): Promise<RotationSnapshot> {
  const limit = closedThrough(now);
  const byHistory = new Date(Date.parse(`${limit}T00:00:00Z`) - HISTORY_DAYS * 86400000).toISOString().slice(0, 10);
  const byBase = new Date(Date.parse(`${FLOW_BASE_DATE}T00:00:00Z`) - BASE_MARGIN_DAYS * 86400000).toISOString().slice(0, 10);
  // 출발선은 고정이라 시간이 지나면 38개월 밖으로 밀려난다 — 그때도 출발선까지는 항상 받는다
  const start = byHistory < byBase ? byHistory : byBase;
  const notes: string[] = [];

  const deadline = Date.now() + BUDGET_MS;
  const fetched = await mapLimit(ROTATION_SERIES, 6, (cfg) => fetchSeries(cfg, start, limit, deadline, notes));
  const ok = fetched.filter((f): f is Fetched => f !== null);
  const byKey = new Map(ok.map((f) => [f.cfg.key, f]));

  const market = byKey.get(ROTATION_MARKET_KEY);
  const base = byKey.get(ROTATION_BASE_KEY);
  if (!market) throw new Error("코스피 지수를 받지 못했습니다 — 저장하지 않음");
  if (market.pts[0].date > FLOW_BASE_DATE) throw new Error(`코스피 자료가 출발선(${FLOW_BASE_DATE})까지 닿지 않습니다 — 저장하지 않음`);
  if (!base || base.pts.length < 250) throw new Error("기준 업종(반도체) 자료가 부족합니다 — 저장하지 않음");

  const asOf = market.pts[market.pts.length - 1].date;
  if (daysBetween(asOf, kstDate(now)) > 10) throw new Error(`기준일(${asOf})이 너무 오래됐습니다 — 저장하지 않음`);

  const dropped = ROTATION_SERIES.filter((cfg) => !byKey.has(cfg.key)).map((cfg) => cfg.label);
  // 업종이 이만큼 빠지면 순위와 "업종 N개" 가 뜻을 잃는다 — 이전 저장값을 두는 편이 낫다
  if (dropped.length > 5) throw new Error(`업종 ${dropped.length}개를 받지 못했습니다 — 저장하지 않음`);

  const series: Record<string, DailyPoint[]> = {};
  for (const f of ok) series[f.cfg.key] = f.pts;
  const input = toCoreInput(series, ROTATION_MARKET_KEY, asOf);
  const order = ROTATION_SERIES.filter((c) => byKey.has(c.key)).map((c) => c.key);
  const result = computeRotation(input, {
    baseKey: ROTATION_BASE_KEY,
    marketKey: ROTATION_MARKET_KEY,
    targetKeys: ROTATION_TARGET_KEYS.filter((k) => byKey.has(k)),
    indexKeys: ROTATION_SERIES.filter((c) => c.group === "지수").map((c) => c.key),
    order,
  });

  // ── 출발선부터의 긴 흐름 ──
  const since = buildSinceChart(series, ROTATION_MARKET_KEY, FLOW_BASE_DATE, asOf, order);
  if (since.base === null) {
    notes.push(`출발선(${FLOW_BASE_DATE}) 자료를 받지 못해 긴 흐름 차트를 뺐습니다`);
  } else {
    if (since.base !== FLOW_BASE_DATE) notes.push(`출발선 ${FLOW_BASE_DATE} 이 거래일이 아니어서 ${since.base} 종가를 0% 로 삼았습니다`);
    for (const s of since.series) {
      if (s.values[0] !== null) continue;
      const f = byKey.get(s.key);
      if (f) notes.push(`${f.cfg.label}: 출발선(${since.base}) 뒤에 자료가 시작돼(${f.pts[0].date}) 긴 흐름 차트에서 빠집니다`);
    }
  }

  // 화면에 "최근 8주 안"으로 표시하므로 8주 창의 기준점부터 센다 (60거래일 전체가 아님)
  const recentFrom = result.windowBase ?? input.days[0];
  const calendar = market.pts.map((p) => p.date).filter((d) => d <= asOf);
  const instruments: InstrumentInfo[] = ok.map((f) => {
    const lastDate = lastOf(f.pts);
    return {
      key: f.cfg.key,
      label: f.cfg.label,
      group: f.cfg.group,
      category: f.cfg.category,
      kind: f.cand.kind,
      name: f.cand.name,
      code: f.cand.naver,
      source: f.source,
      fallback: f.candIdx > 0,
      firstDate: f.pts[0].date,
      lastDate,
      stale: lastDate < asOf,
      missing: missingDays(calendar, f.pts, recentFrom),
      jumps: f.cand.kind === "지수" ? [] : impossibleJumps(f.pts),
      caution: f.candIdx > 0 ? null : (f.cfg.caution ?? null),
      check: crossCheck(f.pts, f.other, recentFrom),
    };
  });
  // 업종에는 더 새로운 날이 있는데 코스피만 늦으면 화면 전체가 하루 전에 머문다
  const marketLate = ok.some((f) => lastOf(f.pts) > asOf);
  if (marketLate) console.warn(`[rotation] 코스피 자료가 ${asOf} 에 멈춰 그날을 기준으로 계산했습니다`);
  const problems =
    (marketLate ? 5 : 0) +
    dropped.length * 3 +
    instruments.filter((i) => i.stale).length * 2 +
    instruments.filter((i) => i.fallback).length * 2 +
    instruments.filter((i) => i.check.status === "불일치").length * 2 +
    instruments.filter((i) => i.check.status === "대조 못 함" || !i.check.lastChecked).length +
    instruments.filter((i) => i.missing.length > 0 || i.jumps.length > 0).length;

  return {
    version: ROTATION_VERSION,
    builtAt: now.toISOString(),
    asOf,
    result,
    instruments,
    since,
    extras: computeExtras(series, ROTATION_MARKET_KEY, asOf),
    dropped,
    marketLate,
    problems,
    notes,
  };
}

/** 저장 형식이 화면이 기대하는 모양인가 — 어긋난 값 때문에 페이지 전체가 죽지 않게 한다 */
export function isUsableSnapshot(d: unknown): d is RotationSnapshot {
  const s = d as Partial<RotationSnapshot> | null | undefined;
  if (!s || typeof s !== "object" || s.version !== ROTATION_VERSION) return false;
  const r = s.result;
  return (
    typeof s.asOf === "string" &&
    typeof s.builtAt === "string" &&
    Array.isArray(s.instruments) &&
    s.instruments.every((i) => typeof i?.key === "string" && !!i.check && Array.isArray(i.missing) && Array.isArray(i.jumps)) &&
    Array.isArray(s.notes) &&
    Array.isArray(s.dropped) &&
    !!s.extras?.byKey &&
    !!s.since &&
    Array.isArray(s.since.labels) &&
    Array.isArray(s.since.series) &&
    !!r &&
    Array.isArray(r.months) &&
    Array.isArray(r.weeks) &&
    r.weeks.length > 0 &&
    Array.isArray(r.verdicts) &&
    Array.isArray(r.chart8w?.labels) &&
    Array.isArray(r.chart8w?.series) &&
    Array.isArray(r.rows) &&
    r.rows.length > 0 &&
    r.rows.every((x) => Array.isArray(x.weekly) && Array.isArray(x.monthlyRet))
  );
}

export async function getRotationSnapshot(): Promise<RotationSnapshot | null> {
  // 화면 확인용: ROTATION_LOCAL_FILE=결과.json npm run dev (Vercel 에서는 무시한다)
  if (process.env.ROTATION_LOCAL_FILE && !process.env.VERCEL) {
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(process.env.ROTATION_LOCAL_FILE, "utf8")) as RotationSnapshot;
  }
  // Upstash 자동 역직렬화 — JSON.parse 금지
  const data = await redis.get<unknown>(ROTATION_KEY);
  return isUsableSnapshot(data) ? data : null;
}

/** 저장한다. 이전 저장값보다 뒤로 가거나 나빠지면 저장하지 않고 false 를 돌려준다 */
export async function saveRotationSnapshot(snap: RotationSnapshot): Promise<boolean> {
  const prev = await getRotationSnapshot();
  if (!shouldReplace(prev, snap)) return false;
  // Upstash 자동 직렬화 — JSON.stringify 금지
  await redis.set(ROTATION_KEY, snap);
  return true;
}

/**
 * 저장값이 없을 때(첫 배포, 저장 형식 변경 직후) 화면에서 한 번만 수집한다.
 * 여러 명이 동시에 열어도 자물쇠를 잡은 한 명만 수집하고 나머지는 null 을 받는다.
 */
export async function buildOnce(): Promise<RotationSnapshot | null> {
  const got = await redis.set(LOCK_KEY, new Date().toISOString(), { nx: true, ex: 120 });
  if (got !== "OK") return null;
  const snap = await buildRotationSnapshot();
  await saveRotationSnapshot(snap);
  return snap;
}
