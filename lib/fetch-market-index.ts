/**
 * data.go.kr GetMarketIndexInfoService_V3 — KOSPI/KOSDAQ 상장시가총액 조회
 * 활용신청: https://www.data.go.kr/data/15094807/openapi.do
 *
 * 2026-12-17: 옛 주소(/service/GetMarketIndexInfoService/getStockMarketIndex)가
 *   "NO_OPENAPI_SERVICE_ERROR"(코드 12, 서비스 없음·폐기)를 내서 V3 주소로 바꿨다.
 *   응답 칸 이름(basDt, idxNm, lstgMrktTotAmt)과 단위(원)는 그대로다(활용가이드·실제 응답으로 확인).
 *   옛 주소가 죽으면 빚투 화면의 시가총액 대비 비율을 계산할 수 없다(당시 과열지수가 전부 0으로 보였다).
 */

export interface MarketIndexItem {
  date: string;           // YYYY-MM-DD
  marketCap: number;      // 상장시가총액 (조원)
}

interface ApiItem {
  basDt?: string;
  idxNm?: string;
  lstgMrktTotAmt?: string;  // 상장시가총액 (원)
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

function toJoWon(val?: string): number {
  if (!val) return 0;
  const n = Number(val.replace(/,/g, ""));
  if (isNaN(n)) return 0;
  return Math.round(n / 1_000_000_000_000 * 10) / 10; // 원 → 조원 (소수점 1자리)
}

export interface FetchMarketCapOptions {
  beginBasDt?: string;  // YYYYMMDD, default: 6개월 전
  numOfRows?: number;   // default: 200
  fresh?: boolean;      // true 면 저장해 둔 응답을 쓰지 않고 새로 받는다
}

/**
 * 특정 지수의 일별 상장시가총액을 조회
 * @param idxNm "코스피" 또는 "코스닥"
 */
export async function fetchMarketCap(
  idxNm: "코스피" | "코스닥",
  options?: FetchMarketCapOptions
): Promise<MarketIndexItem[]> {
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

  const url = new URL(
    "https://apis.data.go.kr/1160100/GetMarketIndexInfoService_V3/getStockMarketIndex_V3"
  );
  url.searchParams.set("serviceKey", apiKey);
  url.searchParams.set("resultType", "json");
  url.searchParams.set("numOfRows", String(numOfRows));
  url.searchParams.set("beginBasDt", beginBasDt);
  url.searchParams.set("idxNm", idxNm);

  const res = await fetch(url.toString(), {
    ...(options?.fresh ? { cache: "no-store" as const } : { next: { revalidate: 3600 } }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`Market index API responded with ${res.status}`);
  }

  const json: ApiResponse = await res.json();

  const header = json.response?.header;
  if (header?.resultCode !== "00") {
    throw new Error(header?.resultMsg ?? "Unknown API error");
  }

  const items = json.response?.body?.items?.item ?? [];
  const totalCount = Number(json.response?.body?.totalCount ?? 0);
  if (items.length === 0 || items.length < totalCount) {
    throw new Error(`${idxNm} 시가총액 ${totalCount}건 중 ${items.length}건만 받았습니다`);
  }

  return items
    .filter((item) => item.basDt && item.lstgMrktTotAmt)
    .map((item) => ({
      date: formatDate(item.basDt!),
      marketCap: toJoWon(item.lstgMrktTotAmt),
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}
