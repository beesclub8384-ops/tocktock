import { NextResponse } from "next/server";
import { IS_PRODUCTION_REDIS, redis } from "@/lib/redis";
import { isConnected, sendTelegram } from "@/lib/trend-alert";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 텔레그램 연결 시험. 비밀번호는 proxy.ts 가 확인한다 */
export async function POST() {
  if (!IS_PRODUCTION_REDIS) return NextResponse.json({ error: "운영 화면에서만 보낼 수 있습니다" }, { status: 403 });
  if (!isConnected()) return NextResponse.json({ error: "아직 텔레그램이 연결되지 않았습니다" }, { status: 409 });
  if (!(await redis.set("trend-buy:alert:test-lock", 1, { nx: true, ex: 20 }))) return NextResponse.json({ error: "방금 보냈습니다. 잠시 뒤에 다시 눌러 주세요" }, { status: 429 });
  try {
    await sendTelegram("[톡톡 추세선 알림] 연결이 잘 됐습니다.\n종가가 하단선이나 저점선에 가까워지면 이곳으로 알려 드립니다.");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "보내지 못했습니다" }, { status: 502 });
  }
}
