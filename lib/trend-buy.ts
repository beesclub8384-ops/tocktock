import { redis } from "@/lib/redis";
import type { TrendBuyDetail, TrendBuyList } from "@/lib/trend-buy-format";

/**
 * 추세선 매수가 — 읽기 전용.
 *
 * 계산과 저장은 GitHub Actions(.github/workflows/trend-buy.yml → scripts/trend-buy/build.py)가 매일 한다.
 * 여기서는 Redis 에서 읽기만 한다. 규칙 설명은 scripts/trend-buy/core.py 맨 위에 있다.
 * 가격 단위: 한국 = 원, 미국 = 달러 (분할 반영 종가, 배당 미반영).
 */
export const TREND_BUY_LIST_KEY = "trend-buy:list";
export const TREND_BUY_DETAIL_KEY = "trend-buy:detail";

export * from "@/lib/trend-buy-format";

/** 개발용: 저장소에 올리지 않은 계산 결과 파일로 화면을 확인할 때만 쓴다 (운영에서는 무시) */
async function localFile(): Promise<{ list: TrendBuyList; detail: Record<string, TrendBuyDetail> } | null> {
  const path = process.env.TREND_BUY_LOCAL_FILE;
  if (!path || process.env.VERCEL) return null;
  const { readFile } = await import("node:fs/promises");
  return JSON.parse(await readFile(path, "utf-8"));
}

export async function getTrendBuyList(): Promise<TrendBuyList | null> {
  const f = await localFile();
  if (f) return f.list;
  return redis.get<TrendBuyList>(TREND_BUY_LIST_KEY);
}

export async function getTrendBuyDetail(symbol: string): Promise<TrendBuyDetail | null> {
  const f = await localFile();
  if (f) return f.detail[symbol] ?? null;
  return redis.hget<TrendBuyDetail>(TREND_BUY_DETAIL_KEY, symbol);
}
