import { NextResponse } from "next/server";
import { getScan } from "@/lib/accumulation-scan";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    return NextResponse.json(await getScan());
  } catch {
    return NextResponse.json({ error: "자료를 받지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 503 });
  }
}
