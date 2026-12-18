import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import YahooFinance from "yahoo-finance2";
import { fetchCreditBalanceData, fetchFreeSISRecentData } from "@/lib/fetch-credit-balance";
import { fetchMarketCap } from "@/lib/fetch-market-index";
import type {
  CreditBalanceItem,
  OverheatIndexItem,
  OverheatIndexResponse,
} from "@/lib/types/credit-balance";

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

export const revalidate = 3600;

const DATA_START = "2001-01-02";

interface ChartQuote {
  date: Date;
  close: number | null;
}

// ── FreeSIS CSV 로더 ──

/**
 * FreeSIS 시가총액 CSV (2001-01-02 ~ 2021-11-08, 억원 단위) 로드
 * → Map<date, { kospi: 억원, kosdaq: 억원 }>
 */
async function loadFreesisMarketCapCSV(): Promise<Map<string, { kospi: number; kosdaq: number }>> {
  const csvPath = join(process.cwd(), "data", "freesis-market-cap.csv");
  const raw = await readFile(csvPath, "utf-8");
  const lines = raw.trim().split("\n");

  const map = new Map<string, { kospi: number; kosdaq: number }>();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    if (cols.length < 3) continue;
    const [date, kospiRaw, kosdaqRaw] = cols;
    map.set(date, { kospi: Number(kospiRaw), kosdaq: Number(kosdaqRaw) });
  }

  return map;
}

/**
 * FreeSIS 신용잔고 CSV (1998-07-01 ~ 2021-11-08, 백만원 단위) → 억원 변환
 */
async function loadFreesisCreditCSV(): Promise<CreditBalanceItem[]> {
  const csvPath = join(process.cwd(), "data", "freesis-credit-balance.csv");
  const raw = await readFile(csvPath, "utf-8");
  const lines = raw.trim().split("\n");

  const items: CreditBalanceItem[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    if (cols.length < 4) continue;
    const [date, totalRaw, kospiRaw, kosdaqRaw] = cols;
    items.push({
      date,
      totalLoan: Math.round(Number(totalRaw) / 100),
      kospiLoan: Math.round(Number(kospiRaw) / 100),
      kosdaqLoan: Math.round(Number(kosdaqRaw) / 100),
      totalShortSell: 0,
      depositLoan: 0,
    });
  }

  return items;
}

// ── 데이터 병합 ──

/**
 * 시가총액 데이터 병합: FreeSIS CSV(2001~2021) + 공공데이터포털 API(2020~현재)
 * API 데이터가 우선
 */
async function getMergedMarketCapMap(): Promise<Map<string, number>> {
  // 1) FreeSIS CSV 로드
  const csvMap = await loadFreesisMarketCapCSV();

  // 2) 공공데이터포털 API (최근 ~5년, CSV와 겹치는 구간 포함)
  const mcOptions = { beginBasDt: "20200101", numOfRows: 2000 };
  const [kospiCaps, kosdaqCaps] = await Promise.all([
    fetchMarketCap("코스피", mcOptions),
    fetchMarketCap("코스닥", mcOptions),
  ]);

  // API 데이터를 Map으로 변환 (조원 → 억원)
  const apiKospiMap = new Map(kospiCaps.map((d) => [d.date, d.marketCap * 10000]));
  const apiKosdaqMap = new Map(kosdaqCaps.map((d) => [d.date, d.marketCap * 10000]));

  // 3) 병합: CSV를 기반으로, API 데이터로 덮어씀
  const totalMap = new Map<string, number>();

  // CSV 데이터 추가
  for (const [date, caps] of csvMap) {
    totalMap.set(date, caps.kospi + caps.kosdaq);
  }

  // API 데이터로 덮어쓰기 (두 시장 모두 있는 날만)
  for (const [date, kospiEok] of apiKospiMap) {
    if (apiKosdaqMap.has(date)) {
      totalMap.set(date, kospiEok + apiKosdaqMap.get(date)!);
    }
  }

  return totalMap;
}

/**
 * 신용잔고 데이터 병합: FreeSIS CSV(1998~2021) + 공공데이터포털 API(2021~현재)
 * API 데이터가 우선
 */
async function getMergedCreditMap(): Promise<Map<string, number>> {
  // 1) FreeSIS CSV
  const csvData = await loadFreesisCreditCSV();

  // 2) 공공데이터포털 API + FreeSIS 최신
  const [apiData, freesisRecent] = await Promise.all([
    fetchCreditBalanceData({
      beginBasDt: "20211101",
      numOfRows: 1200,
    }),
    fetchFreeSISRecentData(14).catch(() => [] as CreditBalanceItem[]),
  ]);

  // 3) 병합: CSV → 공공데이터포털 → FreeSIS 최신 (미반영분만 보완)
  const map = new Map<string, number>();
  for (const item of csvData) {
    map.set(item.date, item.totalLoan);
  }
  for (const item of apiData) {
    map.set(item.date, item.totalLoan);
  }
  for (const item of freesisRecent) {
    if (!map.has(item.date)) {
      map.set(item.date, item.totalLoan);
    }
  }

  return map;
}

// ── 과열지수 계산 ──

/** 시가총액 기반 (primary) — 단위: % (융자잔고(억) / 시가총액(억) × 100) */
async function buildFromMarketCap(): Promise<{
  joined: OverheatIndexItem[];
  source: "marketCap";
}> {
  const [marketCapMap, creditMap] = await Promise.all([
    getMergedMarketCapMap(),
    getMergedCreditMap(),
  ]);

  // 두 Map의 날짜 교집합으로 과열지수 계산
  const joined: OverheatIndexItem[] = [];
  const dates = [...marketCapMap.keys()]
    .filter((d) => creditMap.has(d) && d >= DATA_START)
    .sort();

  for (const date of dates) {
    const totalMarketCapEok = marketCapMap.get(date)!;
    const totalLoan = creditMap.get(date)!;
    if (totalMarketCapEok === 0) continue;

    joined.push({
      date,
      index: Math.round((totalLoan / totalMarketCapEok) * 100 * 1000) / 1000,
    });
  }

  return { joined, source: "marketCap" };
}

/**
 * 월별 "지수 1포인트당 시가총액(억원)" 표 — scripts/build-overheat-cap-ratio.mjs 로 만든다.
 * { "YYYY-MM": 억원/포인트 }
 */
async function loadCapPerIndexPoint(): Promise<Map<string, number>> {
  const raw = await readFile(join(process.cwd(), "data", "overheat-cap-per-index-point.json"), "utf-8");
  return new Map(Object.entries(JSON.parse(raw) as Record<string, number>));
}

/**
 * 지수 종가 기반 (fallback) — 근사치 %
 *
 * 2026-12-18 수리: 예전 배수 15,390,000 은 단위가 맞지 않아(융자 억원 ÷ (지수 × 15,390,000)) 늘 0 이 나왔다.
 * 이제 시가총액(억원) ≈ (코스피 지수 + 코스닥 지수) × 그 달의 "지수 1포인트당 시가총액(억원)" 으로 어림한다.
 * 표에 없는 달(표를 만든 뒤)은 표의 마지막 달 값을 쓴다. 이 값은 해마다 2~4% 정도 커지므로
 * 표가 오래될수록 과열지수를 조금 크게 어림한다. 화면에는 "근사치" 로 표시된다.
 */
async function buildFromIndexClose(): Promise<{
  joined: OverheatIndexItem[];
  source: "indexClose";
}> {
  const [creditMap, capPerPoint] = await Promise.all([
    getMergedCreditMap(),
    loadCapPerIndexPoint(),
  ]);

  const [kospiMap, kosdaqMap] = await Promise.all([
    fetchIndexClose("^KS11"),
    fetchIndexClose("^KQ11"),
  ]);

  const months = [...capPerPoint.keys()].sort();
  const lastRatio = capPerPoint.get(months[months.length - 1])!;

  const joined: OverheatIndexItem[] = [];
  for (const [date, totalLoan] of creditMap) {
    if (date < DATA_START) continue;
    if (!kospiMap.has(date) || !kosdaqMap.has(date)) continue;

    const indexSum = kospiMap.get(date)! + kosdaqMap.get(date)!; // 포인트
    const eokPerPoint = capPerPoint.get(date.slice(0, 7)) ?? lastRatio; // 억원/포인트
    const marketCapEok = indexSum * eokPerPoint; // 억원 (근사)
    if (marketCapEok <= 0) continue;
    joined.push({
      date,
      index: Math.round((totalLoan / marketCapEok) * 100 * 1000) / 1000,
    });
  }

  joined.sort((a, b) => a.date.localeCompare(b.date));
  return { joined, source: "indexClose" };
}

async function fetchIndexClose(symbol: string): Promise<Map<string, number>> {
  const result = await yahooFinance.chart(symbol, {
    period1: DATA_START,
    interval: "1d",
    return: "array",
  } as Parameters<typeof yahooFinance.chart>[1]);

  const quotes = (result as unknown as { quotes: ChartQuote[] }).quotes;
  const map = new Map<string, number>();

  for (const q of quotes) {
    if (q.close != null) {
      const dateStr = new Date(q.date).toISOString().split("T")[0];
      map.set(dateStr, q.close);
    }
  }

  return map;
}

/** 계산 결과 점검 — 문제가 있으면 사유 문자열, 없으면 null */
function checkOverheatData(joined: OverheatIndexItem[]): string | null {
  if (joined.length === 0) return "계산된 날짜가 없습니다";
  const zeros = joined.filter((d) => !(d.index > 0)).length;
  if (zeros === joined.length) return `전체 ${joined.length}일이 모두 0 입니다`;
  if (!(joined[joined.length - 1].index > 0)) return `최신 날짜(${joined[joined.length - 1].date}) 값이 0 입니다`;
  return null;
}

export async function GET() {
  try {
    // 1차: 시가총액 기반, 실패 시 2차: 지수 종가 fallback
    let joined: OverheatIndexItem[];
    let source: "marketCap" | "indexClose";

    try {
      const result = await buildFromMarketCap();
      if (result.joined.length === 0) throw new Error("No market cap data");
      joined = result.joined;
      source = result.source;
    } catch (e) {
      console.warn("Market cap fetch failed, falling back to index close:", e);
      const result = await buildFromIndexClose();
      joined = result.joined;
      source = result.source;
    }

    // 재발 방지(2026-12-18): 자료를 못 받았거나 계산이 0 으로만 나오면 "안전" 으로 보여 주지 않는다.
    // 0 은 실제로 나올 수 없는 값이다(신용융자가 0원인 날은 없다).
    const problem = checkOverheatData(joined);
    if (problem) {
      console.error("Credit overheat data problem:", problem, "source:", source);
      return NextResponse.json(
        { error: "과열지수 자료를 불러오지 못했습니다.", reason: problem, source },
        { status: 503 }
      );
    }
    // 중간에 0 이 섞인 날(한쪽 자료가 비어 있던 날)은 빼고 그린다
    const zeroDays = joined.filter((d) => !(d.index > 0));
    if (zeroDays.length > 0) {
      console.warn(`Credit overheat: 0 인 날 ${zeroDays.length}일 제외`, zeroDays.slice(0, 5));
      joined = joined.filter((d) => d.index > 0);
    }

    // 역사적 데이터 기반 고정 임계값 (25년간 6,164일 분석)
    const INTEREST_LINE = 0.5;   // 관심: 하락 확률 서서히 증가
    const CAUTION_LINE = 0.75;   // 주의: 90일 하락 확률 53~65%
    const DANGER_LINE = 0.85;    // 위험: 90일 하락 확률 65~86%

    const values = joined.map((d) => d.index);
    const round = (v: number) => Math.round(v * 1000) / 1000;
    const current = round(values[values.length - 1]);

    let status: "safe" | "interest" | "caution" | "danger";
    if (current >= DANGER_LINE) {
      status = "danger";
    } else if (current >= CAUTION_LINE) {
      status = "caution";
    } else if (current >= INTEREST_LINE) {
      status = "interest";
    } else {
      status = "safe";
    }

    const response: OverheatIndexResponse = {
      data: joined,
      stats: {
        interestLine: INTEREST_LINE,
        cautionLine: CAUTION_LINE,
        dangerLine: DANGER_LINE,
        current,
        status,
        dataPoints: joined.length,
      },
      source,
    };

    return NextResponse.json(response);
  } catch (error) {
    console.error("Credit overheat API error:", error);
    return NextResponse.json(
      { error: "Failed to calculate overheat index" },
      { status: 500 }
    );
  }
}
