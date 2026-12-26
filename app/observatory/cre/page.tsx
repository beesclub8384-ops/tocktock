import { ObservatoryBreadcrumb } from "../breadcrumb";
import { displaySeriesId } from "@/lib/observatory-origin";
import { isOriginSource } from "@/lib/observatory-source-config";
import { CriteriaNote } from "../criteria-note";
import { LimitsNote } from "../limits-note";
import { FredNotice } from "../source-notices";
import { FiringRateLine } from "../firing-rate";
import type { Metadata } from "next";
import { headers } from "next/headers";
import {
  ConcentrationChart,
  InvestorDelinquencyChart,
  SizeSplitChart,
} from "./CreCharts";
import {
  formatBucket,
  formatConcentration,
  formatDelinq,
  formatPp,
  formatQuarter,
} from "./format";
import type { CreResponse } from "@/app/api/observatory/cre/route";
import type { ObservatoryStatus } from "@/lib/observatory-constants";

export const metadata: Metadata = {
  title: "관측소 · 상업용 부동산 익스포저 | TockTock",
  description:
    "연체율은 대형은행이 높고 집중도는 지역은행이 훨씬 높습니다. 아픈 곳과 물린 곳이 다릅니다.",
};

export const dynamic = "force-dynamic";

async function getData(): Promise<CreResponse | null> {
  // 절대 URL 구성 (서버 컴포넌트에서 자체 API 호출 시)
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? "https";
  try {
    const res = await fetch(`${proto}://${host}/api/observatory/cre`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as CreResponse;
  } catch {
    return null;
  }
}

const STATUS_META: Record<
  ObservatoryStatus,
  { label: string; className: string; dot: string }
> = {
  normal: {
    label: "정상",
    className:
      "bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800",
    dot: "bg-emerald-500",
  },
  caution: {
    label: "주의",
    className:
      "bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800",
    dot: "bg-amber-500",
  },
  warning: {
    label: "경보",
    className:
      "bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950 dark:text-rose-300 dark:border-rose-800",
    dot: "bg-rose-500",
  },
};

/** 자료가 없어 판정을 말할 수 없을 때 */
const UNKNOWN_META = {
  label: "확인 불가",
  className: "bg-zinc-50 text-zinc-600 border-zinc-300 dark:bg-zinc-900 dark:text-zinc-400 dark:border-zinc-700",
  dot: "bg-zinc-400",
};

function StatusBadge({ status }: { status: ObservatoryStatus | null }) {
  const meta = status ? STATUS_META[status] : UNKNOWN_META;
  return (
    <div
      className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${meta.className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </div>
  );
}

export default async function CrePage() {
  const data = await getData();

  if (!data || (!data.latestDelinquency && !data.latestConcentration)) {
    return (
      <div className="container mx-auto max-w-5xl px-4 sm:px-6 py-8">
        <ObservatoryBreadcrumb indicator="cre" />
        <h1 className="text-2xl font-bold mb-4">관측소 · 상업용 부동산 익스포저</h1>
        <p className="text-sm text-zinc-500">
          아직 데이터가 없습니다. 수집을 기다리는 중입니다.
        </p>
      </div>
    );
  }

  const {
    latestDelinquency,
    latestSizeSplit,
    latestConcentration,
    regionalConcentrationPct,
    thresholds,
    regionalBucket,
  } = data;

  // 지역은행 집중도의 전 기간 범위 — 예전엔 "11.4~34.6%" 를 문구에 박아 두어 새 분기(2026Q3 34.8%)가
  // 최고치를 넘자 틀린 문장이 됐다(미션 13). 저장된 값에서 매번 계산한다.
  const regionalValues = data.concentration
    .map((p) => ({ q: p.quarter, v: p.byBucket[regionalBucket] }))
    .filter((p): p is { q: string; v: number } => typeof p.v === "number");
  const regionalRange =
    regionalValues.length > 0
      ? {
          firstYear: regionalValues[0].q.slice(0, 4),
          min: Math.min(...regionalValues.map((p) => p.v)),
          max: Math.max(...regionalValues.map((p) => p.v)),
        }
      : null;

  return (
    <div className="container mx-auto max-w-5xl px-4 sm:px-6 py-6 sm:py-8">
      <ObservatoryBreadcrumb indicator="cre" />
      {/* 헤더 */}
      <header className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-zinc-900 dark:text-zinc-100">
          상업용 부동산 익스포저
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-2 leading-relaxed">
          은행이 상업용 부동산에 얼마나 물려 있고, 그게 실제로 얼마나 곪고 있는지
          봅니다.
        </p>
        <p className="text-xs text-zinc-400 mt-1.5">
          출처: FDIC 분기 은행실적보고서(QBP) 및 연준 이사회 대출 연체율 통계 (시리즈{" "}
          {displaySeriesId(data.seriesIds.top100, isOriginSource(data.seriesIds.top100))} ·{" "}
          {displaySeriesId(data.seriesIds.other, isOriginSource(data.seriesIds.other))})
        </p>
      </header>

      {/* 핵심 그림 — 통념과 다른 부분을 먼저 못박는다 */}
      <div className="mb-6 rounded-2xl border border-zinc-300 bg-zinc-50 p-5 dark:border-zinc-700 dark:bg-zinc-900">
        <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 mb-2">
          먼저 알아둘 것: 아픈 곳과 물린 곳이 다릅니다
        </h2>
        <div className="space-y-2 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
          <p>
            흔히 &ldquo;지역은행이 상업용 부동산 때문에 위험하다&rdquo;고 하지만,
            데이터는 한 겹 더 복잡합니다.
          </p>
          <ul className="space-y-1.5 pl-1">
            <li className="flex gap-2">
              <span className="text-violet-600 dark:text-violet-400 font-bold">·</span>
              <span>
                <strong>연체율(연준 이사회, 30일 이상 연체 포함)은 대형은행이 높습니다.</strong>{" "}
                {latestSizeSplit && latestSizeSplit.top100Pct !== null && latestSizeSplit.otherPct !== null ? (
                  <>
                    상위 100대 {formatDelinq(latestSizeSplit.top100Pct)} vs 100대 밖{" "}
                    {formatDelinq(latestSizeSplit.otherPct)}.{" "}
                  </>
                ) : null}
                대도시 오피스 대출이 대형은행에 많기 때문이라는 해석이 많지만, 오피스만 뗀 공개
                통계가 없어 이 사이트가 확인하지는 못했습니다.
              </span>
            </li>
            <li className="flex gap-2">
              <span className="text-rose-600 dark:text-rose-400 font-bold">·</span>
              <span>
                <strong>집중도는 지역은행이 압도적입니다.</strong>{" "}
                {regionalConcentrationPct !== null && latestConcentration ? (
                  <>
                    {formatBucket(regionalBucket)} 은행은 총자산의{" "}
                    {formatConcentration(regionalConcentrationPct)}가 상업용
                    부동산인데, 2,500억 달러 초과 대형은행은{" "}
                    {formatConcentration(
                      latestConcentration.byBucket["Assets > $250 Billion"] ?? 0
                    )}
                    입니다.{" "}
                  </>
                ) : null}
                맞았을 때 흔들리는 정도가 다릅니다.
              </span>
            </li>
          </ul>
          <p className="pt-1">
            <strong>
              대형은 이미 아프지만 견딜 체력이 있고, 지역은 아직 덜 아프지만 물린 양이
              훨씬 많습니다.
            </strong>{" "}
            둘은 다른 이야기라 하나로 합치지 않고 따로 봅니다.
          </p>
        </div>
      </div>

      {/* 세 판정 */}
      <div className="mb-8 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5">
          <div className="flex items-start justify-between gap-2">
            <div className="text-xs font-semibold text-zinc-400">
              부실채권 비율 (아픈 정도)
            </div>
            <StatusBadge status={data.delinquencyStatus} />
          </div>
          <div className="mt-2 text-3xl font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
            {latestDelinquency
              ? formatDelinq(latestDelinquency.investorNoncurrentPct)
              : "—"}
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            임대용 비주거 CRE · 90일 이상 연체 + 이자 미계상(FDIC) · 주의 {thresholds.warnDelinqPct}% / 경보{" "}
            {thresholds.alertDelinqPct}%
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5">
          <div className="flex items-start justify-between gap-2">
            <div className="text-xs font-semibold text-zinc-400">
              상승 속도 (얼마나 빨리)
            </div>
            <StatusBadge status={data.momentumStatus} />
          </div>
          <div className="mt-2 text-3xl font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
            {latestDelinquency ? formatPp(latestDelinquency.yoyChangePp) : "—"}
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            전년 대비 · 주의 +{thresholds.warnDelinqYoyPp} / 경보 +
            {thresholds.alertDelinqYoyPp}
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5">
          <div className="flex items-start justify-between gap-2">
            <div className="text-xs font-semibold text-zinc-400">
              집중도 (물린 양)
            </div>
            <StatusBadge status={data.concentrationStatus} />
          </div>
          <div className="mt-2 text-3xl font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
            {regionalConcentrationPct !== null
              ? formatConcentration(regionalConcentrationPct)
              : "—"}
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            지역은행 총자산 대비 · 주의 {thresholds.warnConcentrationPct}% / 경보{" "}
            {thresholds.alertConcentrationPct}%
          </p>
        </div>
      </div>

      {/* 집중도가 경보를 켠 상태면 그게 정상이라는 안내 */}
      {data.concentrationStatus === "warning" && (
        <div className="mb-8 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <strong>집중도가 경보인 것은 버그가 아닙니다.</strong> 지역은행의 상업용
          부동산 집중도는 지금 <strong>역대 최고 부근</strong>입니다
          {regionalRange
            ? `(${regionalRange.firstYear}년 이후 범위 ${formatConcentration(regionalRange.min)}~${formatConcentration(regionalRange.max)})`
            : ""}
          . 이건 사건이 아니라 쌓여 있는 취약성이라, 무슨 일이 터지지
          않아도 계속 켜져 있습니다.
        </div>
      )}

      {/* 차트 1 — 주 신호 */}
      <section className="mb-8">
        <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-100 mb-1">
          임대용 상업용 부동산 부실채권 비율 (판정에 쓰는 값)
        </h2>
        <p className="text-xs text-zinc-500 mb-3">
          자가사용(사업체가 쓰는 자기 건물)을 걷어낸 투자 목적 부동산. FDIC 분기 보고서의 부실채권 비율(90일
          이상 연체 + 이자를 받지 못하는 대출).{" "}
          {latestDelinquency
            ? `${formatQuarter(latestDelinquency.quarter)} 기준.`
            : ""}
        </p>
        <InvestorDelinquencyChart
          series={data.delinquency}
          warnPct={thresholds.warnDelinqPct}
          alertPct={thresholds.alertDelinqPct}
          warnYoy={thresholds.warnDelinqYoyPp}
          alertYoy={thresholds.alertDelinqYoyPp}
        />
      </section>

      {/* 차트 2 — 규모별 연체율 */}
      <section className="mb-8">
        <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-100 mb-1">
          은행 규모별 CRE 연체율 (연준 이사회, 판정에 쓰지 않음)
        </h2>
        <p className="text-xs text-zinc-500 mb-3">
          상위 100대 은행과 그 밖의 은행. 연준 통계의 연체율이라(30일 이상 연체 포함) 위의 부실채권 비율과
          정의가 다르고 값도 다릅니다. 격차는 보여주기만 하고 판정에는 쓰지 않습니다 — 아래 &ldquo;보는 법&rdquo; 참고.
        </p>
        <SizeSplitChart series={data.sizeSplit} />
      </section>

      {/* 차트 3 — 집중도 */}
      <section className="mb-8">
        <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-100 mb-1">
          자산 규모별 CRE 집중도
        </h2>
        <p className="text-xs text-zinc-500 mb-3">
          총자산 대비 상업용 부동산 대출 비중. FDIC가 2026년 3분기 발표부터 자산 규모
          구간을 바꿨습니다(예전: 1억$ 미만 · 1억~10억$ · 10억~100억$ · 100억~2,500억$ ·
          2,500억$ 초과, 지금: 10억$ 미만 · 10억~100억$ · 100억~1,000억$ ·
          1,000억~2,500억$ · 2,500억$ 초과). 과거 분기도 새 구간으로 다시 냈습니다. 판정에 쓰는
          10억~100억$ 구간은 이름이 같고, 과거 값도 반올림 차이(0.01%p 미만) 안에서 같습니다.
          2026년 1분기만 0.013%p 고쳐졌습니다.
        </p>
        <ConcentrationChart
          latest={latestConcentration}
          buckets={data.buckets}
          regionalBucket={regionalBucket}
          warnPct={thresholds.warnConcentrationPct}
          alertPct={thresholds.alertConcentrationPct}
        />
      </section>

      {/* 보는 법 */}
      <section className="mb-6">
        <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-100 mb-3">
          보는 법
        </h2>
        <div className="space-y-3 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
          <p>
            <strong>수준과 속도를 같이 봅니다.</strong> 연체율이 몇 %인지만 보면
            늦습니다. 2024년 초 지역은행 상업용 부동산 충격 때 수준은 아직 주의선
            아래였지만 <strong>상승 속도는 역대 최대</strong>였습니다. 그래서 전년
            대비 상승폭을 따로 재고, 둘 중 나쁜 쪽을 따릅니다.
          </p>
          <p>
            <strong>집중도는 사건이 아니라 체질입니다.</strong> 연체율이 &ldquo;지금
            얼마나 아픈가&rdquo;라면 집중도는 &ldquo;맞으면 얼마나 크게
            다치는가&rdquo;입니다. 천천히 움직이고 오래 켜져 있습니다.
          </p>
          <p>
            <strong>규모별 격차는 판정에 쓰지 않습니다.</strong> 격차가 좁혀지는 데는
            정반대인 두 가지 이유가 있습니다 — 대형이 회복 중이거나, 지역이 나빠지는
            중이거나. 격차 하나로는 둘을 구분할 수 없어 경보 근거가 되지 못합니다.
            (지금은 실제로 둘 다 일어나는 중입니다) 그래서 차트로 보여만 줍니다.
          </p>

          <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
            <p className="font-semibold text-zinc-800 dark:text-zinc-200 mb-1.5">
              이 페이지에 없는 것
            </p>
            <p className="text-zinc-600 dark:text-zinc-400">
              <strong>오피스만 뗀 숫자는 없습니다.</strong> 은행 감독 보고서가 상업용
              부동산을 오피스·리테일·물류로 나누지 않기 때문입니다. 공개 통계로 갈 수
              있는 가장 가까운 자리가 &ldquo;임대용 비주거&rdquo;라 그것을 씁니다.
              오피스보다 넓은 범위라는 점을 감안해서 읽어야 합니다.
            </p>
            <p className="text-zinc-600 dark:text-zinc-400 mt-2">
              <strong>2026~27년 만기 도래 벽도 없습니다.</strong> 그 수치는 민간
              조사기관이 유료로 파는 자료라 여기서 쓸 수 없습니다. 대신 만기 벽의
              예상 대신 그 <strong>결과</strong>인 연체율 추이를 봅니다. 재융자가
              막히면 결국 연체로 나타나기 때문입니다.
            </p>
          </div>

          <p className="text-zinc-500">
            분기 데이터라 매일 움직이지 않습니다. 값이 며칠째 그대로여도 고장이
            아닙니다.
          </p>
        </div>
      </section>
      <div className="mb-2 text-xs"><p className="text-zinc-500">부실채권 비율 판정(수준·상승 속도):</p><FiringRateLine stats={data.firingDelinquency} unit="분기" /><p className="mt-1 text-zinc-500">지역은행 집중도 판정:</p><FiringRateLine stats={data.firingConcentration} unit="분기" /></div>
      <LimitsNote
        limits="부실채권 비율은 은행 업계 평균이라 오피스처럼 특정 용도나 지역에 몰린 부실은 묻혀 보일 수 있습니다. 대출이 부실로 잡히기까지 시간이 걸려 실제 어려움보다 늦게 움직입니다."
        timing="판정에 쓰는 부실채권 비율과 지역은행 집중도는 FDIC 분기 보고서를 따릅니다. FDIC는 분기가 끝나고 두세 달 뒤에 내고, 이 사이트는 분기가 끝나고 두 달 뒤 달(3·6·9·12월) 1일부터 평일마다 새 분기를 찾아 반영합니다. 규모별 연체율 차트(연준 이사회)는 분기가 끝나고 7~8주 뒤에 공개됩니다(2026년 2분기 값은 8월 25일). 이 사이트는 평일 한국 시각 밤 10시에 수집합니다(미 동부 시각으로 서머타임 때 오전 9시, 11~3월에는 오전 8시)."
      />

      <CriteriaNote>부실채권 비율(FDIC) 1.5% 이상 주의, 2.5% 이상 경보, 1년 상승폭 +0.5%p 이상 주의, +0.75%p 이상 경보, 지역은행 집중도 30% 이상 주의, 34% 이상 경보입니다. 상승 속도를 함께 보기로 한 것은 2010년·2023년 사례를 보고 정했지만, 0.5%p·0.75%p라는 값 자체의 근거는 따로 없습니다.</CriteriaNote>
      <FredNotice keys={["cre"]} />
      <p className="text-xs text-zinc-500">
        이 지표는 시장 상황을 지켜보기 위한 참고 자료입니다. 투자 권유가 아니며, 모든
        투자 판단은 본인의 책임입니다.
      </p>
    </div>
  );
}
