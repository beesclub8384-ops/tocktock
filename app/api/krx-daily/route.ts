import { NextRequest, NextResponse } from "next/server";

// 연구용(미리보기 전용): 한국거래소 Open API 의 하루 치 전 종목 시세를 확인한다. 조회만 하며 저장하지 않는다.
// 미리보기 배포는 Vercel 로그인 보호가 걸려 있고, 운영 배포에서는 404 로 닫는다.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BASE = "https://data-dbg.krx.co.kr/svc/apis/sto";
const PATHS = { kospi: "stk_bydd_trd", kosdaq: "ksq_bydd_trd" } as const;

// 이 키로 어떤 서비스가 열려 있는지 확인할 때 부르는 경로
const SERVICES = [
  "sto/stk_bydd_trd",
  "sto/ksq_bydd_trd",
  "sto/knx_bydd_trd",
  "sto/stk_isu_base_info",
  "sto/ksq_isu_base_info",
  "idx/krx_dd_trd",
  "idx/kospi_dd_trd",
  "idx/kosdaq_dd_trd",
  "etp/etf_bydd_trd",
];

/** 서비스별 응답 상태와 메시지만 돌려준다. 일부러 틀린 키의 응답과 비교해 원인을 가른다. */
async function checkServices(key: string, date: string) {
  const call = async (service: string, authKey: string) => {
    try {
      const res = await fetch(`https://data-dbg.krx.co.kr/svc/apis/${service}?basDd=${date}`, {
        headers: { AUTH_KEY: authKey },
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
      const text = await res.text();
      const rows = res.ok ? (text.match(/"BAS_DD"/g) ?? []).length : 0;
      return { service, status: res.status, rows, message: res.ok ? "" : text.split(key).join("[가림]").slice(0, 120) };
    } catch (e) {
      return { service, status: 0, rows: 0, message: e instanceof Error ? e.name : "unknown" };
    }
  };
  const [wrongKey, ...withKey] = await Promise.all([
    call(SERVICES[0], "0".repeat(40)),
    ...SERVICES.map((s) => call(s, key)),
  ]);
  return { date, wrongKey, withKey };
}

type Row = Record<string, string>;

export async function GET(request: NextRequest) {
  if (process.env.VERCEL_ENV !== "preview") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const key = process.env.KRX_OPENAPI_KEY?.trim();
  if (!key) return NextResponse.json({ error: "KRX_OPENAPI_KEY 없음" }, { status: 500 });

  const q = request.nextUrl.searchParams;
  const date = q.get("date") ?? "";
  const market = q.get("market") ?? "";
  if (!/^\d{8}$/.test(date) || (market !== "kospi" && market !== "kosdaq")) {
    return NextResponse.json({ error: "date=YYYYMMDD, market=kospi|kosdaq" }, { status: 400 });
  }
  if (q.get("check") === "services") return NextResponse.json(await checkServices(key, date));
  const codes = (q.get("codes") ?? "").split(",").filter(Boolean);

  try {
    const res = await fetch(`${BASE}/${PATHS[market]}?basDd=${date}`, {
      headers: { AUTH_KEY: key },
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let rows: Row[] | undefined;
    try {
      rows = (JSON.parse(text) as { OutBlock_1?: Row[] }).OutBlock_1;
    } catch {
      // 아래에서 원문 앞부분을 돌려준다
    }
    if (!res.ok || !rows) {
      const message = text.split(key).join("[가림]").slice(0, 300);
      return NextResponse.json({ date, market, upstreamStatus: res.status, message }, { status: 502 });
    }
    return NextResponse.json({
      date,
      market,
      count: rows.length,
      fields: Object.keys(rows[0] ?? {}),
      sample: rows.slice(0, 2),
      picked: rows.filter((r) => codes.some((c) => r.ISU_CD?.includes(c))),
    });
  } catch (e) {
    const name = e instanceof Error ? e.name : "unknown";
    return NextResponse.json({ date, market, error: `호출 실패: ${name}` }, { status: 502 });
  }
}
