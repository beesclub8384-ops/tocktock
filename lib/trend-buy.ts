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
/** 지금 화면에 쓰는 상세 묶음(해시)의 이름. 목록과 함께 한 번에 바뀐다 */
export const TREND_BUY_CURRENT_KEY = "trend-buy:current";
export interface TrendBuyCurrent {
  v?: number;
  detailKey: string;
  updatedAt: string;
  krDate: string | null;
  usDate: string | null;
}

export * from "@/lib/trend-buy-format";

/** 개발용: 저장소에 올리지 않은 계산 결과 파일로 화면을 확인할 때만 쓴다 (운영에서는 무시) */
async function localFile(): Promise<{ list: TrendBuyList; detail: Record<string, TrendBuyDetail> } | null> {
  const path = process.env.TREND_BUY_LOCAL_FILE;
  if (!path || process.env.VERCEL) return null;
  const { readFile } = await import("node:fs/promises");
  return JSON.parse(await readFile(path, "utf-8"));
}

/** 저장 형식 번호. 있던 칸을 바꾸면 여기와 build.py 의 VERSION 을 같이 올린다. 옛 형식은 없는 것으로 본다. 끝에 덧붙이기만 할 때는 올리지 않는다(새 계산이 올 때까지 화면이 비지 않게) */
export const TREND_BUY_VERSION = 2;

export async function getTrendBuyList(): Promise<TrendBuyList | null> {
  const f = await localFile();
  if (f) return f.list;
  const list = await redis.get<TrendBuyList>(TREND_BUY_LIST_KEY);
  return list?.meta.v === TREND_BUY_VERSION ? list : null;
}

export async function getTrendBuyDetail(symbol: string): Promise<{ detail: TrendBuyDetail; current: TrendBuyCurrent | null } | null> {
  const f = await localFile();
  if (f) return f.detail[symbol] ? { detail: f.detail[symbol], current: { detailKey: "", ...f.list.meta } } : null;
  const now = await redis.get<TrendBuyCurrent>(TREND_BUY_CURRENT_KEY);
  const detail = await redis.hget<TrendBuyDetail>(now?.detailKey ?? TREND_BUY_DETAIL_KEY, symbol);
  return detail && now?.v === TREND_BUY_VERSION ? { detail, current: now } : null;
}
