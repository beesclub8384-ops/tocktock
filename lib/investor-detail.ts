/**
 * 종목별 투자자 세부 매매동향 — 외국인·투신·사모·연기금·기관계·개인
 *
 * 출처: 한국투자증권 「종목별 투자자매매동향(일별)」 FHPTJ04160001
 *   /uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily
 *
 * 2026-11-30 시험 호출·교차검증 결과 (docs/investor-detail-test-result.md):
 *  - 한 번 호출에 30거래일. 연속조회(tr_cont) 표시는 오지 않음 →
 *    FID_INPUT_DATE_1 을 "받은 가장 오래된 날 하루 전"으로 바꿔 다시 부르면 그 이전 30일.
 *  - 금액(*_ntby_tr_pbmn)은 **백만원** 단위. 수량은 주.
 *  - 지난 거래일 값은 한국거래소와 주 단위까지 일치.
 *    (한국투자증권 외국인 = 한국거래소 외국인 + 기타외국인)
 *  - 당일 값은 장 마감 2시간 뒤에도 한국거래소와 달랐음 → **당일 행은 저장하지 않는다.**
 *    매일 아침 수집하면서 최근 30일을 다시 받아 덮어쓴다.
 *
 * 기존 투자자 동향(investor-flow:*)·매집 스캐너와는 완전히 별개의 키를 쓴다.
 */
import { redis } from "./redis.ts";
import { getKisToken } from "./kis-client.ts";

const KIS_BASE = "https://openapi.koreainvestment.com:9443";

/** 저장 일수 상한 (Redis 용량 관리). 판정은 최근 며칠만 쓰므로 120거래일이면 충분 */
export const INVESTOR_DETAIL_MAX_DAYS = 120;

export const investorDetailKey = (code: string) => `investor-detail:${code}`;
export const INVESTOR_DETAIL_STATUS_KEY = "investor-detail:collect-status";
export const INVESTOR_DETAIL_STATUS_LARGE_KEY = "investor-detail:collect-status-large";

/**
 * 하루치 순매수. 수량 = 주, 금액 = 백만원(KIS 원본 단위 그대로).
 * 매수 우위 = 양수, 매도 우위 = 음수.
 */
export interface InvestorDetailDay {
  /** YYYY-MM-DD */
  date: string;
  /** 종가 (원) */
  close: number | null;
  foreignQty: number;
  foreignAmt: number;
  /** 투신(투자신탁) */
  trustQty: number;
  trustAmt: number;
  /** 사모펀드 */
  privateQty: number;
  privateAmt: number;
  /** 연기금 */
  pensionQty: number;
  pensionAmt: number;
  /** 기관계 (투신·사모·연기금 등 기관 합계) */
  institutionQty: number;
  institutionAmt: number;
  individualQty: number;
  individualAmt: number;
}

export interface InvestorDetailBlob {
  code: string;
  updatedAt: string;
  /** 날짜 오름차순 (오래된 → 최신) */
  days: InvestorDetailDay[];
}

type RawRow = Record<string, string | undefined>;

/** 이 필드들이 없으면 API 응답 형식이 바뀐 것 → 조용히 0으로 저장하지 않고 에러로 처리 */
const REQUIRED_FIELDS = [
  "stck_bsop_date",
  "frgn_ntby_qty",
  "frgn_ntby_tr_pbmn",
  "ivtr_ntby_qty",
  "ivtr_ntby_tr_pbmn",
  "pe_fund_ntby_vol",
  "pe_fund_ntby_tr_pbmn",
  "orgn_ntby_qty",
  "prsn_ntby_qty",
];

function toNum(v: string | undefined): number {
  if (v == null || v === "") return 0;
  const n = Number(v.replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** 오늘 날짜 (KST) YYYYMMDD */
export function kstTodayYmd(now = new Date()): string {
  const d = new Date(now.getTime() + 9 * 3600 * 1000);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

function ymdToIso(ymd: string): string {
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

/** YYYYMMDD 하루 전 */
export function prevYmd(ymd: string): string {
  const d = new Date(`${ymdToIso(ymd)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

export function parseInvestorDetailRow(r: RawRow): InvestorDetailDay | null {
  const ymd = r.stck_bsop_date;
  if (!ymd || ymd.length !== 8) return null;
  const close = toNum(r.stck_clpr);
  return {
    date: ymdToIso(ymd),
    close: close > 0 ? close : null,
    foreignQty: toNum(r.frgn_ntby_qty),
    foreignAmt: toNum(r.frgn_ntby_tr_pbmn),
    trustQty: toNum(r.ivtr_ntby_qty),
    trustAmt: toNum(r.ivtr_ntby_tr_pbmn),
    privateQty: toNum(r.pe_fund_ntby_vol),
    privateAmt: toNum(r.pe_fund_ntby_tr_pbmn),
    pensionQty: toNum(r.fund_ntby_qty),
    pensionAmt: toNum(r.fund_ntby_tr_pbmn),
    institutionQty: toNum(r.orgn_ntby_qty),
    institutionAmt: toNum(r.orgn_ntby_tr_pbmn),
    individualQty: toNum(r.prsn_ntby_qty),
    individualAmt: toNum(r.prsn_ntby_tr_pbmn),
  };
}

/**
 * 한 번 호출 = endYmd 이전(포함) 최대 30거래일.
 * 당일(KST 오늘) 행은 확정 전일 수 있어 버린다.
 */
export async function fetchInvestorDetailPage(
  code: string,
  endYmd: string,
  token?: string
): Promise<InvestorDetailDay[]> {
  if (!/^[0-9A-Z]{6}$/.test(code)) throw new Error(`invalid code: ${code}`);
  const appKey = process.env.KIS_APP_KEY;
  const appSecret = process.env.KIS_APP_SECRET;
  if (!appKey || !appSecret) throw new Error("KIS_APP_KEY/SECRET 없음");
  const tk = token ?? (await getKisToken());

  const params = new URLSearchParams({
    FID_COND_MRKT_DIV_CODE: "J",
    FID_INPUT_ISCD: code,
    FID_INPUT_DATE_1: endYmd,
    FID_ORG_ADJ_PRC: "",
    FID_ETC_CLS_CODE: "",
  });
  const res = await fetch(
    `${KIS_BASE}/uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily?${params}`,
    {
      headers: {
        authorization: `Bearer ${tk}`,
        appkey: appKey,
        appsecret: appSecret,
        tr_id: "FHPTJ04160001",
        custtype: "P",
        "Content-Type": "application/json",
      },
      cache: "no-store",
      // 응답이 오지 않는 종목 하나가 전체 수집 시간을 다 쓰지 않게 한다
      signal: AbortSignal.timeout(10_000),
    }
  );
  const j = (await res.json().catch(() => ({}))) as {
    rt_cd?: string;
    msg1?: string;
    output1?: unknown;
    output2?: unknown;
  };
  if (j.rt_cd !== "0") {
    throw new Error(`KIS FHPTJ04160001 실패: HTTP ${res.status} rt_cd=${j.rt_cd} ${j.msg1 ?? ""}`);
  }
  const rows = (Array.isArray(j.output2) ? j.output2 : Array.isArray(j.output1) ? j.output1 : []) as RawRow[];
  if (rows.length === 0) return [];

  const missing = REQUIRED_FIELDS.filter((f) => !(f in rows[0]));
  if (missing.length > 0) {
    throw new Error(`응답 형식 변경 의심: 필드 없음 ${missing.join(",")}`);
  }

  const todayIso = ymdToIso(kstTodayYmd());
  const out: InvestorDetailDay[] = [];
  for (const r of rows) {
    const d = parseInvestorDetailRow(r);
    // 종가가 없는 행 = 상장 전 날짜(KIS가 0으로 채워 줌) → 저장하지 않는다
    if (d && d.date < todayIso && d.close != null) out.push(d);
  }
  // KIS는 최신 → 과거 순으로 준다. 오름차순(과거 → 최신)으로 맞춘다
  out.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

export async function loadInvestorDetail(code: string): Promise<InvestorDetailBlob | null> {
  return (await redis.get<InvestorDetailBlob>(investorDetailKey(code))) ?? null;
}

/**
 * 새로 받은 날들을 기존 저장분과 합친다. 같은 날짜는 새 값으로 덮어쓴다
 * (전날 받은 값이 나중에 정정될 수 있으므로).
 */
export function mergeInvestorDetail(
  existing: InvestorDetailDay[],
  incoming: InvestorDetailDay[]
): { days: InvestorDetailDay[]; added: number; updated: number } {
  const map = new Map(existing.map((d) => [d.date, d]));
  let added = 0;
  let updated = 0;
  for (const d of incoming) {
    const prev = map.get(d.date);
    if (!prev) added++;
    else if (JSON.stringify(prev) !== JSON.stringify(d)) updated++;
    map.set(d.date, d);
  }
  const days = [...map.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-INVESTOR_DETAIL_MAX_DAYS);
  return { days, added, updated };
}

export async function saveInvestorDetail(code: string, days: InvestorDetailDay[]): Promise<void> {
  const blob: InvestorDetailBlob = { code, updatedAt: new Date().toISOString(), days };
  await redis.set(investorDetailKey(code), blob);
}

/** Supabase investor_detail_daily 한 행 (수량 = 주, 금액 = 백만원, 종가 = 원) */
export function toInvestorDetailDbRow(code: string, d: InvestorDetailDay) {
  return {
    code,
    date: d.date,
    close: d.close,
    foreign_qty: d.foreignQty,
    foreign_amt: d.foreignAmt,
    trust_qty: d.trustQty,
    trust_amt: d.trustAmt,
    private_qty: d.privateQty,
    private_amt: d.privateAmt,
    pension_qty: d.pensionQty,
    pension_amt: d.pensionAmt,
    institution_qty: d.institutionQty,
    institution_amt: d.institutionAmt,
    individual_qty: d.individualQty,
    individual_amt: d.individualAmt,
  };
}
