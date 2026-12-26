import { NextResponse } from "next/server";
import { collectSofrIorb } from "@/lib/observatory-sofr-iorb";
import { collectSrf } from "@/lib/observatory-srf";
import { collectDiscountWindow } from "@/lib/observatory-discount-window";
import { collectRrp } from "@/lib/observatory-rrp";
import { collectReserves } from "@/lib/observatory-reserves";
import { collectMarketIndex } from "@/lib/observatory-market-index";
import { isOriginSource, MARKET_INDEX_COLLECTION } from "@/lib/observatory-source-config";
import { originFetchLog, warmOriginReleases } from "@/lib/observatory-origin";
import { IS_PRODUCTION_REDIS, redis } from "@/lib/redis";
// 관측소 2 — FDIC 분기 보고서 (FRED 아님)
import {
  collectUnrealizedLosses,
  fetchLatestWorkbook,
} from "@/lib/observatory-banks";
import { collectFhlb } from "@/lib/observatory-fhlb";
import {
  collectDepositFlightQuarterly,
  collectDepositFlightWeekly,
} from "@/lib/observatory-deposit-flight";
import {
  collectCreConcentration,
  collectCreSizeSplit,
} from "@/lib/observatory-cre";
// 관측소 3 — CFTC TFF 보고서 (FRED 아님)
import { collectBasisTrade } from "@/lib/observatory-basis-trade";
import { collectNbfiLoans } from "@/lib/observatory-nbfi-loans";
// 관측소 4 — 재무부 Fiscal Data + TreasuryDirect(2026-10-21 이후 보강, 미션 13) · 연준 H.15 · 재무부 TIC
import { collectAuctions } from "@/lib/observatory-treasury-auctions";
import { collectYields } from "@/lib/observatory-rate-vol";
import { collectTic } from "@/lib/observatory-tic";
// 관측소 5 — 연준 GZ 신용 스프레드 · FRED CORBLACBS
import { collectChargeOffs, collectGz } from "@/lib/observatory-credit";
// 관측소 6 — SEC XBRL 공시
import { collectCapex } from "@/lib/observatory-capex";
// 미션 3 — 연준 SCOOS(관측소 3) · 뉴욕 연은 딜러 통계(관측소 4)
import { collectScoos } from "@/lib/observatory-scoos";
import { collectDealers } from "@/lib/observatory-dealers";
// 미션 13 — 오래된 자료 경고. 카드와 같은 스냅샷·같은 기준(lib/observatory-freshness.ts)을 쓴다
import { loadSnapshots } from "@/app/observatory/snapshots";
import { describeStalePart } from "@/lib/observatory-freshness";
// 업그레이드 1단계 — 그날 실제 판정 기록
import { isStatusLog, nextStatusLog, STATUS_LOG_KEY, type StatusObservation } from "@/lib/observatory-status-log";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * cron 실행 요약 보관 (미션 13). Vercel Hobby 는 실행 로그를 1시간 남짓만 보관해, 2026-12-07 실행에서 역레포·SRF·SOFR 이
 * 왜 새 값을 못 받았는지 다음 날 확인할 수 없었다(결정 로그 25-4). 그래서 실행마다 errors·warnings·시간을 최근 30회분
 * Redis 에 남긴다. 값이 작아(실행 하나 수 KB) 용량 부담은 없다.
 */
const CRON_RUN_LOG_KEY = "observatory:cron-runs";
const CRON_RUN_LOG_KEEP = 30;
interface CronRunLog {
  at: string;
  elapsedMs: number;
  errors: Record<string, string>;
  warnings: { indicator: string; date: string; message: string }[];
  timings: Record<string, number>;
}

/** 무거운 수집을 새로 시작하지 않는 경과 시간 (maxDuration 60초 중 저장·응답 여유 15초) — 미션 7 */
const TIME_BUDGET_MS = 45_000;
/** 시작한 무거운 수집도 이 시점까지만 기다린다 */
const HARD_DEADLINE_MS = 55_000;

/**
 * 관측소 전체 지표 수집 — 지금 6개 관측소 · 지표 20개
 *   관측소 1 배관: SOFR·RRP·SRF(뉴욕 연은)·IORB·재할인 창구·지급준비금(연준 이사회 원출처)
 *   관측소 2 은행(연준 이사회 원출처 + FDIC 분기 워크북): 채권 미실현손실 · FHLB · 예금 유출 · CRE
 *   관측소 3 그림자금융: 국채 베이시스 트레이드 대리 지표(CFTC TFF) ·
 *                        은행의 비예금 금융기관 대출(연준 이사회 H.8)
 *   관측소 4 국채시장: 입찰 응찰 배율·딜러 비중(재무부 Fiscal Data + TreasuryDirect 보강, 한 번 받아 둘이 같이 씀) ·
 *                      10년물 금리 변동성(연준 이사회 H.15) · 해외 보유(재무부 TIC)
 *   관측소 5 신용의 벽: GZ 신용 스프레드(연준 이사회 CSV) · 기업대출 상각률(연준 이사회 CHGDEL)
 *   관측소 6 신참 결절점: 대형 기술기업 5곳 설비투자(SEC XBRL, 회사별 요청 5번)
 *   + 관측소 3 헤지펀드 조달 조건(연준 SCOOS XML zip) · 관측소 4 딜러 국채 보유(뉴욕 연은 API)
 *   (차트 오버레이용 나스닥·S&P 500 수집은 미션 5부터 꺼짐 — MARKET_INDEX_COLLECTION)
 *
 * ⚠ 경로 이름이 sofr-iorb 로 남아 있지만 관측소 지표를 모두 여기서 모은다.
 *   경로를 바꾸면 vercel.json 의 cron path 도 같이 바꿔야 하고, 한쪽만 고치면
 *   cron 이 조용히 404 로 죽는다. 그래서 이름은 그대로 두고 지표만 추가한다.
 *   새 지표가 늘어도 이 파일에 수집 함수를 하나 더 붙이면 된다.
 *
 * 실행 시간 (maxDuration 60초): 미션 6부터 연준 발표 zip 은 바뀐 날만 받는다(ETag → 304). 바뀐 묶음이 없는 날 로컬 프로덕션
 *   약 7~8초·원출처 약 0.38MB(대부분 SOFR 연도별 요청), 6개 모두 바뀐 날 약 60MB. 응답의 originFetches 에 요청별 용량·시간을 남긴다.
 *   배포 실측은 결정 로그 18-6.
 *   관측소 4·5 수집기는 관측소별로 동시에 받는다. 무거운 수집(Z.1 을 보는 FHLB, FDIC 워크북 셋, SEC 설비투자)은
 *   맨 뒤에 두고, 경과 시간이 TIME_BUDGET_MS 를 넘으면 건너뛰어 warnings 에 남긴다(미션 7, 결정 로그 19-5).
 *   응답의 timings·elapsedMs 로 수집기별 시간을 볼 수 있다.
 *
 * Vercel Cron 은 GET 으로 호출한다 — 반드시 GET (POST 로 만들면 405 무음 실패)
 * 평일 UTC 13:00 (KST 22:00) 실행.
 * SOFR 은 미국 기준 다음 영업일 오전 8시경 발표되므로 이 시각이면 최신치가 확보된다.
 */
export async function GET(request: Request) {
  // 기존 cron 인증 방식과 동일: CRON_SECRET 설정 시 Bearer 검증
  const authHeader = request.headers.get("authorization");
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // 연준 발표 묶음(원출처)을 미리 동시에 받기 시작한다 — 아래 수집기들이 같은 결과를 기다린다(미션 5)
  // Z.1(분기 약 38MB)은 FHLB 만 쓰므로 미리 받지 않는다. FHLB 가 맨 뒤 시간 예산 안에서 받는다(미션 7 독립 검증 지적 5)
  warmOriginReleases(isOriginSource, ["Z1"]);

  // 지표마다 따로 잡는다. 한쪽이 실패해도 다른 쪽은 저장된다
  const results: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  // 실패는 아니지만 사람이 확인해 볼 일. HTTP 상태에는 영향을 주지 않는다
  const warnings: { indicator: string; date: string; message: string }[] = [];
  // 수집기별 걸린 시간(밀리초) — 시간 예산 점검용 (미션 7)
  const timings: Record<string, number> = {};
  const startedAt = Date.now();
  const today = new Date().toISOString().slice(0, 10);

  /**
   * 수집기 하나를 독립 try/catch 로 돌린다.
   * heavy(무거운 수집)는 맨 뒤에 돌리고, 시작 시점에 경과 시간이 TIME_BUDGET_MS 를 넘었으면 건너뛰어
   * warnings 에 남긴다. 저장된 값은 그대로이고 수집기가 마지막 저장분부터 이어 받으므로 다음 실행에서 채워진다.
   * 가벼운 수집도 포함해 모든 수집기는 HARD_DEADLINE_MS 까지만 기다리고, 넘으면 errors 에 남긴다(원출처 한 곳이
   * 멈춰도 60초에 함수가 끊겨 응답 전체를 잃지 않게). 저장은 수집기마다 한 번에 하므로 반쯤 저장되는 일은 없다.
   * ⚠ 기다리지 않은 수집기는 뒤에서 계속 돌아 응답 뒤에 저장할 수도 있다(함수가 끊기기 전이면). 그 경우
   *   errors 에는 시간 초과로 남지만 저장값은 새것일 수 있다 — 다음 실행 결과로 확인한다.
   */
  const run = async (name: string, fn: () => Promise<unknown>, heavy = false): Promise<void> => {
    const elapsed = Date.now() - startedAt;
    if (heavy && elapsed > TIME_BUDGET_MS) {
      warnings.push({
        indicator: name,
        date: today,
        message: `경과 ${(elapsed / 1000).toFixed(1)}초로 시간 예산 ${TIME_BUDGET_MS / 1000}초를 넘어 이번에는 건너뜀 — 저장된 값은 그대로, 다음 실행에서 이어 받음`,
      });
      return;
    }
    const t0 = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      results[name] = await Promise.race([
        fn(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`cron 시작 뒤 ${HARD_DEADLINE_MS / 1000}초 안에 끝나지 않아 기다리지 않음(시간 안전장치)`)),
            Math.max(0, HARD_DEADLINE_MS - elapsed)
          );
        }),
      ]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`[observatory] ${name} 수집 실패:`, error);
      errors[name] = detail;
    } finally {
      clearTimeout(timer);
      timings[name] = Date.now() - t0;
    }
  };

  // ⚠ 관측소 2 의 분기 지표 셋(채권 미실현손실 · 예금 유출 · CRE)이 **같은
  //   2.6MB 워크북**을 본다. 각자 받으면 이 cron 한 번에 세 번 받는다.
  //   여기서 한 번만 받아 셋에 나눠 준다. 셋 다 분기 판단으로 건너뛰면
  //   이 함수는 호출되지 않아 HTTP 도 발생하지 않는다 (지연 평가).
  let workbookOnce: ReturnType<typeof fetchLatestWorkbook> | null = null;
  const getWorkbook = () => (workbookOnce ??= fetchLatestWorkbook());

  // ── 가벼운 수집 (원출처 묶음은 위에서 미리 받기 시작했다) ──
  await run("sofrIorb", collectSofrIorb);
  await run("srf", collectSrf);
  // 재할인 창구는 주간(수요일 기준) 시리즈다. 매일 돌려도 새 값은 주 1회만 들어온다.
  // 연준 H.4.1 발표가 목요일 미국 동부 오후라 이 cron(UTC 13:00) 기준으로는
  // 금요일 실행에서 그 주 수요일 값이 처음 잡힌다 — 정상이다.
  await run("discountWindow", collectDiscountWindow);
  // RRP 는 일간, 지급준비금은 주간(수요일 기준)이다. 주간 쪽은 매일 돌려도
  // 새 값이 주 1회만 들어온다 — 재할인 창구와 같다.
  await run("rrp", collectRrp);
  await run("reserves", collectReserves);
  // 관측소 2 — 예금 유출 주간 파트(H.8)와 CRE 규모별 연체율(CHGDEL). 분기 파트·집중도는 워크북이라 뒤로 보낸다
  await run("depositFlightWeekly", collectDepositFlightWeekly);
  await run("creSizeSplit", collectCreSizeSplit);
  // 관측소 3 — 국채 베이시스(CFTC). 주간 지표라 매일 돌려도 새 값은 주 1회다.
  // CFTC 발표(금 15:30 ET)가 이 cron(UTC 13:00)보다 늦어 월요일 실행에서
  // 그 주 화요일 값이 처음 잡힌다 — 정상이다.
  await run("basisTrade", collectBasisTrade);
  // 관측소 3 — 은행의 NDFI 대출(H.8). 과거 값이 사후 개정되는 시리즈라
  // 매번 전체(약 600건)를 받아 덮어쓴다. H.8 발표(금 16:15 ET)가 이 cron 보다
  // 늦어 월요일 실행에서 그 전주 수요일 값이 처음 잡힌다 — 정상이다.
  await run("nbfiLoans", collectNbfiLoans);
  const nbfi = results.nbfiLoans as Awaited<ReturnType<typeof collectNbfiLoans>> | undefined;
  for (const s of nbfi?.recentSurges ?? []) {
    warnings.push({
      indicator: "nbfi-loans",
      date: s.date,
      message: `주간 변화 ${s.changeBillions.toFixed(1)}십억 달러 — 재분류 표 날짜와 겹치지 않는 큰 변화. 재분류 여부 확인 필요`,
    });
  }
  // 관측소 4 — 세 출처가 서로 독립이라 **동시에** 받는다 (입찰 원자료만 약 1MB, 실측 4~5초).
  await Promise.all([
    run("treasuryAuctions", collectAuctions),
    run("rateVolatility", collectYields),
    run("foreignHoldings", collectTic),
  ]);
  // 관측소 5 · 미션 3 출처 — 서로 독립이라 동시에 받는다. 과거 값이 고쳐질 수 있어 전체를 덮어쓴다
  await Promise.all([
    run("gzSpread", collectGz),
    run("businessChargeOffs", collectChargeOffs),
    run("scoosHedgeFund", collectScoos),
    run("dealerTreasuryPositions", collectDealers),
  ]);

  // ── 무거운 수집 (맨 뒤, 시간 예산 점검) — 미션 7 ──
  //  - FHLB: 분기 Z.1 묶음(약 38MB)을 본다. Z.1 이 바뀐 날만 실제로 받는다(평소 304). 미리 받지 않으므로 여기서 받는다.
  //  - 채권 미실현손실 · 예금 유출 분기 · CRE 집중도: FDIC 워크북(2.6MB). 새 분기가 나올 때만 받는다.
  //  - 대형 기술기업 설비투자: SEC XBRL 회사별 요청 5번.
  await Promise.all([
    run("fhlb", collectFhlb, true),
    run("unrealizedLosses", () => collectUnrealizedLosses(false, getWorkbook), true),
    run("depositFlightQuarterly", () => collectDepositFlightQuarterly(false, getWorkbook), true),
    run("creConcentration", () => collectCreConcentration(false, getWorkbook), true),
    run("bigtechCapex", collectCapex, true),
  ]);

  // 주가지수(SP500·NASDAQCOM)는 미션 5부터 수집하지 않는다 — FRED 등급 "사전 승인 필요" 시리즈이고 화면에서도
  // 쓰지 않는다(미션 4). 코드는 남겨 두고 lib/observatory-source-config.ts 의 MARKET_INDEX_COLLECTION 으로 끈다.
  if (MARKET_INDEX_COLLECTION) {
    await run("marketIndex", collectMarketIndex);
  }

  // 이번 실행이 끝난 뒤 화면에 보일 판정 (아래 점검에서 읽고, 판정 기록이 같은 것을 쓴다)
  let observed: Record<string, StatusObservation> | null = null;

  // ── 오래된 자료 점검 (미션 13) ──
  // 수집이 끝난 뒤 저장값 기준으로, 화면 카드와 같은 기준으로 지연 지표를 warnings 에 남긴다.
  // 실패하거나 시간이 모자라도 수집 결과에는 영향을 주지 않는다(점검만 건너뛰고 그 사실을 남긴다).
  const freshnessBudget = HARD_DEADLINE_MS - (Date.now() - startedAt);
  if (freshnessBudget > 1_000) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const snaps = await Promise.race([
        loadSnapshots(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("시간 안전장치로 중단")), freshnessBudget);
        }),
      ]);
      observed = Object.fromEntries(
        Object.entries(snaps).map(([k, s]) => [k, { status: s?.status ?? null, components: s?.components ?? [] }])
      );
      for (const [key, snap] of Object.entries(snaps)) {
        if (!snap?.stale) continue;
        for (const p of snap.stale) {
          warnings.push({
            indicator: key,
            date: p.lastDate,
            message: `자료 지연 — 마지막 자료 ${describeStalePart(p)}, 기준: ${p.expected} (화면에 지연 안내 표시)`,
          });
        }
      }
    } catch (e) {
      warnings.push({
        indicator: "freshness",
        date: today,
        message: `오래된 자료 점검 실패: ${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      clearTimeout(timer);
    }
  } else {
    warnings.push({ indicator: "freshness", date: today, message: "시간 예산이 남지 않아 오래된 자료 점검을 건너뜀" });
  }

  // ── 판정 기록 (업그레이드 1단계, lib/observatory-status-log.ts) ──
  // 바뀐 판정만 더한다. 실패해도 수집 결과·응답에는 영향이 없고 warnings 에만 남긴다.
  // 지금 기록을 못 읽었을 때 빈 기록으로 덮어쓰지 않도록, 읽기가 실패하면 저장도 하지 않는다.
  let statusLog: { changes: number; baselineAt: string } | null = null;
  const statusBudget = Math.min(2_000, 56_000 - (Date.now() - startedAt));
  if (observed === null || statusBudget <= 0) {
    warnings.push({ indicator: "status-log", date: today, message: "판정을 읽지 못했거나 시간 예산이 남지 않아 판정 기록을 건너뜀" });
  } else {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("2초 안에 끝나지 않음")), statusBudget);
    });
    try {
      const stored = await Promise.race([redis.get<unknown>(STATUS_LOG_KEY), timeout]);
      if (stored !== null && !isStatusLog(stored)) throw new Error("저장된 기록의 형식이 달라 덮어쓰지 않음");
      const next = nextStatusLog(stored, observed, new Date().toISOString());
      await Promise.race([redis.set(STATUS_LOG_KEY, next), timeout]);
      statusLog = { changes: next.changes.filter((c) => c.at === next.checkedAt).length, baselineAt: next.baselineAt };
    } catch (e) {
      warnings.push({ indicator: "status-log", date: today, message: `판정 기록 실패: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      clearTimeout(timer);
    }
  }

  const failed = Object.keys(errors);
  // 지표를 하나 더 붙였을 때 숫자를 같이 안 고쳐 조용히 200 을 내보내는 일이
  // 없도록, 상수 대신 실제 시도 횟수(성공 + 실패)로 센다
  const attempted = failed.length + Object.keys(results).length;
  // 전부 실패했을 때만 500. 일부만 실패하면 성공분은 살리고 실패를 함께 알린다
  const status = attempted > 0 && failed.length === attempted ? 500 : 200;

  // 실행 요약 보관 — 실패해도 응답에는 영향 없음 (보관 실패는 warnings 에만 남긴다).
  // 60초 한도를 넘지 않게 57초 넘게 지났으면 건너뛰고, 보관 자체도 2초까지만 기다린다(독립 검증 25-7 지적 9)
  const logBudget = Math.min(2_000, 57_000 - (Date.now() - startedAt));
  if (logBudget <= 0) {
    warnings.push({ indicator: "cron-run-log", date: today, message: "시간 예산이 남지 않아 실행 요약 보관을 건너뜀" });
  } else try {
    let logTimer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      logTimer = setTimeout(() => reject(new Error("2초 안에 끝나지 않음")), logBudget);
    });
    // @upstash/redis 는 직렬화/역직렬화를 자동 처리한다 (JSON.stringify 금지)
    const prev = (await Promise.race([redis.get<CronRunLog[]>(CRON_RUN_LOG_KEY), timeout])) ?? [];
    const entry: CronRunLog = {
      at: new Date().toISOString(),
      elapsedMs: Date.now() - startedAt,
      errors,
      warnings: warnings.map((w) => ({ ...w, message: w.message.slice(0, 300) })),
      timings,
    };
    await Promise.race([
      redis.set(CRON_RUN_LOG_KEY, [...(Array.isArray(prev) ? prev : []), entry].slice(-CRON_RUN_LOG_KEEP)),
      timeout,
    ]);
    clearTimeout(logTimer);
  } catch (e) {
    warnings.push({ indicator: "cron-run-log", date: today, message: `실행 요약 보관 실패: ${e instanceof Error ? e.message : String(e)}` });
  }

  return NextResponse.json(
    {
      success: failed.length === 0,
      ...results,
      ...(failed.length > 0 ? { errors } : {}),
      warnings,
      // 판정 기록 결과 — 이번에 새로 남긴 변화 수와 기록 시작 시각
      statusLog,
      // 원출처 요청별 기록 — 용량·시간 측정용 (304 는 바뀌지 않아 받지 않은 것)
      originFetches: originFetchLog.splice(0),
      // 수집기별 시간(밀리초)과 전체 시간 — 시간 예산 점검용 (미션 7)
      timings,
      elapsedMs: Date.now() - startedAt,
      // 운영 키에 썼는지(production), 로컬 덮개 키에 썼는지(local-overlay) — lib/redis.ts (미션 7)
      redisMode: IS_PRODUCTION_REDIS ? "production" : "local-overlay",
      refreshedAt: new Date().toISOString(),
    },
    { status }
  );
}
