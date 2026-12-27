import { NextResponse } from "next/server";
import { rejectReason } from "@/lib/github-oidc";
import { IS_PRODUCTION_REDIS } from "@/lib/redis";
import { closeHashOf, collectKr, listPriceDays, readPriceDay, savePriceDay } from "@/lib/price-history";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * 전 종목 일별 시세 창구 — GitHub Actions 의 price-history.yml 만 부를 수 있다(lib/github-oidc.ts).
 *  { op: "kr", openDays }            한국: 서버가 공식 자료에서 빠진 날을 직접 받는다
 *  { op: "days", market }            장부
 *  { op: "get", market, date }       저장된 하루치
 *  { op: "put", date, csv, info }    미국 하루치 저장
 */
const REPO = "beesclub8384-ops/tocktock";
const CALLER = {
  audience: "tocktock-price-history",
  repository: REPO,
  repositoryId: "1159956316",
  workflowRef: `${REPO}/.github/workflows/price-history.yml@refs/heads/master`,
  ref: "refs/heads/master",
};
const US_HEAD = "symbol,open,high,low,close,volume,split,check";
const US_MIN_ROWS = 4500;
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(request: Request) {
  if (!IS_PRODUCTION_REDIS) return bad("운영에서만 받습니다", 403);
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return bad("인증이 필요합니다", 401);
  const reason = await rejectReason(token, CALLER).catch((e: unknown) => `확인 실패: ${e instanceof Error ? e.name : "?"}`);
  if (reason) {
    console.error("price-history ingest 거절:", reason);
    return bad("인증에 실패했습니다", 401);
  }
  const body = await request.json().catch(() => null);
  try {
    if (body?.op === "kr") {
      if (!Array.isArray(body.openDays) || body.openDays.length < 1600 || !body.openDays.every(isDay)) return bad("한국 거래일 목록이 필요합니다");
      return NextResponse.json(await collectKr(140_000, new Set(body.openDays)));
    }
    if (body?.op === "days" && (body.market === "KR" || body.market === "US")) return NextResponse.json({ days: await listPriceDays(body.market) });
    if (body?.op === "get" && (body.market === "KR" || body.market === "US") && isDay(body.date)) {
      return NextResponse.json({ csv: await readPriceDay(body.market, body.date) });
    }
    if (body?.op === "put" && isDay(body.date) && typeof body.csv === "string") {
      const lines = body.csv.trimEnd().split("\n");
      if (lines.shift() !== US_HEAD) return bad("열 이름이 다릅니다");
      const rows = lines.map((l: string) => l.split(","));
      const wrong = rows.find((r: string[]) => r.length !== 8 || !/^[A-Z]+(-[A-Z]+)?$/.test(r[0]) || !(Number(r[4]) > 0));
      if (wrong) return bad(`값이 이상합니다: ${wrong.join(",").slice(0, 100)}`);
      if (new Set(rows.map((r: string[]) => r[0])).size !== rows.length) return bad("같은 종목이 두 번 있습니다");
      const old = (await listPriceDays("US", body.date)).find((d) => d.date === body.date);
      if (rows.length < Math.max(US_MIN_ROWS, old?.rows ?? 0)) return bad(`종목이 ${rows.length}개뿐이라 저장하지 않았습니다`, 409);
      await savePriceDay("US", body.date, body.csv, closeHashOf(rows.map((r: string[]) => [r[0], r[4]])), rows.length, body.info ?? {});
      return NextResponse.json({ ok: true, rows: rows.length });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : "알 수 없는 오류";
    console.error("price-history:", msg);
    return bad(msg, 500);
  }
  return bad("요청 형식이 다릅니다");
}
