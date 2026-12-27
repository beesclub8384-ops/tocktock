import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { unstable_cache } from "next/cache";
import YahooFinance from "yahoo-finance2";
import { fetchCreditBalanceData, fetchFreeSISRecentData } from "@/lib/fetch-credit-balance";
import { fetchMarketCap } from "@/lib/fetch-market-index";
import type { CreditPageData } from "@/lib/types/credit-balance";

/**
 * 빚투(/credit) 화면 자료를 한곳에서 모은다.
 *
 * 2026-12-27: 예전에는 API 3개가 저마다 자료를 모았고, 일부가 비어도 200 을 주거나
 * 오류 응답까지 1시간 저장됐다. 이제 (1) 자료가 끊기거나 낡으면 오류로 처리하고
 * (2) 온전한 결과만 저장한다.
 */
export const CREDIT_CACHE_TAG = "credit-page";

/** 마지막 자료가 이보다 오래되면 자료가 끊긴 것으로 본다 (가장 긴 명절 연휴 + 공표 지연보다 길게) */
const MAX_AGE_DAYS = 16;
const RATIO_START = "2001-01-02";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

type LoanRow = CreditPageData["loans"][number];

/**
 * 공공데이터포털에 빠져 있는 거래일 7일 — FreeSIS(신용공여 잔고 추이)에서 직접 확인해 넣었다(2026-12-27).
 * 단위: 백만원 [날짜, 전체, 코스피, 코스닥]
 */
const MISSING_DAYS: LoanRow[] = [
  ["2022-01-25", 22798985, 11964333, 10834652],
  ["2022-01-26", 22523668, 11806290, 10717378],
  ["2022-01-27", 22004783, 11564647, 10440136],
  ["2022-10-06", 16564059, 8915468, 7648591],
  ["2022-10-07", 16690982, 8973900, 7717082],
  ["2022-10-11", 16630623, 8927146, 7703477],
  ["2022-10-12", 16628151, 8907220, 7720931],
];

/** 백만원 → 억원 */
const toEok = (million: number) => Math.round(million / 100);

async function readCsv(name: "freesis-credit-balance.csv" | "freesis-market-cap.csv"): Promise<string[][]> {
  const raw = await readFile(join(process.cwd(), "data", name), "utf-8");
  return raw.trim().split(/\r?\n/).slice(1).map((line) => line.split(","));
}

/** 신용융자: FreeSIS CSV(1998-07 ~ 2021-11-08) + 공공데이터포털(2021-11-09 ~) + FreeSIS 최근분 */
async function loadLoans(): Promise<LoanRow[]> {
  const [csv, portal, recent] = await Promise.all([
    readCsv("freesis-credit-balance.csv"),
    fetchCreditBalanceData({ beginBasDt: "20211101", numOfRows: 1200, fresh: true }),
    fetchFreeSISRecentData(14, 10000, true).catch((e) => {
      console.warn("[credit] FreeSIS 최근 자료 실패(공공데이터포털만 사용):", e);
      return [];
    }),
  ]);

  const map = new Map<string, LoanRow>();
  for (const [date, total, kospi, kosdaq] of csv) {
    map.set(date, [date, toEok(Number(total)), toEok(Number(kospi)), toEok(Number(kosdaq))]);
  }
  for (const [date, total, kospi, kosdaq] of MISSING_DAYS) {
    map.set(date, [date, toEok(total), toEok(kospi), toEok(kosdaq)]);
  }
  // FreeSIS 최근분을 먼저 넣고 공공데이터포털 값으로 덮는다. 빈 칸(0)이 있는 날은 쓰지 않는다
  for (const r of [...recent, ...portal]) {
    if (r.totalLoan > 0 && r.kospiLoan > 0 && r.kosdaqLoan > 0) {
      map.set(r.date, [r.date, r.totalLoan, r.kospiLoan, r.kosdaqLoan]);
    }
  }
  const rows = [...map.values()].sort((a, b) => a[0].localeCompare(b[0]));
  assertRecent("신용융자", rows[rows.length - 1][0]);
  return rows;
}

/** 코스피+코스닥 시가총액(억원): FreeSIS CSV(2001 ~ 2021-11-08) + 공공데이터포털(2020 ~) */
async function loadMarketCap(): Promise<Map<string, number>> {
  const [csv, kospi, kosdaq] = await Promise.all([
    readCsv("freesis-market-cap.csv"),
    fetchMarketCap("코스피", { beginBasDt: "20200101", numOfRows: 2000, fresh: true }),
    fetchMarketCap("코스닥", { beginBasDt: "20200101", numOfRows: 2000, fresh: true }),
  ]);
  const map = new Map<string, number>();
  for (const [date, kp, kq] of csv) {
    if (Number(kp) > 0 && Number(kq) > 0) map.set(date, Number(kp) + Number(kq));
  }
  const kosdaqByDate = new Map(kosdaq.map((d) => [d.date, d.marketCap])); // 조원
  for (const d of kospi) {
    const kq = kosdaqByDate.get(d.date);
    if (d.marketCap > 0 && kq) map.set(d.date, (d.marketCap + kq) * 10000); // 조원 → 억원
  }
  return map;
}

function buildRatio(loans: LoanRow[], cap: Map<string, number>): [string, number][] {
  const rows: [string, number][] = [];
  for (const [date, total] of loans) {
    const capEok = cap.get(date);
    if (date < RATIO_START || !capEok) continue;
    rows.push([date, Math.round((total / capEok) * 100 * 1000) / 1000]);
  }
  if (rows.length === 0) throw new Error("시가총액 대비 비율을 계산한 날이 없습니다");
  assertRecent("시가총액 대비 비율", rows[rows.length - 1][0]);
  return rows;
}

async function loadKospi(): Promise<[string, number][]> {
  // 야후 호출에는 시간 제한이 없어, 응답이 없으면 화면 전체가 멈춘다 — 10초에서 끊는다
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([
    yahooFinance.chart("^KS11", { period1: "1998-07-01", interval: "1d", return: "array" }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("코스피 지수 응답 없음(10초)")), 10_000);
    }),
  ]).finally(() => clearTimeout(timer));
  // 한국 장은 09:00 KST(= 00:00 UTC)에 열려 UTC 날짜가 곧 거래일이다
  const rows = result.quotes
    .filter((q) => q.close != null)
    .map((q): [string, number] => [new Date(q.date).toISOString().slice(0, 10), Math.round(q.close! * 100) / 100]);
  if (rows.length === 0) throw new Error("코스피 지수가 0건입니다");
  assertRecent("코스피 지수", rows[rows.length - 1][0]);
  return rows;
}

function assertRecent(name: string, lastDate: string) {
  const days = Math.floor((Date.now() - Date.parse(`${lastDate}T00:00:00+09:00`)) / 86_400_000);
  if (days > MAX_AGE_DAYS) throw new Error(`${name} 자료가 ${lastDate}에서 멈췄습니다 (${days}일 전)`);
}

/**
 * 자료를 새로 모은다. 신용융자를 못 받으면 오류, 나머지는 받지 못한 것만 null 로 두고 failures 에 적는다.
 */
export async function loadCreditPageData(): Promise<{ data: CreditPageData; failures: string[] }> {
  const failures: string[] = [];
  const capPromise = loadMarketCap().catch((e) => {
    failures.push(`시가총액: ${String(e)}`);
    return null;
  });
  const kospiPromise = loadKospi().catch((e) => {
    failures.push(`코스피 지수: ${String(e)}`);
    return null;
  });
  const loans = await loadLoans();
  const [cap, kospi] = await Promise.all([capPromise, kospiPromise]);

  let ratio: CreditPageData["ratio"] = null;
  if (cap) {
    try {
      ratio = buildRatio(loans, cap);
    } catch (e) {
      failures.push(String(e));
    }
  }
  // 장중에 받은 당일 지수는 확정 종가가 아니므로 신용융자 마지막 날까지만 쓴다
  const lastDate = loans[loans.length - 1][0];
  return { data: { loans, ratio, kospi: kospi?.filter(([d]) => d <= lastDate) ?? null }, failures };
}

/** 일부만 받았을 때 던진다 — 저장은 막되, 받은 만큼은 다시 받지 않고 바로 쓴다 */
export class PartialCreditDataError extends Error {
  constructor(readonly data: CreditPageData, failures: string[]) {
    super(failures.join(" / "));
  }
}

/** 온전한 결과만 저장한다 — 하나라도 실패하면 오류를 던져 저장되지 않게 한다 */
const getSaved = unstable_cache(
  async (): Promise<CreditPageData> => {
    const { data, failures } = await loadCreditPageData();
    if (failures.length > 0) throw new PartialCreditDataError(data, failures);
    return data;
  },
  ["credit-page-v1"],
  { revalidate: 3600, tags: [CREDIT_CACHE_TAG] }
);

/**
 * 저장해 둔 온전한 자료. 새로 받기에 실패하면 unstable_cache 는 옛 저장분을 계속 돌려주므로,
 * 꺼낸 뒤에도 날짜를 다시 검사해 너무 낡은 값이 지금 값처럼 나가지 않게 한다.
 */
export async function getCachedCreditPageData(): Promise<CreditPageData> {
  const data = await getSaved();
  assertRecent("저장된 신용융자", data.loans[data.loans.length - 1][0]);
  return data;
}
