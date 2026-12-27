/**
 * 투자자 동향 조회: /api/investor-flow?code=005930&start=2026-09-27[&end=2026-12-26]
 * 응답 형식은 lib/investor-flow-core.ts 의 InvestorFlowData. 끝날은 어제까지만 (당일 값은 확정 전).
 */
import { NextResponse } from "next/server";
import { loadInvestorFlow } from "@/lib/investor-flow-engine";
import { CODE_RE, HISTORY_START, isRealDate, kstDate } from "@/lib/investor-flow-core";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const code = (q.get("code") ?? "").trim().toUpperCase();
  const start = (q.get("start") ?? "").trim();
  const yesterday = kstDate(-1);
  const end = (q.get("end") ?? "").trim() || yesterday;

  if (!CODE_RE.test(code)) return fail("종목코드 6자리를 확인해 주세요.", 400);
  if (!isRealDate(start) || !isRealDate(end)) return fail("날짜를 다시 확인해 주세요.", 400);
  if (end > yesterday) return fail("끝나는 날은 어제까지 고를 수 있습니다.", 400);
  if (start > end) return fail("시작일이 끝나는 날보다 늦습니다.", 400);
  if (start < HISTORY_START) return fail("2023년 12월 1일부터 조회할 수 있습니다.", 400);

  const r = await loadInvestorFlow(code, start, end).catch((e: unknown) => {
    console.error("[investor-flow]", code, e);
    return "failed" as const;
  });
  if (r === "unknown") return fail("찾는 종목이 없습니다. 이름이나 종목코드를 확인해 주세요.", 404);
  if (r === "failed") return fail("자료를 받지 못했습니다. 잠시 후 다시 시도해 주세요.", 503);
  return NextResponse.json(r);
}
