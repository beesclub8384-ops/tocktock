/**
 * 태양님이 댓글에 직접 긍정/부정/보류를 다는 API (정답 만들기) — proxy.ts 비밀번호 쿠키로 막는다.
 *
 * GET  ?date=YYYY-MM-DD : 그날 AI가 긍정·부정으로 나눈 댓글 전부 + 이미 단 정답
 *                         (AI 판단은 보내지 않는다 — 보고 나면 판단이 흔들리니까)
 * POST { commentId, label } : ant_gold 에 저장 (label: positive / negative / exclude=보류)
 */
import { NextResponse } from "next/server";
import { antTrendDb } from "@/lib/ant-trend/supabase";
import { SENTIMENTS } from "@/lib/ant-trend/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const db = antTrendDb();
  if (!db) return NextResponse.json({ error: "Supabase 설정 필요" }, { status: 500 });

  let date = new URL(request.url).searchParams.get("date");
  if (!date) {
    const { data: last, error: lErr } = await db
      .from("ant_comments")
      .select("kst_date")
      .in("sentiment", ["positive", "negative"])
      .order("kst_date", { ascending: false })
      .limit(1);
    if (lErr) return NextResponse.json({ error: lErr.message }, { status: 500 });
    date = last?.[0]?.kst_date ?? null;
  }
  if (!date) return NextResponse.json({ date: null, items: [] });

  const { data: rows, error } = await db
    .from("ant_comments")
    .select("id,text,ant_sources(name)")
    .eq("kst_date", date)
    .in("sentiment", ["positive", "negative"])
    .order("id")
    .limit(1000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const ids = (rows ?? []).map((r) => r.id);
  const { data: gold, error: gErr } = ids.length
    ? await db.from("ant_gold").select("comment_id,human_label").in("comment_id", ids)
    : { data: [] as { comment_id: string; human_label: string }[], error: null };
  if (gErr) return NextResponse.json({ error: gErr.message }, { status: 500 });
  const labels = new Map((gold ?? []).map((g) => [g.comment_id, g.human_label]));

  const items = (rows ?? []).map((r) => {
    const s = Array.isArray(r.ant_sources) ? r.ant_sources[0] : r.ant_sources;
    return { id: r.id, text: r.text, source: (s as { name?: string } | null)?.name ?? "", label: labels.get(r.id) ?? null };
  });
  return NextResponse.json({ date, items });
}

export async function POST(request: Request) {
  const db = antTrendDb();
  if (!db) return NextResponse.json({ error: "Supabase 설정 필요" }, { status: 500 });
  const body = (await request.json().catch(() => null)) as { commentId?: unknown; label?: unknown } | null;
  if (
    !body ||
    typeof body.commentId !== "string" ||
    typeof body.label !== "string" ||
    !(SENTIMENTS as readonly string[]).includes(body.label)
  ) {
    return NextResponse.json({ error: "commentId, label(positive/negative/exclude) 가 필요합니다" }, { status: 400 });
  }
  // 저장 당시 AI 판단도 같이 남긴다 (나중에 맞힌 비율 계산용)
  const { data: c, error: cErr } = await db.from("ant_comments").select("sentiment").eq("id", body.commentId).maybeSingle();
  if (cErr) return NextResponse.json({ error: cErr.message }, { status: 500 });
  if (!c) return NextResponse.json({ error: "없는 댓글입니다" }, { status: 404 });
  const { error } = await db.from("ant_gold").upsert(
    {
      comment_id: body.commentId,
      human_label: body.label,
      ai_category_at_label: c.sentiment ?? null,
      labeled_at: new Date().toISOString(),
    },
    { onConflict: "comment_id" },
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
