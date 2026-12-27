/**
 * 개미 동향 분류 cron — 매일 UTC 11:30 (KST 20:30).
 *
 * ⚠ Vercel Hobby 의 cron 은 "그 시(hour) 안 아무 때"에 돈다. 수집(10시대)과 같은 시간대에 두면
 *   분류가 수집보다 먼저 돌 수 있어서, 한 시간 뒤(11시대)로 떼어 놓았다.
 *
 * 1) 아직 분류 안 된 댓글을 긍정/부정/빼기 + 욕설 여부로 나눈다 (AI_PAUSED 면 건너뜀)
 * 2) 최근 10일 날짜별로 말·행동을 합쳐 네 칸 판정을 다시 계산한다
 * 3) 이번 주 사람 검사 표본(50개)이 모자라면 채운다
 *
 * 시간 제한(300초) 안에 못 끝낸 댓글은 다음 실행 때 이어서 분류한다.
 */
import { NextResponse } from "next/server";
import { classifyPending, ensureWeeklyReviewSample, summarizeRecent } from "@/lib/ant-trend/jobs";
import { antTrendDb, logRun } from "@/lib/ant-trend/supabase";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** 분류는 220초까지만 새 묶음을 시작한다 (나머지 시간은 판정 계산용) */
const CLASSIFY_BUDGET_MS = 220_000;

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
  const detail: Record<string, unknown> = {};
  const errors: string[] = [];
  try {
    const c = await classifyPending(started.getTime() + CLASSIFY_BUDGET_MS);
    detail.classified = c.classified;
    if (c.paused) detail.aiPaused = true;
    if (c.failedBatches.length) errors.push(...c.failedBatches.map((m) => `classify: ${m}`));
    // 참고 가격을 못 받으면 "10만 간다" 같은 댓글을 제대로 못 읽으니 오류로 남긴다
    if (c.priceErrors.length) errors.push(...c.priceErrors.map((m) => `price: ${m}`));
  } catch (e) {
    errors.push(`classify: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    detail.summaryDays = await summarizeRecent();
  } catch (e) {
    errors.push(`summary: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    detail.reviewAdded = await ensureWeeklyReviewSample();
  } catch (e) {
    errors.push(`review: ${e instanceof Error ? e.message : String(e)}`);
  }
  detail.errors = errors;
  const ok = errors.length === 0;
  await logRun("classify", started, ok, detail);
  return NextResponse.json({ ok, detail }, { status: ok ? 200 : 207 });
}
