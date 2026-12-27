import { after, NextResponse } from "next/server";
import { collectIndicators, FRED_IDS, preferNewerSaved, toLastGood } from "@/lib/global-indicators";
import { redis } from "@/lib/redis";
import { isSiteOriginSeries } from "@/lib/site-source-config";
import type { GlobalIndicatorsResponse, LastGoodValue } from "@/lib/types/global-indicators";

// 원출처 수집은 Redis 와 no-store 요청을 써서 빌드 때 만들 수 없다 → 요청 때 실행하고 CDN 에 보관한다
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 지표별 마지막으로 받은 값 (Redis 해시 — 지표마다 따로 써서 동시 요청이 서로 덮어쓰지 않는다) */
const LAST_GOOD_KEY = "global-indicators:last-good:v2";

export async function GET() {
  try {
    const { data, settled } = await collectIndicators();
    after(() => settled);

    const failed = data.filter((d) => d.value === null);
    const good = toLastGood(data);
    if (failed.length > 0 || data.some((d) => d.id === "jolts" && d.manual)) {
      try {
        // 보관소가 안 될 때 재시도로 9초씩 걸리지 않게 2초만 기다린다
        const saved = await Promise.race([
          redis.hgetall<Record<string, LastGoodValue>>(LAST_GOOD_KEY),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("2초 안에 받지 못함")), 2_000)),
        ]);
        for (const d of data) preferNewerSaved(d, saved?.[d.id]);
        for (const d of failed) {
          const g = saved?.[d.id];
          if (g && Number.isFinite(g.value)) d.lastGood = g;
        }
      } catch (err) {
        console.error("global-indicators: 보관값 읽기 실패:", err);
      }
    }
    if (Object.keys(good).length > 0) {
      after(async () => {
        try {
          await redis.hset(LAST_GOOD_KEY, good);
        } catch (err) {
          console.error("global-indicators: 보관값 저장 실패:", err);
        }
      });
    }

    // 실패가 섞인 응답을 1시간 붙잡아 두지 않는다: 전부 성공 1시간 / 일부 실패 1분 / 외부 자료 전부 실패 보관 안 함
    const external = data.filter((d) => !d.manual);
    const cache = failed.length === 0
      ? "public, s-maxage=3600, stale-while-revalidate=600"
      : external.every((d) => d.value === null)
        ? "no-store"
        : "public, s-maxage=60, stale-while-revalidate=600";

    const body: GlobalIndicatorsResponse = {
      data,
      dataSource: FRED_IDS.some((id) => !isSiteOriginSeries(id)) ? "fred" : "origin",
      fetchedAt: new Date().toISOString(),
    };
    return NextResponse.json(body, { headers: { "Cache-Control": cache } });
  } catch (error) {
    console.error("global-indicators API error:", error);
    return NextResponse.json({ error: "Failed to fetch global indicators" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
