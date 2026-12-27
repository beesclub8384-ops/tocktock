import type { CreditBalanceItem } from "@/lib/types/credit-balance";

// ── 공공데이터포털 API ──

interface ApiItem {
  basDt?: string;
  crdTrFingWhl?: string;
  crdTrFingScrs?: string;
  crdTrFingKosdaq?: string;
  crdTrLndrWhl?: string;
  dpsgScrtMogFing?: string;
}

interface ApiResponse {
  response?: {
    body?: {
      items?: {
        item?: ApiItem[];
      };
      totalCount?: number;
    };
    header?: {
      resultCode?: string;
      resultMsg?: string;
    };
  };
}

function formatDate(yyyymmdd: string): string {
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

function toEok(val?: string): number {
  if (!val) return 0;
  const n = Number(val.replace(/,/g, ""));
  if (isNaN(n)) return 0;
  return Math.round(n / 100_000_000);
}

/** 백만원 → 억원 변환 (FreeSIS 데이터용) */
function millionsToEok(val: number): number {
  return Math.round(val / 100);
}

export interface FetchCreditBalanceOptions {
  beginBasDt?: string;  // YYYYMMDD, default: 6개월 전
  fresh?: boolean;      // true 면 저장해 둔 응답을 쓰지 않고 새로 받는다
  numOfRows?: number;   // 한 번에 받을 줄 수(쪽 크기), default: 200. 전체 건수(totalCount)까지 쪽을 넘겨 모두 받는다
}

/** 쪽 넘기기 상한 — 이보다 많으면 잘못된 요청으로 보고 멈춘다 */
const MAX_PAGES = 20;

export async function fetchCreditBalanceData(
  options?: FetchCreditBalanceOptions
): Promise<CreditBalanceItem[]> {
  const apiKey = process.env.DATA_GO_KR_API_KEY;
  if (!apiKey) {
    throw new Error("API key not configured");
  }

  let beginBasDt = options?.beginBasDt;
  if (!beginBasDt) {
    const now = new Date();
    const sixMonthsAgo = new Date(now);
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    beginBasDt = sixMonthsAgo.toISOString().slice(0, 10).replace(/-/g, "");
  }
  const numOfRows = options?.numOfRows ?? 200;

  // 2026-12-18: 예전에는 한 쪽(numOfRows 건)만 받았다. 응답은 최신 날짜부터 오므로
  // 전체 건수가 numOfRows 를 넘으면 오래된 날짜가 조용히 빠졌다(2021-11-09 ~ 2022-01-12 누락).
  // 이제 totalCount 에 닿을 때까지 쪽을 넘겨 모두 받고, 덜 받으면 오류를 낸다.
  const items: ApiItem[] = [];
  let totalCount = 0;
  for (let pageNo = 1; pageNo <= MAX_PAGES; pageNo++) {
    const url = new URL(
      "https://apis.data.go.kr/1160100/service/GetKofiaStatisticsInfoService/getGrantingOfCreditBalanceInfo"
    );
    url.searchParams.set("serviceKey", apiKey);
    url.searchParams.set("resultType", "json");
    url.searchParams.set("numOfRows", String(numOfRows));
    url.searchParams.set("pageNo", String(pageNo));
    url.searchParams.set("beginBasDt", beginBasDt);

    const res = await fetch(url.toString(), {
      ...(options?.fresh ? { cache: "no-store" as const } : { next: { revalidate: 3600 } }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      throw new Error(`API responded with ${res.status}`);
    }

    const json: ApiResponse = await res.json();

    const header = json.response?.header;
    if (header?.resultCode !== "00") {
      throw new Error(header?.resultMsg ?? "Unknown API error");
    }

    const pageItems = json.response?.body?.items?.item ?? [];
    totalCount = Number(json.response?.body?.totalCount ?? 0);
    items.push(...pageItems);
    if (pageItems.length === 0 || items.length >= totalCount) break;
  }
  // 정상 코드에 0건이 오면 옛 CSV(2021년까지)만 남아 옛 값이 지금 값처럼 보인다 (2026-12-27)
  if (totalCount === 0 || items.length === 0) {
    throw new Error("신용융자 자료가 0건입니다");
  }
  if (items.length < totalCount) {
    throw new Error(`신용융자 ${totalCount}건 중 ${items.length}건만 받았습니다`);
  }

  return items
    .filter((item) => item.basDt)
    .map((item) => ({
      date: formatDate(item.basDt!),
      totalLoan: toEok(item.crdTrFingWhl),
      kospiLoan: toEok(item.crdTrFingScrs),
      kosdaqLoan: toEok(item.crdTrFingKosdaq),
      totalShortSell: toEok(item.crdTrLndrWhl),
      depositLoan: toEok(item.dpsgScrtMogFing),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ── FreeSIS 직접 조회 (최신 데이터 보완용) ──

interface FreeSISItem {
  TMPV1?: string; // 날짜 YYYYMMDD
  TMPV2?: string; // 신용거래융자 전체 (백만원)
  TMPV3?: string; // 유가증권 융자 (백만원)
  TMPV4?: string; // 코스닥 융자 (백만원)
}

interface FreeSISResponse {
  ds1?: FreeSISItem[];
}

/**
 * FreeSIS(금융투자협회)에서 최근 신용융자잔고 데이터를 직접 조회합니다.
 * 공공데이터포털보다 1일 빠르게 반영됩니다.
 */
export async function fetchFreeSISRecentData(
  days: number = 14,
  timeoutMs: number = 10000, // 개미 동향 cron 은 FreeSIS 가 느릴 때를 대비해 더 길게 준다
  fresh: boolean = false,
): Promise<CreditBalanceItem[]> {
  const now = new Date();
  const start = new Date(now);
  start.setDate(start.getDate() - days);

  const fmt = (d: Date) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;

  const res = await fetch("https://freesis.kofia.or.kr/meta/getMetaDataList.do", {
    method: "POST",
    headers: {
      "Content-Type": "application/json;charset=UTF-8",
      Accept: "application/json",
    },
    body: JSON.stringify({
      dmSearch: {
        tmpV40: "1000000", // 백만원 단위
        tmpV41: "1",
        tmpV1: "D",        // 일간
        tmpV45: fmt(start),
        tmpV46: fmt(now),
        OBJ_NM: "STATSCU0100000070BO",
      },
    }),
    ...(fresh ? { cache: "no-store" as const } : { next: { revalidate: 3600 } }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    console.warn(`FreeSIS API responded with ${res.status}`);
    return [];
  }

  const json: FreeSISResponse = await res.json();
  const list = json?.ds1 ?? [];

  return list
    .filter((item) => item.TMPV1?.match(/^\d{8}$/) && Number(item.TMPV2) > 0)
    .map((item) => ({
      date: formatDate(item.TMPV1!),
      totalLoan: millionsToEok(Number(item.TMPV2 || 0)),
      kospiLoan: millionsToEok(Number(item.TMPV3 || 0)),
      kosdaqLoan: millionsToEok(Number(item.TMPV4 || 0)),
      totalShortSell: 0,
      depositLoan: 0,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ── FreeSIS 증시자금추이 (투자자예탁금·미수금·반대매매) — 개미 동향용 ──

/**
 * 금융투자협회 FreeSIS '증시자금추이' (OBJ_NM STATSCU0100000060BO).
 * 컬럼 순서는 FreeSIS 화면과 같다:
 *   TMPV1 날짜 / TMPV2 투자자예탁금(장내파생 예수금 제외) / TMPV3 장내파생 예수금
 *   TMPV4 대고객 RP 매도잔고 / TMPV5 위탁매매 미수금
 *   TMPV6 미수금 대비 실제 반대매매금액 / TMPV7 반대매매 비중(%)
 * 금액 단위: 백만원 → 여기서 억원으로 바꿔 돌려준다.
 * 공표: 기준일 T 의 값이 T+1 영업일에 나온다.
 * ⚠ 반대매매는 미수거래분만이다. 신용융자 반대매매는 공식 집계가 없다.
 */
export interface FreeSISFundsItem {
  date: string; // YYYY-MM-DD
  depositEok: number;
  unpaidEok: number;
  forcedSaleEok: number;
  forcedRatioPct: number;
}

interface FreeSISFundsRaw {
  TMPV1?: string;
  TMPV2?: string;
  TMPV5?: string;
  TMPV6?: string;
  TMPV7?: string;
}

export async function fetchFreeSISMarketFunds(days: number = 20): Promise<FreeSISFundsItem[]> {
  const now = new Date();
  const start = new Date(now);
  start.setDate(start.getDate() - days);
  const fmt = (d: Date) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;

  const res = await fetch("https://freesis.kofia.or.kr/meta/getMetaDataList.do", {
    method: "POST",
    headers: {
      "Content-Type": "application/json;charset=UTF-8",
      Accept: "application/json",
    },
    body: JSON.stringify({
      dmSearch: {
        tmpV40: "1000000", // 백만원 단위
        tmpV41: "1",
        tmpV1: "D", // 일간
        tmpV45: fmt(start),
        tmpV46: fmt(now),
        OBJ_NM: "STATSCU0100000060BO",
      },
    }),
    cache: "no-store",
    // 2026-11-29 첫 실행에서 15초 시간 초과가 났다. FreeSIS 응답이 느릴 때가 있다.
    signal: AbortSignal.timeout(40000),
  });
  if (!res.ok) throw new Error(`FreeSIS funds HTTP ${res.status}`);
  const json = (await res.json()) as { ds1?: FreeSISFundsRaw[] };
  const num = (v?: string) => Number(String(v ?? "").replace(/,/g, ""));
  return (json.ds1 ?? [])
    .filter((r) => r.TMPV1?.match(/^\d{8}$/) && num(r.TMPV2) > 0)
    .map((r) => ({
      date: formatDate(r.TMPV1!),
      depositEok: millionsToEok(num(r.TMPV2)),
      unpaidEok: millionsToEok(num(r.TMPV5)),
      forcedSaleEok: millionsToEok(num(r.TMPV6)),
      forcedRatioPct: num(r.TMPV7),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ── 공공데이터포털 증시자금추이 (FreeSIS 가 막힐 때 대신) — 개미 동향용 ──

/**
 * 공공데이터포털 '금융위원회_금융투자협회종합통계정보' > 증시자금추이
 * (GetKofiaStatisticsInfoService/getSecuritiesMarketTotalCapitalInfo).
 * 신용융자(getGrantingOfCreditBalanceInfo)와 같은 서비스라 DATA_GO_KR_API_KEY 를 같이 쓴다.
 *
 * 칸 이름 (2026-11-29 실제 응답에서 확인, 순서도 FreeSIS 화면과 같음):
 *   invrDpsgAmt 투자자예탁금 / onbdDrvPrdTrRcAdvAmt 장내파생 예수금 / toCstRpchCndBndSlgBal RP 매도잔고
 *   brkTrdUcolMny 위탁매매 미수금 / brkTrdUcolMnyVsOppsTrdAmt 미수금 대비 반대매매금액
 *   ucolMnyVsOppsTrdRlImpt 반대매매 비중(%)
 * 금액 단위: 원 (예탁금 835,107억원 = 83.5조원, 2026-11-25 — 언론 보도 수준과 맞음).
 *   미수금·반대매매도 원으로 보고 억원으로 바꾼다. 첫 실행 값(rawSample)을 run 로그에 남겨 확인한다.
 * 왜 필요한가: 2026-11-29 Vercel 에서 FreeSIS 로 가는 연결이 "fetch failed" 로 실패했다.
 */
export async function fetchDataGoKrMarketFunds(
  days: number = 30,
): Promise<{
  items: {
    date: string;
    depositEok: number;
    unpaidEok: number | null;
    forcedSaleEok: number | null;
    forcedRatioPct: number | null;
  }[];
  rawKeys: string[];
  rawSample: Record<string, string> | null;
}> {
  const apiKey = process.env.DATA_GO_KR_API_KEY;
  if (!apiKey) throw new Error("DATA_GO_KR_API_KEY 환경변수가 없습니다");
  const begin = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
  const url = new URL(
    "https://apis.data.go.kr/1160100/service/GetKofiaStatisticsInfoService/getSecuritiesMarketTotalCapitalInfo",
  );
  url.searchParams.set("serviceKey", apiKey);
  url.searchParams.set("resultType", "json");
  url.searchParams.set("numOfRows", "100");
  url.searchParams.set("beginBasDt", begin);

  const res = await fetch(url.toString(), { cache: "no-store", signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`공공데이터 증시자금 HTTP ${res.status}`);
  const json = (await res.json()) as {
    response?: {
      header?: { resultCode?: string; resultMsg?: string };
      body?: { items?: { item?: Record<string, string>[] } };
    };
  };
  if (json.response?.header?.resultCode !== "00") {
    throw new Error(`공공데이터 증시자금: ${json.response?.header?.resultMsg ?? "응답 오류"}`);
  }
  const rows = json.response?.body?.items?.item ?? [];
  const toEokOrNull = (v?: string) => {
    if (v == null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n / 100_000_000) : null; // 원 → 억원
  };
  const items = rows
    .filter((r) => /^\d{8}$/.test(r.basDt ?? "") && Number(r.invrDpsgAmt) > 0)
    .map((r) => ({
      date: formatDate(r.basDt!),
      depositEok: Math.round(Number(r.invrDpsgAmt) / 100_000_000), // 원 → 억원
      unpaidEok: toEokOrNull(r.brkTrdUcolMny),
      forcedSaleEok: toEokOrNull(r.brkTrdUcolMnyVsOppsTrdAmt),
      forcedRatioPct: r.ucolMnyVsOppsTrdRlImpt ? Number(r.ucolMnyVsOppsTrdRlImpt) : null,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const latest = [...rows].sort((a, b) => String(b.basDt).localeCompare(String(a.basDt)))[0];
  return { items, rawKeys: rows[0] ? Object.keys(rows[0]) : [], rawSample: latest ?? null };
}
