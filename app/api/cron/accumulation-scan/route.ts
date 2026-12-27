/**
 * 조건으로 찾은 종목(외국인·기관은 사고 개인은 판 종목) 계산 cron — 평일 KST 07시대.
 * Vercel Cron은 GET 요청을 보내므로 반드시 GET으로 export.
 */

import { NextResponse } from "next/server";
import { runScan } from "@/lib/accumulation-scan";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (
    process.env.CRON_SECRET &&
    authHeader !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const r = await runScan();
    console.log(`[accumulation-scan] ${r.endDate} 기준 ${r.checked}종목 중 ${r.signals.length}개, 뺀 종목 ${r.excluded}`);
    return NextResponse.json({ ok: true, endDate: r.endDate, checked: r.checked, count: r.signals.length });
  } catch (e) {
    console.error("[accumulation-scan]", e);
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}
