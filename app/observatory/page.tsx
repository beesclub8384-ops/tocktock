import type { Metadata } from "next";
import { FredNotice } from "./source-notices";
import Link from "next/link";
import {
  OBSERVATORY_SECTIONS,
  sectionHref,
  sectionTitle,
} from "@/lib/observatory-catalog";
import { sectionState, shortName, summarizeSection } from "./summaries";
import { loadSnapshots } from "./snapshots";
import { ConclusionBox, lastRunHadErrors, loadStatusLog } from "./conclusion";
import { LayerGuide, LayerRows } from "./layer-rows";
import { SectionStaleLine } from "./stale-notice";
import { STATUS_META } from "./status-style";

export const metadata: Metadata = {
  title: "관측소 | TockTock",
  description:
    "금융 부실 조기경보 관측소. 자금시장 배관을 비롯해 시스템에 금이 가는지 지켜보는 관측소 목록입니다.",
};

export const dynamic = "force-dynamic";

/**
 * 1층 — 관측소 목록
 *
 * 관측소가 여섯 곳까지 늘어날 예정이라, 첫 화면에는 지표 카드를 깔지 않고
 * 관측소 카드만 둔다. 카드 한 장에 그 관측소의 압박·약점 두 층과
 * 요약 문장을 얹어, 목록만 훑어도 어디가 아픈지는 잡히게 한다.
 *
 * ⚠ 종합 상태를 실제 판정과 일치시키려면 지표를 다 읽어야 한다. 요약 문장은
 *   2층 섹션 페이지와 **같은 함수**로 만들어 두 화면이 어긋날 수 없게 했다.
 */
export default async function ObservatoryIndexPage() {
  // 카탈로그 전체 지표를 한 번에 읽는다 (전부 병렬)
  // 자주 켜지는 신호는 지금 켜져 있는 지표만 계산한다 (전부 계산하면 첫 화면이 느려진다)
  const [snapshots, statusLog, runHadErrors] = await Promise.all([
    loadSnapshots(undefined, { firing: "fired", since: true }),
    loadStatusLog(),
    lastRunHadErrors(),
  ]);
  const now = new Date().getTime();

  return (
    <div className="container mx-auto max-w-5xl px-4 sm:px-6 py-6 sm:py-8">
      <header className="mb-5">
        <h1 className="text-2xl sm:text-3xl font-bold text-zinc-900 dark:text-zinc-100">
          관측소
        </h1>
        <p className="text-sm text-zinc-500 mt-2">
          금융 시스템에 금이 가는지 지켜보는 곳입니다. 지금은 미국 금융 시스템만 봅니다.
          한국에서 시작되는 문제는 여기에 나타나지 않습니다.
        </p>
      </header>

      {/* 결론을 맨 먼저 (업그레이드 2B단계) */}
      <ConclusionBox snapshots={snapshots} log={statusLog} runHadErrors={runHadErrors} now={now} />

      <div className="mb-4">
        <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-100 sm:text-xl">관측소별로 보기</h2>
        <p className="mt-1 text-sm text-zinc-500">
          관측소마다 보는 대상이 다릅니다. 출처는 각 페이지에 적어 두었습니다.
        </p>
        <LayerGuide className="mt-2" />
      </div>

      <div className="grid grid-cols-1 gap-4">
        {OBSERVATORY_SECTIONS.map((section) => {
          const keys = section.indicators.map((ind) => ind.key);
          const summary = summarizeSection(section.id, snapshots);
          // 배지도 요약 문장과 같은 함수에서 뽑는다. 보류·확인 불가를 "정상" 으로 덮지 않는다
          const state = sectionState(keys, snapshots);
          const frequent = keys.filter((k) => (snapshots[k]?.frequent?.length ?? 0) > 0);
          const meta = state.status ? STATUS_META[state.status] : null;

          return (
            <Link
              key={section.id}
              href={sectionHref(section)}
              className="group block rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 sm:p-6 transition-colors hover:border-zinc-400 dark:hover:border-zinc-600 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
            >
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-lg sm:text-xl font-bold text-zinc-900 dark:text-zinc-100 group-hover:underline">
                  {sectionTitle(section)}
                </h2>
                {/* 종합 배지 — 두 층 중 나쁜 쪽과 언제나 같다. 두 층을 먼저 읽도록 작게 둔다 */}
                <span className="shrink-0 pt-1 text-xs text-zinc-500">
                  종합{" "}
                  <span className={meta ? `rounded border px-1.5 py-0.5 font-semibold ${meta.className}` : "font-semibold"}>
                    {state.label}
                  </span>
                </span>
              </div>

              <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                {section.subtitle}
              </p>

              <LayerRows keys={keys} snapshots={snapshots} className="mt-4" />

              {summary && (
                <p className="mt-3 text-xs leading-relaxed text-zinc-500">{summary.text}</p>
              )}
              {/* 오래된 자료 경고 (미션 13) — 요약 문장·배지는 그대로 */}
              <SectionStaleLine
                keys={section.indicators.map((ind) => ind.key)}
                snapshots={snapshots}
                className="mt-2"
              />

              {frequent.length > 0 && (
                <p className="mt-2 text-xs leading-relaxed text-zinc-500">
                  지금 켜진 신호 가운데 과거에도 자주 켜졌던 것: {frequent.map(shortName).join(", ")}
                </p>
              )}

              <p className="mt-3 text-xs text-zinc-400">
                지표 {section.indicators.length}개 · 눌러서 자세히 보기
              </p>
            </Link>
          );
        })}
      </div>

      <FredNotice keys={OBSERVATORY_SECTIONS.flatMap((sec) => sec.indicators.map((i) => i.key))} />
      <p className="mt-8 text-xs text-zinc-500">
        이 지표들은 시장 상황을 지켜보기 위한 참고 자료입니다. 투자 권유가 아니며,
        모든 투자 판단은 본인의 책임입니다.
      </p>
    </div>
  );
}
