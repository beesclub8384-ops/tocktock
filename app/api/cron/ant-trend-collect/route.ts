/**
 * 개미 동향 수집 cron — 매일 UTC 10:00 (KST 19:00).
 *
 * 1) KIS 시장별 투자자매매동향(일별)으로 코스피·코스닥 개인 순매수 (억원)
 * 2) FreeSIS 예탁금·미수금·반대매매 + 신용융자 (억원, T+1 공표)
 * 3) 유튜브 6개 채널 + 네이버 종목토론방 5종목 댓글
 *    (종토방은 지난 24시간 글을 훑어 종목마다 300개를 고르게 뽑는다)
 *
 * 한 단계가 실패해도 나머지는 돈다. 결과는 ant_runs 에 남는다.
 * 수동 실행: Authorization: Bearer $CRON_SECRET 로 GET.
 */
import { NextResponse } from "next/server";
import { collectAll } from "@/lib/ant-trend/jobs";
import { antTrendDb, logRun } from "@/lib/ant-trend/supabase";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  // CRON_SECRET 이 비어 있으면 "Bearer undefined" 가 통과하므로 먼저 막는다
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!antTrendDb()) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 가 설정되지 않음" },
      { status: 500 },
    );
  }
  const started = new Date();
  try {
    const { ok, detail } = await collectAll();
    await logRun("collect", started, ok, detail);
    return NextResponse.json({ ok, detail }, { status: ok ? 200 : 207 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logRun("collect", started, false, { error: msg });
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
