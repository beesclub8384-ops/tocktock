/**
 * 주간 사람 검사 API — proxy.ts 에서 /reports 와 같은 비밀번호 쿠키로 막는다.
 *
 * GET  : 이번 주 검사 표본 + 지난 주들의 맞은 비율
 * POST : { commentId, isCorrect, humanCategory? } 저장
 */
import { NextResponse } from "next/server";
import { antTrendDb } from "@/lib/ant-trend/supabase";
import { SENTIMENTS } from "@/lib/ant-trend/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = antTrendDb();
  if (!db) return NextResponse.json({ error: "Supabase 설정 필요" }, { status: 500 });

  const { data: weeks, error: wErr } = await db
    .from("ant_reviews")
    .select("week_start")
    .order("week_start", { ascending: false })
    .limit(1);
  if (wErr) return NextResponse.json({ error: wErr.message }, { status: 500 });
  const ws = weeks?.[0]?.week_start ?? null;
  if (!ws) return NextResponse.json({ weekStart: null, items: [], history: [] });

  const { data: items, error } = await db
    .from("ant_reviews")
    .select("comment_id,ai_category,human_category,is_correct,ant_comments(text,kst_date,has_profanity,ant_sources(name))")
    .eq("week_start", ws)
    .order("comment_id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: all, error: aErr } = await db
    .from("ant_reviews")
    .select("week_start,is_correct")
    .not("is_correct", "is", null);
  if (aErr) return NextResponse.json({ error: aErr.message }, { status: 500 });
  const hist = new Map<string, { total: number; correct: number }>();
  for (const r of all ?? []) {
    const h = hist.get(r.week_start) ?? { total: 0, correct: 0 };
    h.total += 1;
    if (r.is_correct) h.correct += 1;
    hist.set(r.week_start, h);
  }
  const history = [...hist.entries()]
    .map(([week, h]) => ({ week, ...h }))
    .sort((a, b) => b.week.localeCompare(a.week));

  return NextResponse.json({ weekStart: ws, items: items ?? [], history });
}

export async function POST(request: Request) {
  const db = antTrendDb();
  if (!db) return NextResponse.json({ error: "Supabase 설정 필요" }, { status: 500 });
  const body = (await request.json().catch(() => null)) as {
    commentId?: unknown;
    isCorrect?: unknown;
    humanCategory?: unknown;
  } | null;
  if (!body || typeof body.commentId !== "string" || typeof body.isCorrect !== "boolean") {
    return NextResponse.json({ error: "commentId, isCorrect 가 필요합니다" }, { status: 400 });
  }
  const human =
    typeof body.humanCategory === "string" && (SENTIMENTS as readonly string[]).includes(body.humanCategory)
      ? body.humanCategory
      : null;
  if (!body.isCorrect && !human) {
    return NextResponse.json({ error: "틀렸다면 맞는 쪽(긍정/부정/빼기)을 골라 주세요" }, { status: 400 });
  }
  const { data: saved, error } = await db
    .from("ant_reviews")
    .update({
      is_correct: body.isCorrect,
      human_category: body.isCorrect ? null : human,
      reviewed_at: new Date().toISOString(),
    })
    .eq("comment_id", body.commentId)
    .select("comment_id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!saved?.length) return NextResponse.json({ error: "검사 표본에 없는 댓글입니다" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
