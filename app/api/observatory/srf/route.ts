import { NextResponse } from "next/server";
import { nyFedAttribution } from "@/app/observatory/source-notices";
import { collectSrf, loadSrf, SRF_SERIES_ID } from "@/lib/observatory-srf";
import {
  evaluateSrf,
  SRF_ALERT_DAYS,
  SRF_LOOKBACK_DAYS,
  SRF_MIN_USAGE_BILLIONS,
  SRF_WARN_DAYS,
  type ObservatoryStatus,
  type SrfPoint,
  tailFiringStats,
  FIRING_REGIME_START,
  type FiringStats,
} from "@/lib/observatory-constants";

import { guardStatus, srfReasons } from "@/lib/observatory-reasons";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export interface SrfResponse {
  /** 뉴욕 연은 이용 약관이 요구하는 출처 표기 (app/observatory/source-notices.tsx) */
  attribution: string;
  /** 발동 비율 — 각 시점에 같은 판정 함수를 적용 (관측소 작업 규칙 4). 제도 시작 전 구간은 뺀다(FIRING_REGIME_START, 미션 7) */
  firing: FiringStats;
  series: SrfPoint[];
  latest: SrfPoint | null;
  /** 자료가 없어 확인하지 못하면 null ("정상" 이 아니다) */
  status: ObservatoryStatus | null;
  usedDays: number;
  maxUsage: number;
  seriesId: string;
  thresholds: {
    lookbackDays: number;
    warnDays: number;
    alertDays: number;
    /** 이 값(십억 달러) 미만은 사용으로 세지 않는다 */
    minUsageBillions: number;
  };
  lastUpdated: string;
}

export async function GET() {
  try {
    let series = await loadSrf();

    // 아직 cron 이 한 번도 안 돈 상태면 이 요청에서 한 번 채운다.
    // (첫 배포 직후 페이지가 빈 화면으로 보이는 것을 막는다)
    if (series.length === 0) {
      try {
        await collectSrf();
        series = await loadSrf();
      } catch (e) {
        console.error("[observatory/srf] 최초 수집 실패:", e);
      }
    }

    const verdict = evaluateSrf(series);

    const body: SrfResponse = {
      attribution: nyFedAttribution(),
      firing: tailFiringStats(series.map((p) => p.date), series, (t) => evaluateSrf(t).status, FIRING_REGIME_START.srf),
      series,
      latest: verdict.latest,
      status: guardStatus(verdict.status, srfReasons(verdict)),
      usedDays: verdict.usedDays,
      maxUsage: verdict.maxUsage,
      seriesId: SRF_SERIES_ID,
      thresholds: {
        lookbackDays: SRF_LOOKBACK_DAYS,
        warnDays: SRF_WARN_DAYS,
        alertDays: SRF_ALERT_DAYS,
        minUsageBillions: SRF_MIN_USAGE_BILLIONS,
      },
      lastUpdated: new Date().toISOString(),
    };

    return NextResponse.json(body);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
