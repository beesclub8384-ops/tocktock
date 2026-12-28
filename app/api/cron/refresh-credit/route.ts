import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { CREDIT_CACHE_TAG, loadCreditPageData } from "@/lib/credit-data";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 평일 10:00 KST 즈음 — 빚투 자료를 새로 받아 점검하고, 모두 정상일 때만 저장분을 비운다.
 *
 * 2026-12-27: 예전에는 저장분을 비운 "직후" 같은 API 를 불러 점검했는데, 비우기는 이 함수가
 * 끝난 뒤에 실행되어 늘 옛 값을 보고 성공이라고 적었다. 이제 자료를 직접 새로 받아 점검한다.
 */
export async function GET(request: Request) {
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const timestamp = new Date().toISOString();
  try {
    const { data, failures } = await loadCreditPageData();
    const check = {
      loanDate: data.loans.at(-1)?.[0],
      loanDays: data.loans.length,
      ratioDate: data.ratio?.at(-1)?.[0] ?? null,
      ratio: data.ratio?.at(-1)?.[1] ?? null,
      kospiDate: data.kospi?.at(-1)?.[0] ?? null,
    };
    if (failures.length > 0) {
      console.error("[refresh-credit] 일부 자료 실패:", failures, check);
      return NextResponse.json({ success: false, failures, check, timestamp }, { status: 500 });
    }
    revalidateTag(CREDIT_CACHE_TAG, { expire: 0 });
    console.log("[refresh-credit] 점검 통과:", JSON.stringify(check)); // 성공도 남겨야 실행됐는지 확인할 수 있다
    return NextResponse.json({ success: true, check, timestamp });
  } catch (e) {
    console.error("[refresh-credit] 신용융자 자료 실패:", e);
    return NextResponse.json({ success: false, error: String(e), timestamp }, { status: 500 });
  }
}
