import { NextResponse } from "next/server";
import { collectKr } from "@/lib/price-history";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * 한국 일별 시세 예비 수집 — 월~토 22:00 KST. 본 수집은 GitHub Actions 의 price-history.yml 이다.
 * GitHub 예약이 돌지 않은 날에도 한국 공식 자료는 이어지게 한다. 이미 있는 날은 건너뛴다.
 * 휴장 여부는 여기서 정하지 않는다(거래일 목록을 넘기지 않으면 0건인 날은 "기다림"으로 남는다).
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const r = await collectKr(140_000, new Set());
    console.log("한국 시세 예비 수집:", JSON.stringify(r));
    return NextResponse.json(r, { status: r.errors.length > 0 ? 500 : 200 });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("한국 시세 예비 수집 실패:", error);
    return NextResponse.json({ error }, { status: 500 });
  }
}
