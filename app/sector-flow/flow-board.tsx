"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { FlowTables } from "./flow-tables";
import { f1, fi, fp, heat, md, signColor, ymdLong, type ChartPeriod, type FlowPeriod, type FlowRow, type FlowWeek, type PeriodId } from "./format";
import { MAX_PICK, OverlayChart, SLOT_COLORS } from "./overlay-chart";

/**
 * 업종별 주가 흐름의 움직이는 부분: 순위 → 업종 하나 보기 → 겹쳐 보기 차트 → 전체 숫자표.
 * 순위에서 고른 업종을 차트에 바로 띄우려고 한 덩어리로 묶었다. 숫자 계산은 서버(page.tsx)가 끝내서 넘긴다.
 */

const FOCUS = "focus-visible:outline-2 focus-visible:outline-foreground";
/** 휴대폰에서 처음에 보이는 위·아래 업종 수 */
const EDGE = 5;

function subscribeWide(cb: () => void) {
  const m = window.matchMedia("(min-width: 640px)");
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}
const useWide = () =>
  useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia("(min-width: 640px)").matches,
    () => false
  );

/** 화면에 보이는 자릿수로 맞춘 값 — 화면 숫자끼리 빼거나 세어 봐도 맞게 하려고 쓴다 */
const shown = (v: number) => Number(v.toFixed(1));

function median(v: number[]): number | null {
  if (v.length === 0) return null;
  const s = [...v].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

function H2({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2 id={id} className="scroll-mt-28 text-xl font-bold tracking-tight">
      {children}
    </h2>
  );
}

/** 업종 하나 보기 — 순위에서 누른 업종의 숫자를 한자리에 모은다 */
function Detail({ r, market, periods, weeks, asOf, onChart }: { r: FlowRow; market: FlowRow; periods: FlowPeriod[]; weeks: FlowWeek[]; asOf: string; onChart: () => void }) {
  return (
    <div className="space-y-3 rounded-lg bg-muted/50 p-3 text-sm">
      <table className="w-full table-fixed text-center text-[13px] tabular-nums sm:text-sm">
        <caption className="sr-only">{r.name} 기간별 등락률과 코스피와의 차이</caption>
        <thead>
          <tr className="text-xs text-muted-foreground">
            <td className="w-[5.2rem]" />
            {periods.map((p) => (
              <th key={p.id} scope="col" className="py-1 font-normal">
                {p.tab}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" className="py-1 text-left text-xs font-normal text-muted-foreground">
              등락률 %
            </th>
            {periods.map((p) => (
              <td key={p.id} className={`font-bold ${signColor(r.vals[p.id])}`}>
                {f1(r.vals[p.id])}
              </td>
            ))}
          </tr>
          <tr>
            <th scope="row" className="py-1 text-left text-xs font-normal text-muted-foreground">
              코스피보다 %p
            </th>
            {periods.map((p) => {
              const a = r.vals[p.id];
              const b = market.vals[p.id];
              return <td key={p.id}>{a === null || b === null ? "–" : f1(shown(a) - shown(b))}</td>;
            })}
          </tr>
        </tbody>
      </table>

      <div>
        <p className="text-xs text-muted-foreground">최근 8주, 주마다 (단위 %, 오른쪽이 최근)</p>
        <ol className="mt-1 grid grid-cols-8 gap-px text-center text-xs tabular-nums">
          {weeks.map((w, j) => (
            <li key={w.end} style={heat(r.weekly[j], 20)} className="rounded-sm py-1">
              <span className="block text-[10px]">{md(w.end)}</span>
              {fi(r.weekly[j])}
            </li>
          ))}
        </ol>
      </div>

      <p>
        {r.peakDate === null
          ? "최근 1년 최고 종가는 자료가 부족해 계산하지 않았습니다."
          : r.peakDate === asOf
            ? "기준일 종가가 최근 1년 가운데 가장 높습니다."
            : `최근 1년 가운데 종가가 가장 높았던 날은 ${ymdLong(r.peakDate)}입니다. 지금은 그날보다 ${Math.abs(r.fromPeak ?? 0).toFixed(1)}% 낮습니다.`}
      </p>
      <p className="text-xs text-muted-foreground">
        {r.basis} 가격으로 봅니다.{r.caution ? ` ${r.caution}` : ""}
      </p>
      <button type="button" onClick={onChart} className={`min-h-11 rounded-lg border border-foreground px-4 text-sm font-bold ${FOCUS}`}>
        차트에서 보기
      </button>
    </div>
  );
}

export function FlowBoard({
  rows,
  marketKey,
  periods,
  weeks,
  months,
  charts,
  asOf,
  chartNote,
}: {
  rows: FlowRow[];
  marketKey: string;
  periods: FlowPeriod[];
  weeks: FlowWeek[];
  months: string[];
  charts: ChartPeriod[];
  asOf: string;
  chartNote: ReactNode;
}) {
  const wide = useWide();
  const root = useRef<HTMLDivElement>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const [pid, setPid] = useState<PeriodId>("w1");
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [chartId, setChartId] = useState(charts[0]?.id ?? "");
  /** null = 사용자가 아직 고르지 않음 → 고른 기간의 위 2개·아래 2개를 띄운다 */
  const [custom, setCustom] = useState<(string | null)[] | null>(null);
  const [full, setFull] = useState(false);

  // 표 제목 줄이 위쪽 메뉴 바로 아래에 붙도록 메뉴 높이를 잰다 (명언 길이에 따라 높이가 달라진다)
  useEffect(() => {
    const head = document.querySelector("header");
    const el = root.current;
    if (!head || !el) return;
    const ro = new ResizeObserver(() => el.style.setProperty("--flow-top", `${Math.floor(head.getBoundingClientRect().height)}px`));
    ro.observe(head);
    return () => ro.disconnect();
  }, []);

  const period = periods.find((p) => p.id === pid) ?? periods[0];
  const market = rows.find((r) => r.key === marketKey) as FlowRow;
  const mv = market.vals[pid];
  const ranked = useMemo(
    () =>
      rows
        .filter((r) => !r.isIndex && r.vals[pid] !== null)
        .map((r) => ({ r, v: r.vals[pid] as number }))
        .sort((a, b) => b.v - a.v),
    [rows, pid]
  );
  const noValue = rows.filter((r) => !r.isIndex && r.vals[pid] === null);
  // 화면에 0.0% 로 보이는 업종은 오른 쪽에도 내린 쪽에도 넣지 않는다
  const up = ranked.filter((x) => shown(x.v) > 0).length;
  const down = ranked.filter((x) => shown(x.v) < 0).length;
  const better = mv === null ? null : ranked.filter((x) => shown(x.v) > shown(mv)).length;
  const mid = median(ranked.map((x) => x.v));
  const span = Math.max(1, Math.abs(mv ?? 0), ...ranked.map((x) => Math.abs(x.v)));
  const folded = ranked.length > EDGE * 2 + 2;

  /** 순위 줄: 업종 + 코스피(제 순서에 끼운다) */
  const lines: { r: FlowRow; v: number; rank: number | null }[] = ranked.map((x, i) => ({ ...x, rank: i + 1 }));
  if (mv !== null) {
    const at = lines.findIndex((x) => x.v <= mv);
    lines.splice(at < 0 ? lines.length : at, 0, { r: market, v: mv, rank: null });
  }

  const isFolded = (x: { r: FlowRow; rank: number | null }) => folded && !all && x.rank !== null && x.rank > EDGE && x.rank <= ranked.length - EDGE && open !== x.r.key;
  /** 휴대폰에서 접힌 줄이 이어지는 구간의 첫 줄이면 그 구간의 순위 [처음, 끝] */
  const foldRun = (i: number): [number, number] | null => {
    if (!isFolded(lines[i]) || (i > 0 && isFolded(lines[i - 1]))) return null;
    let j = i;
    while (j + 1 < lines.length && isFolded(lines[j + 1])) j += 1;
    return [lines[i].rank as number, lines[j].rank as number];
  };

  const chart = charts.find((c) => c.id === chartId) ?? charts[0];
  const indexKeys = useMemo(() => new Set(rows.filter((r) => r.isIndex).map((r) => r.key)), [rows]);
  const usable = useMemo(() => new Set((chart?.series ?? []).filter((s) => s.values.some((v) => v !== null)).map((s) => s.key)), [chart]);
  const slots = useMemo<(string | null)[]>(() => {
    if (custom) return custom.map((k) => (k && usable.has(k) ? k : null));
    const order = (chart?.series ?? [])
      .filter((s) => !indexKeys.has(s.key) && s.values[s.values.length - 1] !== null)
      .map((s) => ({ key: s.key, v: s.values[s.values.length - 1] as number }))
      .sort((a, b) => b.v - a.v)
      .map((x) => x.key);
    const pick = [...new Set([...order.slice(0, 2), ...order.slice(-2)])];
    return Array.from({ length: MAX_PICK }, (_, i) => pick[i] ?? null);
  }, [custom, usable, chart, indexKeys]);
  const count = slots.filter(Boolean).length;

  const toggle = (key: string) => {
    if (slots.includes(key)) {
      setFull(false);
      setCustom(slots.map((k) => (k === key ? null : k)));
      return;
    }
    const hole = slots.indexOf(null);
    setFull(hole < 0);
    if (hole >= 0) setCustom(slots.map((k, i) => (i === hole ? key : k)));
  };

  const showInChart = (key: string) => {
    setFull(false);
    if (!slots.includes(key)) {
      // 직접 고른 적이 없으면 그 업종만, 있으면 빈자리(없으면 마지막 자리)에 띄운다
      const base = custom ? slots : Array.from({ length: MAX_PICK }, () => null);
      const hole = base.indexOf(null);
      setCustom(base.map((k, i) => (i === (hole < 0 ? MAX_PICK - 1 : hole) ? key : k)));
    }
    // 옆으로 미는 버튼 줄에서도 고른 업종이 보이게 옮긴다
    const strip = chips.current;
    const chip = strip?.querySelector<HTMLElement>(`[data-key="${key}"]`);
    if (strip && chip) strip.scrollLeft = chip.offsetLeft - strip.clientWidth / 2 + chip.clientWidth / 2;
    chartRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  };

  const tabBtn = (on: boolean) => `min-h-11 px-3 text-sm sm:px-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground ${on ? "bg-foreground font-bold text-background" : "text-muted-foreground"}`;

  return (
    <div ref={root}>
      {/* ── 1. 순위 ── */}
      <section className="mt-6" aria-labelledby="flow-rank">
        <H2 id="flow-rank">1. 어느 업종이 오르고 내렸나</H2>
        <div role="group" aria-label="기간 고르기" className="mt-3 grid grid-cols-4 overflow-hidden rounded-lg border border-border sm:inline-grid">
          {periods.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === pid}
              onClick={() => setPid(p.id)}
              className={tabBtn(p.id === pid)}
            >
              {p.tab}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {period.from ? `${md(period.from)} 종가 → ${md(period.to)} 종가. ` : ""}
          {period.note}
        </p>
        <p className="mt-2 text-sm" aria-live="polite">
          오른 업종 <b>{up}개</b>, 내린 업종 <b>{down}개</b>{ranked.length > up + down ? `, 그대로인 업종 ${ranked.length - up - down}개` : ""}.
          {better !== null && (
            <>
              {" "}
              코스피({fp(mv)})보다 나은 업종은 <b>{better}개</b>입니다.
            </>
          )}
          {mid !== null && <> 업종들의 한가운데 값은 {fp(mid)}입니다.</>}
        </p>

        <ol className="mt-3 border-t border-border">
          {lines.map((x, i) => {
            const isMarket = x.rank === null;
            const hide = isFolded(x);
            const run = foldRun(i);
            const on = open === x.r.key;
            const w = (Math.abs(x.v) / span) * 50;
            const body = (
              <>
                <span className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{x.rank ?? ""}</span>
                <span className={`w-[5.2rem] shrink-0 text-left text-sm whitespace-nowrap sm:w-32 ${isMarket ? "font-bold" : ""}`}>{x.r.name}</span>
                <span className="relative h-5 min-w-0 flex-1" aria-hidden>
                  <span className="absolute inset-y-0 left-1/2 w-px bg-border" />
                  <span
                    className={`absolute inset-y-0.5 rounded-sm ${isMarket ? "bg-foreground/50" : x.v >= 0 ? "bg-red-600/70 dark:bg-red-500/70" : "bg-blue-600/70 dark:bg-blue-500/70"}`}
                    style={x.v >= 0 ? { left: "50%", width: `${w.toFixed(1)}%` } : { right: "50%", width: `${w.toFixed(1)}%` }}
                  />
                </span>
                <span className={`w-16 shrink-0 text-right text-sm font-bold tabular-nums ${isMarket ? "" : signColor(x.v)}`}>{fp(x.v)}</span>
              </>
            );
            return (
              <Fragment key={x.r.key}>
              {run && (
                <li className="border-b border-border sm:hidden">
                  <button type="button" onClick={() => setAll(true)} className={`min-h-11 w-full scroll-mt-28 text-left text-xs text-muted-foreground ${FOCUS}`}>
                    <span className="pl-7">⋯ {run[0] === run[1] ? `${run[0]}위` : `${run[0]}~${run[1]}위`} {run[1] - run[0] + 1}개 접힘 (누르면 펼칩니다)</span>
                  </button>
                </li>
              )}
              <li className={`border-b border-border ${isMarket ? "bg-muted/60" : ""} ${hide ? "hidden sm:block" : ""}`}>
                {isMarket ? (
                  <div className="flex min-h-10 items-center gap-2 pr-6">{body}</div>
                ) : (
                  <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : x.r.key)} className={`flex min-h-11 w-full scroll-mt-28 items-center gap-2 sm:min-h-10 ${FOCUS}`}>
                    {body}
                    <span aria-hidden className={`w-4 shrink-0 text-center text-xs text-muted-foreground transition-transform ${on ? "rotate-180" : ""}`}>
                      ▾
                    </span>
                  </button>
                )}
                {on && (
                  <div className="pb-3">
                    <Detail r={x.r} market={market} periods={periods} weeks={weeks} asOf={asOf} onChart={() => showInChart(x.r.key)} />
                  </div>
                )}
              </li>
              </Fragment>
            );
          })}
        </ol>
        {folded && (
          <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={`mt-2 min-h-11 w-full rounded-lg border border-border text-sm font-bold sm:hidden ${FOCUS}`}>
            {all ? "위아래 5개씩만 보기" : `가운데 ${ranked.length - EDGE * 2}개도 보기`}
          </button>
        )}
        {noValue.length > 0 && <p className="mt-2 text-xs text-muted-foreground">자료가 없어 순위에서 뺀 업종: {noValue.map((r) => r.name).join(", ")}</p>}
        <p className="mt-2 text-xs text-muted-foreground">업종을 누르면 그 업종의 숫자를 모아서 보여 드립니다. 업종 가격은 대표 ETF 가격입니다.</p>
      </section>

      {/* ── 2. 겹쳐 보기 ── */}
      {chart && (
        <section className="mt-12" aria-labelledby="flow-chart">
          <div ref={chartRef} className="scroll-mt-28">
            <H2 id="flow-chart">2. 업종 흐름 겹쳐 보기</H2>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            고른 업종은 색으로, 나머지는 옅은 회색으로 그립니다. 점선은 코스피입니다.{custom ? "" : " 처음에는 가장 높은 업종 2개와 가장 낮은 업종 2개가 켜져 있습니다."}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div role="group" aria-label="차트 기간 고르기" className="inline-flex overflow-hidden rounded-lg border border-border">
              {charts.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={c.id === chart.id}
                  onClick={() => {
                    setChartId(c.id);
                    setFull(false);
                  }}
                  className={tabBtn(c.id === chart.id)}
                >
                  {c.tab}
                </button>
              ))}
            </div>
            <span className="text-xs text-muted-foreground">0% = {chart.basis}</span>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2 text-xs">
            <span role="status" className={full ? "font-bold text-amber-700 dark:text-amber-400" : "text-muted-foreground"}>
              {full ? `${MAX_PICK}개까지 볼 수 있습니다. 하나를 꺼 주세요.` : `색으로 볼 업종 (${count}/${MAX_PICK})`}
              {!full && <span className="sm:hidden"> · 옆으로 밀기</span>}
            </span>
            <button
              type="button"
              onClick={() => {
                setCustom(Array.from({ length: MAX_PICK }, () => null));
                setFull(false);
              }}
              className={`min-h-11 shrink-0 px-2 whitespace-nowrap underline ${FOCUS}`}
            >
              모두 끄기
            </button>
          </div>
          <div ref={chips} className="relative -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
            {chart.series.map((s) => {
              const slot = slots.indexOf(s.key);
              const on = slot >= 0;
              const can = usable.has(s.key);
              return (
                <button
                  key={s.key}
                  data-key={s.key}
                  type="button"
                  aria-pressed={on}
                  disabled={!can}
                  title={can ? undefined : "이 기간의 자료가 없습니다"}
                  onClick={() => toggle(s.key)}
                  className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap disabled:opacity-40 sm:min-h-9 ${FOCUS} ${on ? "border-foreground font-bold" : "border-border text-muted-foreground"}`}
                >
                  {on && <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: SLOT_COLORS[slot] }} />}
                  {s.name}
                </button>
              );
            })}
          </div>

          <div className="mt-2">
            <OverlayChart key={chart.id} period={chart} slots={slots} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            차트를 짚거나 아래 막대를 움직이면 그 시점의 값이 위에 나옵니다. 세로축은 같은 비율이면 같은 높이로 그립니다. 예를 들어 2배가 된 것(+100%)과 반 토막(-50%)의 높이가 같습니다.
          </p>
          {chartNote}
        </section>
      )}

      {/* ── 3. 전체 숫자표 ── */}
      <section className="mt-12" aria-labelledby="flow-table">
        <H2 id="flow-table">3. 전체 숫자표</H2>
        <div className="mt-3">
          <FlowTables rows={rows} weeks={weeks} months={months} periods={periods} wide={wide} asOf={asOf} />
        </div>
      </section>
    </div>
  );
}
