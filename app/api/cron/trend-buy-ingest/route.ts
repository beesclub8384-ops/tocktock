import { NextResponse } from "next/server";
import { rejectReason } from "@/lib/github-oidc";
import { IS_PRODUCTION_REDIS, redis } from "@/lib/redis";
import {
  parseTrendBuySymbol,
  TREND_BUY_DETAIL_KEY,
  TREND_BUY_LIST_KEY,
  type TrendBuyDetail,
  type TrendBuyList,
} from "@/lib/trend-buy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 추세선 매수가 계산 결과 받기 — GitHub Actions 의 trend-buy.yml 만 보낼 수 있다(lib/github-oidc.ts).
 * Vercel cron 이 아니라 GitHub 가 POST 로 보낸다.
 *
 * 순서: 상세 묶음 여러 번({ detail }) → 마지막에 목록({ list }).
 * 목록은 상세가 모두 들어온 뒤에만 바꾼다. 중간에 끊기면 화면 목록은 앞선 날 값 그대로다.
 */
const REPO = "beesclub8384-ops/tocktock";
const CALLER = {
  audience: "tocktock-trend-buy",
  repository: REPO,
  repositoryId: "1159956316",
  workflowRef: `${REPO}/.github/workflows/trend-buy.yml@refs/heads/master`,
  ref: "refs/heads/master",
};
const MIN_ROWS = 2000;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(request: Request) {
  if (!IS_PRODUCTION_REDIS) return bad("운영에서만 받습니다", 403);
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return bad("인증이 필요합니다", 401);
  const reason = await rejectReason(token, CALLER).catch((e: unknown) => `확인 실패: ${e instanceof Error ? e.name : "?"}`);
  if (reason) {
    console.error("trend-buy ingest 거절:", reason);
    return bad("인증에 실패했습니다", 401);
  }

  let body: { detail?: Record<string, TrendBuyDetail>; list?: TrendBuyList };
  try {
    body = await request.json();
  } catch {
    return bad("JSON 본문이 필요합니다");
  }

  if (body.detail) {
    const items = Object.entries(body.detail);
    if (items.length === 0 || items.length > 500) return bad("상세 개수가 맞지 않습니다");
    for (const [k, v] of items) if (parseTrendBuySymbol(k) !== k || v?.symbol !== k || !Number.isFinite(v.price)) return bad(`상세 값이 이상합니다: ${k}`);
    await redis.hset(TREND_BUY_DETAIL_KEY, body.detail);
    return NextResponse.json({ ok: true, saved: items.length });
  }

  if (body.list) {
    const { meta, rows } = body.list;
    if (!meta?.updatedAt || !Array.isArray(rows) || rows.length < MIN_ROWS) return bad("목록이 너무 짧거나 형식이 다릅니다");
    const have = new Set(await redis.hkeys(TREND_BUY_DETAIL_KEY));
    const want = new Set(rows.map((r) => r[0]));
    const missing = [...want].filter((s) => !have.has(s));
    if (missing.length > 0) return bad(`상세가 없는 종목이 ${missing.length}개라 목록을 바꾸지 않았습니다`, 409);
    await redis.set(TREND_BUY_LIST_KEY, body.list);
    // 목록에서 빠진 종목(상장폐지 등)의 상세가 주소로 계속 열리지 않게 정리한다
    const old = [...have].filter((s) => !want.has(s));
    if (old.length > 0) await redis.hdel(TREND_BUY_DETAIL_KEY, ...old);
    return NextResponse.json({ ok: true, rows: rows.length, removed: old.length });
  }
  return bad("detail 이나 list 가 필요합니다");
}
