import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { buildOnce, getRotationSnapshot, ROTATION_BASE_KEY, ROTATION_MARKET_KEY, SECTOR_CATEGORIES, type InstrumentInfo, type RotationSnapshot } from "@/lib/rotation";
import { closedThrough, missedRuns, monthsBefore, weekFinished } from "@/lib/rotation-core";
import { FlowBoard } from "./flow-board";
import { fp, md, ymdLong, ymdShort, type ChartPeriod, type FlowPeriod, type FlowRow, type FlowWeek, type Num } from "./format";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "업종별 주가 흐름 - TockTock",
  description: "업종별 주가가 최근 어떻게 흘렀는지 사실만 모았습니다. 판단은 직접 하세요.",
};

// 사이트 전체는 확대를 막아 두었지만, 숫자표가 많은 이 화면에서는 손가락으로 키워 볼 수 있게 한다
export const viewport: Viewport = { width: "device-width", initialScale: 1, minimumScale: 1, maximumScale: 5, userScalable: true };

/** 브라우저로 보낼 때 긴 소수를 줄인다. 너무 줄이면 두 번 반올림돼 끝자리가 틀어지므로(-7.496 → -7.5 → -8) 넉넉히 남긴다 */
const r8 = (v: Num): Num => (v === null ? null : Math.round(v * 1e8) / 1e8);
const r4 = (v: Num): Num => (v === null ? null : Math.round(v * 1e4) / 1e4);

function kstTime(iso: string): string {
  const d = new Date(Date.parse(iso) + 9 * 3600000).toISOString();
  return `${ymdLong(d.slice(0, 10))} ${d.slice(11, 16)}`;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    // [contain:inline-size]: 가로로 긴 내용이 페이지 폭을 밀어내지 않게 한다.
    // (layout 의 <main> 이 flex 항목이라, 이게 없으면 모바일에서 본문 전체가 화면보다 넓어져 잘린다)
    <div className="mx-auto max-w-[1100px] px-4 py-8 [contain:inline-size] sm:px-8 sm:py-14">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">업종별 주가 흐름</h1>
      {children}
    </div>
  );
}

/** 저장값을 읽는다. 없을 때만(첫 배포·형식 변경 직후) 한 명이 한 번 수집한다. 읽기 오류일 때는 수집하지 않는다 */
async function load(): Promise<RotationSnapshot | null> {
  try {
    return (await getRotationSnapshot()) ?? (await buildOnce());
  } catch (e) {
    console.error("[sector-flow] 자료를 준비하지 못했습니다:", e);
    return null;
  }
}

/** 출처 대조 결과를 쉬운 말로 */
function checkText(i: InstrumentInfo): string {
  const c = i.check;
  if (c.status === "대조 못 함") return "대조하지 못했습니다";
  if (c.status === "불일치") return `다름 (${c.compared}일 중 등락이 다른 날 ${c.returnMismatched}일, 가격 차이 최대 ${c.maxDiffPct?.toFixed(2)}%)`;
  const base = c.status === "일치" ? `같음 (${c.compared}일)` : `등락 같은 수준 (${c.compared}일, 가격 차이 최대 ${c.maxDiffPct?.toFixed(2)}%)`;
  return c.lastChecked ? base : `${base}, 마지막 날은 대조 못 함`;
}

export default async function SectorFlowPage() {
  const snap = await load();
  if (!snap) {
    return (
      <Shell>
        <p className="mt-4 text-sm text-muted-foreground">가격 자료를 준비하고 있습니다. 1~2분 뒤에 다시 열어 주세요.</p>
      </Shell>
    );
  }

  const { result: res, instruments, since, extras, asOf } = snap;
  const inst = new Map(instruments.map((i) => [i.key, i]));
  const now = new Date();
  /** 화면 이름 — ETF 대신 대표 종목을 썼으면 이름 옆에 별표를 붙이고 위쪽 안내에 밝힌다 */
  const nameOf = (k: string) => {
    const i = inst.get(k);
    return i ? `${i.label}${i.fallback ? "*" : ""}` : k;
  };

  // 주가 끝났는지는 "지금"이 아니라 수집한 때로 본다. 금요일 오후에 아직 목요일까지의 자료면 끝난 주가 아니다
  const closedAt = closedThrough(new Date(snap.builtAt));
  const weeks: FlowWeek[] = res.weeks.map((w, j) => ({
    end: w.end,
    days: w.tradingDays,
    open: j === res.weeks.length - 1 && (snap.marketLate || !weekFinished(w.end, closedAt)),
  }));
  const lastWeek = weeks[weeks.length - 1];
  const prevWeekEnd = weeks.length >= 2 ? weeks[weeks.length - 2].end : res.windowBase;
  const months = res.months;
  // 전월 말 거래일은 8주 자료 안에 있을 때만 안다
  const monthFrom = [...res.chart8w.labels].reverse().find((d) => d.slice(0, 7) < asOf.slice(0, 7)) ?? null;

  const rows: FlowRow[] = SECTOR_CATEGORIES.flatMap((cat) =>
    res.rows
      .filter((r) => inst.get(r.key)?.category === cat)
      .map((r) => {
        const i = inst.get(r.key) as InstrumentInfo;
        const x = extras.byKey[r.key];
        return {
          key: r.key,
          name: nameOf(r.key),
          category: cat,
          isIndex: i.group === "지수",
          basis: i.kind === "ETF" ? `${i.name} ETF` : i.name,
          caution: i.caution,
          vals: { w1: r8(r.weekly[r.weekly.length - 1] ?? null), mtd: r8(r.mtd), w8: r8(r.cum8w), m3: r8(x?.ret3m ?? null) },
          peakDate: x?.peakDate ?? null,
          fromPeak: r8(x?.fromPeak ?? null),
          weekly: r.weekly.map(r8),
          monthly: r.monthlyRet.map(r8),
        };
      })
  );
  const rowOf = (k: string) => rows.find((r) => r.key === k);
  const sectorCount = rows.filter((r) => !r.isIndex).length;

  const periods: FlowPeriod[] = [
    { id: "w1", tab: "1주", from: prevWeekEnd, to: asOf, note: lastWeek.open ? `아직 끝나지 않은 주입니다(거래일 ${lastWeek.days}일째).` : `거래일 ${lastWeek.days}일.` },
    { id: "mtd", tab: `${Number(asOf.slice(5, 7))}월`, from: monthFrom, to: asOf, note: "전월 마지막 거래일 종가와 비교합니다." },
    { id: "w8", tab: "8주", from: res.windowBase, to: asOf, note: `${lastWeek.open ? "진행 중인 주를 포함한 " : ""}최근 8개 주입니다. 시작일은 매주 한 주씩 뒤로 옮겨집니다.` },
    { id: "m3", tab: "3개월", from: extras.base3m, to: asOf, note: "3개월 전 같은 날(쉬는 날이면 그 전 거래일) 종가와 비교합니다." },
  ];

  // ── 차트: 출발선부터 / 최근 1년(출발선 자료를 잘라 다시 0% 로 맞춘다) / 8주 ──
  type Src = { key: string; values: Num[] }[];
  const toChart = (id: string, tab: string, basis: string, dates: string[], src: Src, from = 0): ChartPeriod => {
    const cut = (v: Num[]): Num[] => {
      const b = v[from] ?? null;
      return v.slice(from).map((p) => (p === null || b === null || b === 0 ? null : r4((p / b) * 100)));
    };
    return {
      id,
      tab,
      basis,
      dates: dates.slice(from),
      market: cut(src.find((s) => s.key === ROTATION_MARKET_KEY)?.values ?? []),
      series: rows.filter((r) => r.key !== ROTATION_MARKET_KEY).map((r) => ({ key: r.key, name: r.name, values: cut(src.find((s) => s.key === r.key)?.values ?? []) })),
    };
  };
  const charts: ChartPeriod[] = [];
  if (since.base) {
    charts.push(toChart("base", `${ymdShort(since.base)}부터`, `${ymdLong(since.base)} 종가 (주마다 한 점)`, since.labels, since.series));
    const yearAgo = monthsBefore(asOf, 12);
    let from = -1;
    since.labels.forEach((d, i) => {
      if (d <= yearAgo) from = i;
    });
    if (from > 0) charts.push(toChart("1y", "1년", `${ymdLong(since.labels[from])} 종가 (주마다 한 점)`, since.labels, since.series, from));
  }
  charts.push(toChart("8w", "8주", `${res.windowBase ? ymdLong(res.windowBase) : "–"} 종가 (날마다 한 점)`, res.chart8w.labels, res.chart8w.series));

  // ── 위쪽 알림: 숫자를 그대로 믿으면 안 되는 경우만 ──
  const alerts: string[] = [];
  const missed = missedRuns(new Date(snap.builtAt), now);
  if (missed >= 2) alerts.push(`자동 갱신이 ${missed}번 이뤄지지 않았습니다. 지금 숫자는 ${ymdLong(asOf)} 종가입니다.`);
  if (snap.dropped.length > 0) alerts.push(`자료를 받지 못해 빠진 업종이 있습니다: ${snap.dropped.join(", ")}.`);
  const stale = instruments.filter((i) => i.stale);
  if (stale.length > 0) alerts.push(`최근 자료가 아직 들어오지 않은 업종이 있습니다: ${stale.map((i) => `${i.label}(${md(i.lastDate)}까지)`).join(", ")}. 빈칸(–)으로 보입니다.`);
  const fallback = instruments.filter((i) => i.fallback);
  if (fallback.length > 0) alerts.push(`ETF 자료를 받지 못해 대표 종목 하나로 대신한 업종이 있습니다(*): ${fallback.map((i) => `${i.label}(${i.name})`).join(", ")}. 그 회사만의 사정이 섞입니다.`);
  const differ = instruments.filter((i) => i.check.status === "불일치");
  if (differ.length > 0) alerts.push(`두 출처의 가격이 서로 다른 업종이 있습니다: ${differ.map((i) => i.label).join(", ")}. 숫자를 그대로 믿지 마세요.`);
  const holes = instruments.filter((i) => i.missing.length > 0);
  if (holes.length > 0) alerts.push(`최근 8주 안에 값이 빠진 날이 있는 업종입니다: ${holes.map((i) => `${i.label}(${i.missing.map(md).join(", ")})`).join(", ")}.`);
  const jumps = instruments.filter((i) => i.jumps.length > 0);
  if (jumps.length > 0) alerts.push(`하루에 30% 넘게 움직인 것으로 나와 자료 오류가 의심되는 업종입니다: ${jumps.map((i) => `${i.label}(${i.jumps.map(ymdShort).join(", ")})`).join(", ")}.`);
  const unchecked = instruments.filter((i) => i.check.status === "대조 못 함" || !i.check.lastChecked);

  if (unchecked.length * 2 > instruments.length) alerts.push(`${instruments.length}개 가운데 ${unchecked.length}개는 두 번째 출처와 맞춰 보지 못했습니다.`);
  if (snap.marketLate) alerts.push(`코스피 자료가 늦게 들어와 모든 숫자를 ${ymdLong(asOf)}까지로 계산했습니다.`);

  const naver = instruments.filter((i) => i.source === "네이버").length;
  const sourceText = naver === instruments.length ? "네이버 금융" : naver === 0 ? "야후 파이낸스" : `네이버 금융 ${naver}개, 야후 파이낸스 ${instruments.length - naver}개`;

  // ── 보는 법 예시 ──
  const base = rowOf(ROTATION_BASE_KEY);
  const market = rowOf(ROTATION_MARKET_KEY);
  const targets = res.verdicts.map((v) => rowOf(v.key)).filter((r): r is FlowRow => !!r);
  const done = weeks.map((w, j) => ({ w, j })).filter((x) => !x.w.open);
  const isDown = (v: Num) => v !== null && v < 0;
  const baseDown = base ? done.filter((x) => isDown(base.weekly[x.j])) : [];
  const baseGap = !!base && done.some((x) => base.weekly[x.j] === null);
  /** 기준 업종이 내린 주에 이 업종이 오른 횟수. 자료가 없는 주가 끼면 세지 않는다 */
  const upsText = (t: FlowRow): string =>
    baseDown.some((x) => t.weekly[x.j] === null) ? `${t.name}은 자료가 부족해 세지 않았고` : `${t.name}은 ${baseDown.filter((x) => (t.weekly[x.j] as number) > 0).length}번 올랐고`;

  return (
    <Shell>
      <p className="mt-2 text-muted-foreground">업종별 주가가 최근 어떻게 흘렀는지 사실만 모았습니다. 판단은 직접 하세요.</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {ymdLong(asOf)} 종가 기준 · 업종 {sectorCount}개 · 평일 장 마감 뒤 갱신 · 오늘 하루 등락은{" "}
        <Link href="/sectors" className="underline">
          섹터별 현황
        </Link>
      </p>

      {alerts.length > 0 && (
        <div role="note" className="mt-4 rounded-lg border-2 border-amber-500 bg-amber-500/10 p-3 text-sm">
          <p className="font-bold">숫자를 볼 때 주의할 점이 있습니다</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {alerts.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      )}

      {rows.some((r) => r.key === ROTATION_MARKET_KEY) && (
        <FlowBoard
          rows={rows}
          marketKey={ROTATION_MARKET_KEY}
          periods={periods}
          weeks={weeks}
          months={months.slice(1)}
          charts={charts}
          asOf={asOf}
          chartNote={
            <>
              <p className="mt-2 text-xs text-muted-foreground">
                업종 가격에는 분배금(ETF가 나눠 주는 돈)이 들어 있고 코스피에는 배당이 빠져 있습니다. 그래서 긴 기간에서는 업종이 조금 유리하게 나옵니다. 예를 들어 2024년 10월 말부터 2026년 12월 24일까지 보험은
                분배금 때문에 약 18%포인트 높습니다. 8주에서는 차이가 0.4%포인트 이하였습니다.
              </p>
              {since.base && (
                <details className="mt-3 rounded-lg border border-border">
                  <summary className="cursor-pointer px-3 py-3 text-sm font-semibold">왜 {ymdLong(since.base)}부터인가요</summary>
                  <div className="space-y-2 border-t border-border px-3 py-3 text-sm">
                    <p>큰 상승장이 오기 전, 시장이 조용했던 달의 마지막 거래일입니다. 숫자 세 가지를 함께 봤습니다.</p>
                    <ul className="list-disc space-y-1 pl-5">
                      <li>
                        <b>거래대금</b>: 코스피와 코스닥을 합친 하루 평균이 2024년 7월 19.5조 원에서 10월 15.8조 원으로 줄었습니다. 2025년 2월 1~14일에는 21.1조 원으로 늘었습니다.
                      </li>
                      <li>
                        <b>예탁금</b>(주식을 사려고 증권사에 넣어 둔 돈): 2024년 10월 30일에 49.6조 원이었습니다. 그해 1월 이후 가장 적었습니다.
                      </li>
                      <li>
                        <b>하루 등락 크기</b>: 2024년 9월부터 2025년 2월까지를 20거래일씩 나눠 보면 10월이 가장 작았습니다(하루 등락률의 표준편차, 곧 들쭉날쭉한 정도가 코스피 0.86%, 코스닥 1.11%).
                      </li>
                    </ul>
                    <p>
                      하나씩만 보면 더 조용한 때도 있었습니다. 거래대금은 2024년 12월(15.3조 원)이 더 적었고, 하루 등락은 2024년 6월이 더 작았습니다. 또 이 날 뒤로 11~12월에 시장이 한 번 더 내려서, 많은 선이 처음 두 달은 0%
                      아래에 있습니다.
                    </p>
                    <p className="text-xs text-muted-foreground">거래대금은 한국거래소, 예탁금은 금융투자협회 집계입니다(언론 보도 인용). 하루 등락 크기는 일별 종가로 직접 계산했습니다. 이 날짜는 고정이라 바뀌지 않습니다.</p>
                  </div>
                </details>
              )}
            </>
          }
        />
      )}

      {/* ── 4. 보는 법 예시 ── */}
      {base && market && targets.length > 0 && (
        <section className="mt-12">
          <h2 className="text-xl font-bold tracking-tight">4. 보는 법 예시</h2>
          <details className="mt-3 rounded-lg border border-border">
            <summary className="cursor-pointer px-3 py-3 text-sm font-semibold">
              {base.name}와 {targets.map((t) => t.name).join("·")}의 흐름 비교하기
            </summary>
            <div className="space-y-3 border-t border-border px-3 py-3 text-sm">
              <p>
                순환매는 돈이 한 업종에서 다른 업종으로 옮겨 가는 것을 말합니다. <b>주가만으로는 돈이 옮겨 갔는지 확인할 수 없습니다.</b> 여기서는 오르내린 순서만 비교합니다.
              </p>
              <ol className="list-decimal space-y-3 pl-5">
                <li>
                  <b>언제 가장 높았나요</b>
                  <p className="text-muted-foreground">
                    최근 1년 최고 종가일은 {[base, ...targets].map((r) => `${r.name} ${r.peakDate ? ymdShort(r.peakDate) : "자료 부족"}`).join(", ")}입니다. (3번 표 &ldquo;기간별&rdquo;)
                  </p>
                </li>
                <li>
                  <b>최근 8주는 어땠나요</b>
                  <p className="text-muted-foreground">{[base, ...targets, market].map((r) => `${r.name} ${fp(r.vals.w8)}`).join(", ")}입니다.</p>
                </li>
                <li>
                  <b>{base.name}가 내린 주에는 어땠나요</b>
                  <p className="text-muted-foreground">
                    {baseGap
                      ? `${base.name}의 최근 자료가 아직 들어오지 않아 세지 않았습니다.`
                      : baseDown.length === 0
                        ? `최근 8주 가운데 끝난 주만 보면 ${base.name}가 내린 주는 없습니다.`
                        : `최근 8주 가운데 끝난 주만 보면 ${base.name}가 내린 주는 ${baseDown.length}번입니다. 그 가운데 ${targets.map(upsText).join(", ").replace(/올랐고$/, "올랐습니다").replace(/않았고$/, "않았습니다")}. (3번 표 “최근 8주”)`}
                  </p>
                </li>
              </ol>
              <p>오른 이유가 돈의 이동인지, 그 업종만의 소식 때문인지는 이 숫자로 가릴 수 없습니다. 다른 업종도 같은 순서로 비교해 보세요.</p>
            </div>
          </details>
        </section>
      )}

      {/* ── 5. 자료와 한계 ── */}
      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight">5. 자료와 한계</h2>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
          <li>업종지수가 아니라 대표 ETF 가격입니다. ETF에 담긴 회사와 비중에 따라 실제 업종 흐름과 다를 수 있습니다.</li>
          <li>업종끼리 담긴 회사가 겹치기도 합니다. 원전 ETF에는 전력기기 회사가, 필수소비재 ETF에는 화장품 회사가 들어 있습니다. 두 업종이 함께 올라도 서로 다른 흐름이라고 보기 어렵습니다.</li>
          <li>장 마감 뒤 확정된 종가만 씁니다. 장중 움직임은 들어 있지 않습니다.</li>
          <li>&ldquo;1년 최고&rdquo;는 하루 종가 기준입니다. 장중 최고가와는 다를 수 있습니다.</li>
        </ul>
        <details className="mt-4 rounded-lg border border-border">
          <summary className="cursor-pointer px-3 py-3 text-sm font-semibold">
            쓴 자료와 출처 대조 ({instruments.length}개 가운데 {instruments.length - differ.length - unchecked.filter((i) => i.check.status !== "불일치").length}개 확인)
          </summary>
          <div className="border-t border-border px-3 py-3">
            <p className="text-xs text-muted-foreground">
              같은 상품의 종가를 네이버와 야후에서 각각 받아 날짜별로 맞춰 봅니다. 하루 등락률이 1%포인트 넘게 다르거나 가격이 1.5% 넘게 다르면 &ldquo;다름&rdquo;으로 적습니다. 작은 가격 차이는 대부분 두 곳의 분배금 계산
              방식이 달라서 생깁니다.
            </p>
            <ul className="mt-2 divide-y divide-border text-sm">
              {SECTOR_CATEGORIES.flatMap((cat) => instruments.filter((i) => i.category === cat)).map((i) => (
                <li key={i.key} className="py-2 sm:flex sm:justify-between sm:gap-4">
                  <span>
                    <b>{i.label}</b> {i.name}
                    {i.kind === "지수" ? "" : ` (${i.kind} ${i.code})`}
                  </span>
                  <span className="block text-xs text-muted-foreground sm:text-right">
                    {i.source} · {checkText(i)} · {ymdShort(i.firstDate)}~{ymdShort(i.lastDate)}
                  </span>
                </li>
              ))}
            </ul>
            {snap.notes.length > 0 && (
              <>
                <p className="mt-3 text-xs font-bold">수집 메모</p>
                <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
                  {snap.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </details>
        <p className="mt-6 text-xs leading-relaxed text-muted-foreground">
          시세 출처: {sourceText}. 등락률과 순위는 이 사이트가 계산한 값입니다. 계산한 때는 {kstTime(snap.builtAt)}(한국 시간)입니다.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">이 페이지는 투자 권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.</p>
      </section>
    </Shell>
  );
}
