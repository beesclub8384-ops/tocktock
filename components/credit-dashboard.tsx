"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { CreditChart, type CreditLine } from "@/components/credit-chart";
import {
  RATIO_LINES,
  lastOnOrBefore,
  sliceForRange,
  summarizeLoans,
  summarizeRatio,
  toJo,
  type Range,
} from "@/lib/credit-summary";
import type { CreditPageData } from "@/lib/types/credit-balance";

const RANGES: { value: Range; label: string }[] = [
  { value: "1y", label: "1년" },
  { value: "5y", label: "5년" },
  { value: "all", label: "전체" },
];

const GUIDES: number[] = Object.values(RATIO_LINES);

const jo = (v: number) => `${v.toFixed(2)}조`;
const pct = (v: number) => `${v.toFixed(3)}%`;
const joTick = (v: number) => `${Math.round(v * 10) / 10}조`;
const pctTick = (v: number) => `${Math.round(v * 100) / 100}%`;
const point = (v: number) => Math.round(v).toLocaleString("ko-KR");

function koDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${y}년 ${m}월 ${d}일`;
}

function daysSince(date: string): number {
  return Math.floor((Date.now() - Date.parse(`${date}T00:00:00+09:00`)) / 86_400_000);
}

export function CreditDashboard() {
  const [data, setData] = useState<CreditPageData | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<Range>("5y");
  const [showKospi, setShowKospi] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/credit");
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as CreditPageData;
      if (!json.loans?.length) throw new Error("empty");
      setData(json);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // requestAnimationFrame 은 가려진 탭에서 멈춰 자료를 늦게 받는다
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const loans = useMemo(
    () =>
      data?.loans.map(([date, totalLoan, kospiLoan, kosdaqLoan]) => ({ date, totalLoan, kospiLoan, kosdaqLoan })) ?? [],
    [data]
  );
  const ratio = useMemo(() => data?.ratio?.map(([date, index]) => ({ date, index })) ?? [], [data]);
  const loanSummary = useMemo(() => summarizeLoans(loans), [loans]);
  const ratioSummary = useMemo(() => summarizeRatio(ratio), [ratio]);

  const loanLines = useMemo<CreditLine[]>(() => {
    const rows = sliceForRange(loans, range);
    const line = (key: "totalLoan" | "kospiLoan" | "kosdaqLoan") =>
      rows.map((r) => ({ date: r.date, value: r[key] / 10000 }));
    const lines: CreditLine[] = [
      { id: "total", label: "전체", colors: ["#2563eb", "#60a5fa"], width: 3, axis: "right", points: line("totalLoan"), format: jo, tick: joTick },
      { id: "kospi", label: "코스피", colors: ["#0f766e", "#2dd4bf"], width: 1, axis: "right", points: line("kospiLoan"), format: jo, tick: joTick },
      { id: "kosdaq", label: "코스닥", colors: ["#c2410c", "#fb923c"], width: 1, axis: "right", points: line("kosdaqLoan"), format: jo, tick: joTick },
    ];
    if (showKospi && data?.kospi) {
      // 신용융자와 같은 날짜에만 점을 찍어 한 주·한 달이 두 칸으로 갈라지지 않게 한다
      // (그날 지수가 없으면 바로 앞 거래일 종가를 쓴다)
      const index = data.kospi.map(([date, close]) => ({ date, close }));
      lines.push({
        id: "index",
        label: "코스피 지수",
        colors: ["#71717a", "#a1a1aa"],
        width: 1,
        axis: "left",
        points: rows.flatMap((r) => {
          const v = lastOnOrBefore(index, r.date);
          return v ? [{ date: r.date, value: v.close }] : [];
        }),
        format: point,
        tick: point,
      });
    }
    return lines;
  }, [loans, range, showKospi, data]);

  const ratioLines = useMemo<CreditLine[]>(
    () => [
      {
        id: "ratio",
        label: "시장 크기 대비",
        colors: ["#7c3aed", "#a78bfa"],
        width: 2,
        axis: "right",
        points: sliceForRange(ratio, range).map((r) => ({ date: r.date, value: r.index })),
        format: pct,
        tick: pctTick,
      },
    ],
    [ratio, range]
  );

  if (failed) {
    return (
      <div role="alert" className="mt-8 rounded-xl border border-border bg-card p-6 text-sm">
        <p>자료를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.</p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="mt-3 min-h-11 rounded-lg border border-border px-4 font-medium hover:bg-accent disabled:opacity-60"
        >
          {loading ? "불러오는 중입니다" : "다시 불러오기"}
        </button>
      </div>
    );
  }
  if (!loanSummary) {
    return (
      <div role="status" className="mt-8 flex h-[480px] items-center justify-center rounded-xl border border-border bg-card text-sm text-muted-foreground">
        자료를 불러오는 중입니다.
      </div>
    );
  }

  const { latest, monthAgo, changeEok, changePct, peak, fromPeakPct } = loanSummary;
  const flat = Math.abs(changePct) < 1;
  const up = changeEok > 0;
  const age = daysSince(latest.date);

  return (
    <>
      <p className="mt-2 text-xs text-muted-foreground">
        {koDate(latest.date)} 기준 · 평일마다 갱신(1~2일 늦게 공표) · 출처 금융투자협회, 한국거래소
      </p>
      {age > 10 && (
        <p className="mt-4 rounded-lg border-2 border-amber-500 bg-amber-500/10 p-3 text-sm">
          <b>자료 갱신이 늦어지고 있습니다.</b> 마지막 자료는 {koDate(latest.date)}입니다.
        </p>
      )}

      <section aria-label="요약" className="mt-6 rounded-xl border border-border bg-card p-4 sm:p-6">
        <p className="text-xl font-bold leading-snug sm:text-2xl">
          빌린 돈은 {toJo(latest.totalLoan, 1)} 원으로,{" "}
          {flat ? "한 달 전과 비슷합니다." : `한 달 전보다 ${toJo(Math.abs(changeEok), 1)} 원 ${up ? "늘었습니다." : "줄었습니다."}`}
        </p>
        <dl className="mt-4 divide-y divide-border sm:grid sm:grid-cols-3 sm:gap-6 sm:divide-y-0">
          <Fact name="빌린 돈" value={`${toJo(latest.totalLoan)} 원`}>
            코스피 {toJo(latest.kospiLoan)}, 코스닥 {toJo(latest.kosdaqLoan)}입니다.
          </Fact>
          <Fact
            name="한 달 변화"
            value={
              <span className={up ? "text-red-600 dark:text-red-400" : changeEok < 0 ? "text-blue-600 dark:text-blue-400" : ""}>
                {up ? "+" : changeEok < 0 ? "−" : ""}
                {toJo(Math.abs(changeEok))} 원 ({up ? "+" : changeEok < 0 ? "−" : ""}
                {Math.abs(changePct).toFixed(1)}%)
              </span>
            }
          >
            {koDate(monthAgo.date)}과 비교했습니다.{" "}
            {fromPeakPct === 0
              ? "지금이 1998년 7월 이후 가장 많습니다."
              : `가장 많았던 ${koDate(peak.date)}(${toJo(peak.totalLoan)} 원)보다 ${Math.abs(fromPeakPct).toFixed(1)}% 적습니다.`}
          </Fact>
          {ratioSummary ? (
            <Fact name="시장 크기 대비" value={`${pct(ratioSummary.latest.index)} · ${ratioSummary.level}`}>
              최근 5년 평균은 {ratioSummary.avg5y.toFixed(2)}%입니다. 지금보다 낮았던 날은 100일 중{" "}
              {Math.round(ratioSummary.lowerSharePct)}일꼴입니다.
              {ratioSummary.latest.date !== latest.date && ` (${koDate(ratioSummary.latest.date)} 기준)`}
            </Fact>
          ) : (
            <Fact name="시장 크기 대비" value="–">
              시가총액 자료를 불러오지 못해 지금은 판단하지 않습니다.
            </Fact>
          )}
        </dl>
      </section>

      <div role="group" aria-label="차트 기간" className="mt-10 flex gap-2">
        {RANGES.map((r) => (
          <button
            key={r.value}
            type="button"
            aria-pressed={range === r.value}
            onClick={() => setRange(r.value)}
            className={`min-h-11 min-w-16 rounded-lg border px-4 text-sm font-medium transition-colors ${
              range === r.value
                ? "border-foreground bg-foreground text-background"
                : "border-border bg-background hover:bg-accent"
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {range === "1y"
          ? "매일의 값을 그립니다."
          : `매${range === "5y" ? "주" : "달"} 마지막 날의 값을 그립니다. 그사이 최고치는 차트에 안 보일 수 있습니다.`}
      </p>

      <section className="mt-6">
        <h2 className="text-lg font-semibold">빌린 돈은 늘고 있나요?</h2>
        <p className="mt-1 text-sm text-muted-foreground">단위는 조 원입니다. 차트를 누르거나 옆으로 문지르면 그날 값이 위에 나옵니다.</p>
        <div className="mt-3 rounded-xl border border-border bg-card p-3 sm:p-5">
          <CreditChart lines={loanLines} ariaLabel="신용융자 전체, 코스피, 코스닥 금액의 흐름" />
          {data?.kospi ? (
            <label className="mt-1 inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={showKospi}
                onChange={(e) => setShowKospi(e.target.checked)}
                className="h-4 w-4 accent-foreground"
              />
              코스피 지수 겹쳐 보기 (왼쪽 눈금)
            </label>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">코스피 지수는 지금 불러오지 못했습니다.</p>
          )}
          {range === "all" && (
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              2007년에는 외상 거래(미수)를 줄이고 신용융자로 옮기도록 제도가 바뀌었습니다. 그해에 갑자기 늘어난 것은 이
              영향이 섞여 있어, 그 전과 그대로 비교하기 어렵습니다.
            </p>
          )}
        </div>
      </section>

      <section className="mt-10">
        <h2 className="text-lg font-semibold">시장 크기에 비해 많은가요?</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          빌린 돈을 코스피와 코스닥 시가총액(전체 주식 값)으로 나눈 비율입니다. 0.5%면 주식 1,000원어치마다 5원이 빌린
          돈입니다.
        </p>
        <div className="mt-3 rounded-xl border border-border bg-card p-3 sm:p-5">
          {ratio.length > 0 ? (
            <CreditChart lines={ratioLines} guides={GUIDES} ariaLabel="시가총액 대비 신용융자 비율의 흐름" />
          ) : (
            <p className="py-12 text-center text-sm text-muted-foreground">시가총액 자료를 불러오지 못했습니다.</p>
          )}
          <p className="mt-3 text-sm">0.5% 미만 낮음 · 0.5%부터 보통 · 0.75%부터 높음 · 0.85%부터 매우 높음</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            톡톡이 직접 정한 구간이며 빌린 돈의 크기만 뜻합니다. 앞으로의 주가를 알려 주지는 않습니다.
          </p>
        </div>
      </section>

      <details className="group mt-10 rounded-xl border border-border bg-card">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-semibold sm:px-6 [&::-webkit-details-marker]:hidden">
          용어와 보는 법
          <ChevronDown size={18} className="transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <dl className="space-y-4 border-t border-border px-4 py-4 text-sm leading-relaxed sm:px-6">
          <Term name="신용융자(빚투)">증권사에서 돈을 빌려 주식을 사는 것입니다. 이 화면의 빌린 돈은 아직 갚지 않은 금액의 합계입니다.</Term>
          <Term name="반대매매">주가가 내려 담보가 모자라면 증권사가 주식을 강제로 파는 것입니다. 빌린 돈이 많을수록 주가가 급히 내릴 때 이런 매물이 많이 나올 수 있습니다.</Term>
          <Term name="금액과 비율을 함께 보는 이유">
            시장이 커지면 빌린 돈도 함께 늘 수 있습니다. 반대로 비율만 보면 놓치는 것도 있습니다. 2026년 6월 24일 빌린 돈은
            38.63조 원으로 가장 많았지만, 주가도 크게 올라 있어 비율은 그해 낮은 편이었습니다.
          </Term>
          <Term name="주가가 먼저, 빌린 돈이 나중">
            1998년부터 2026년 2월까지 살펴보면 주가가 움직인 뒤 2~10거래일쯤 지나 빌린 돈이 같은 방향으로 따라가는 편이었습니다.
            빌린 돈이 주가를 미리 알려 준 것은 아닙니다.
          </Term>
          <Term name="비율이 높으면 주가가 내리나요?">
            그렇게 말하기 어렵습니다. 0.85%를 넘었던 날은 거의 모두 2020년 8월부터 2022년 9월 사이 한 시기에 몰려
            있습니다. 2020년에는 그 뒤 주가가 올랐고, 2021년과 2022년에는 내린 때가 많았습니다.
          </Term>
          <Term name="이 화면으로 알 수 없는 것">
            빌린 돈이 줄어도 스스로 갚은 것인지 강제로 팔린 것인지는 구분되지 않습니다. 비율이 낮아도 주가는 내릴 수 있습니다.
          </Term>
        </dl>
      </details>
      <p className="mt-4 text-xs text-muted-foreground">
        차트 도구:{" "}
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" className="underline">
          TradingView
        </a>{" "}
        Lightweight Charts
      </p>
    </>
  );
}

function Fact({ name, value, children }: { name: string; value: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="py-3 sm:py-0">
      <dt className="text-sm text-muted-foreground">{name}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
      <dd className="mt-0.5 text-sm leading-relaxed text-muted-foreground">{children}</dd>
    </div>
  );
}

function Term({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-semibold">{name}</dt>
      <dd className="mt-1 text-muted-foreground">{children}</dd>
    </div>
  );
}
