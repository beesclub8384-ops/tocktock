import { NextRequest, NextResponse } from "next/server";
import { getKisToken } from "@/lib/kis-client";

// 시험용(미리보기 전용): 삼성전자 과거 종가가 어디까지 조회되는지 확인. 조회만 하며 저장하지 않는다.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const URL_BASE =
  "https://openapi.koreainvestment.com:9443/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");

export async function GET(request: NextRequest) {
  if (process.env.VERCEL_ENV === "production") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const from = request.nextUrl.searchParams.get("from") ?? "";
  const to = request.nextUrl.searchParams.get("to") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return NextResponse.json({ error: "from, to: YYYY-MM-DD" }, { status: 400 });
  }
  try {
    const token = await getKisToken();
    const end = new Date(to + "T00:00:00Z");
    const rows = new Map<string, string>();
    const windows: string[] = [];
    // 한 번에 최대 100건이라 90일씩 나눠 조회한다(토요일 개장 시기에도 100건 미만).
    for (let s = new Date(from + "T00:00:00Z"); s <= end; s = new Date(s.getTime() + 90 * 86400000)) {
      const e = new Date(Math.min(s.getTime() + 89 * 86400000, end.getTime()));
      const qs = new URLSearchParams({
        FID_COND_MRKT_DIV_CODE: "J",
        FID_INPUT_ISCD: "005930",
        FID_INPUT_DATE_1: ymd(s),
        FID_INPUT_DATE_2: ymd(e),
        FID_PERIOD_DIV_CODE: "D",
        FID_ORG_ADJ_PRC: "1",
      });
      let note = "failed";
      for (let i = 0; i < 4; i++) {
        await sleep(120);
        const res = await fetch(`${URL_BASE}?${qs}`, {
          cache: "no-store",
          headers: {
            authorization: `Bearer ${token}`,
            appkey: process.env.KIS_APP_KEY ?? "",
            appsecret: process.env.KIS_APP_SECRET ?? "",
            tr_id: "FHKST03010100",
            custtype: "P",
          },
        });
        const j = (await res.json().catch(() => ({}))) as {
          rt_cd?: string; msg_cd?: string; output2?: Record<string, string>[];
        };
        if (j.rt_cd === "0") {
          let n = 0;
          for (const o of j.output2 ?? []) {
            if (!o.stck_bsop_date) continue;
            n++;
            rows.set(o.stck_bsop_date, `${o.stck_clpr},${o.acml_vol}`);
          }
          note = String(n);
          break;
        }
        note = `error ${res.status} ${j.msg_cd ?? ""}`;
        await sleep(1000);
      }
      windows.push(`${ymd(s)}:${note}`);
    }
    const data = [...rows].sort().map(([d, v]) => `${d},${v}`);
    return NextResponse.json({ count: data.length, windows, data });
  } catch (e) {
    console.error("samsung history test:", e);
    return NextResponse.json({ error: "조회 실패" }, { status: 500 });
  }
}
