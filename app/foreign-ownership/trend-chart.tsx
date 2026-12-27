"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { backDate } from "@/lib/foreign-ownership-core";
import type { ForeignSeries } from "@/lib/types/foreign-ownership";
import { dateText, Diff, moneyText, tone } from "./format";

export type ChartPeriod = "m1" | "m3" | "m6" | "y1" | "y3" | "all";

const H = 200; // 지분율 칸
const GAP = 26;
const BAR_H = 70; // 순매수 칸
const PAD_L = 8;
const PAD_R = 52; // 눈금 글자
const TOP = 10;

/** 1·2·5 단위의 깔끔한 눈금 */
function ticks(lo: number, hi: number, count: number): number[] {
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999)!;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

/** 순매수 막대: 짧은 기간은 하루, 6개월~1년은 한 주, 그보다 길면 한 달씩 묶는다 */
function bucketOf(date: string, unit: "day" | "week" | "month"): string {
  if (unit === "day") return date;
  if (unit === "month") return date.slice(0, 7);
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

export function TrendChart({ series, period }: { series: ForeignSeries; period: ChartPeriod }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);

  // 실제 폭에 맞춰 그려 휴대폰에서도 글자가 줄지 않게 한다
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ob = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ob.observe(el);
    return () => ob.disconnect();
  }, []);

  const view = useMemo(() => {
    const all = series.rows;
    let start = 0;
    if (period !== "all" && all.length > 0) {
      const target = backDate(all[all.length - 1][0], period);
      // 목록과 같은 규칙: 기준일이 휴장이면 직전 거래일부터
      while (start < all.length - 1 && all[start + 1][0] <= target) start++;
    }
    const rows = all.slice(start);
    const unit = period === "m1" || period === "m3" ? "day" : period === "m6" || period === "y1" ? "week" : "month";
    const index = new Map(rows.map(([d], i) => [d, i]));
    const bars = new Map<string, { from: number; to: number; eok: number }>();
    let next = 0;
    for (const [d, eok] of series.flow) {
      if (d <= rows[0][0] || d > rows[rows.length - 1][0]) continue; // 첫날은 비교 기준일이라 합계에서 뺀다
      while (rows[next][0] < d) next++;
      const i = next; // 지분율을 오류로 뺀 날의 순매수는 다음 날 자리에 그려 합계를 맞춘다
      const k = bucketOf(rows[i][0], unit);
      const b = bars.get(k);
      if (b) {
        b.to = i;
        b.eok += eok;
      } else bars.set(k, { from: i, to: i, eok });
    }
    const traded = new Set(series.flow.map(([d]) => d));
    const gap = rows.slice(1).some(([d]) => d >= "2023-12-01" && !traded.has(d));
    return { rows, bars: [...bars.values()], unit, gap, odd: series.odd.filter((o) => index.has(o.date) && o.date > rows[0][0]) };
  }, [series, period]);

  const { rows, bars, unit } = view;
  const n = rows.length;
  if (n < 2) return <div ref={box} className="flex h-[340px] items-center justify-center text-sm text-muted-foreground">그릴 만큼 자료가 쌓이지 않았습니다.</div>;

  let lo = rows[0][1];
  let hi = lo;
  let loAt = 0;
  let hiAt = 0;
  rows.forEach(([, v], i) => {
    if (v < lo) [lo, loAt] = [v, i];
    if (v > hi) [hi, hiAt] = [v, i];
  });
  const pad = Math.max((hi - lo) * 0.08, 0.15);
  const y0 = Math.max(0, lo - pad);
  const y1 = Math.min(100, hi + pad);
  const inner = Math.max(1, width - PAD_L - PAD_R);
  const x = (i: number) => PAD_L + (i / (n - 1)) * inner;
  const y = (v: number) => TOP + (1 - (v - y0) / (y1 - y0)) * (H - TOP);
  const yTicks = ticks(y0, y1, 4);
  const decimals = yTicks.length > 1 && yTicks[1] - yTicks[0] < 0.1 ? 2 : yTicks.length > 1 && yTicks[1] - yTicks[0] < 1 ? 1 : 0;

  const barTop = H + GAP;
  const maxBar = Math.max(1, ...bars.map((b) => Math.abs(b.eok)));
  const zero = barTop + BAR_H / 2;
  const xCount = width < 480 ? 3 : 5;
  const xLabels = Array.from({ length: xCount }, (_, k) => Math.round((k / (xCount - 1)) * (n - 1)));
  const longSpan = period === "y3" || period === "all" || period === "y1";
  const pick = at === null ? null : Math.min(at, n - 1);
  const pickBar = pick === null ? null : bars.find((b) => pick >= b.from && pick <= b.to) ?? null;
  const unitText = { day: "하루", week: "한 주", month: "한 달" }[unit];

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - PAD_L) / inner) * (n - 1)))));
  };

  return (
    <div ref={box}>
      <p className="min-h-10 text-sm leading-5" aria-live="off">
        {pick === null ? (
          <>
            <span className="text-muted-foreground">{rows[0][0]}부터 </span>
            <b>
              <Diff v={Math.round((rows[n - 1][1] - rows[0][1]) * 100) / 100} unit />
            </b>
            <span className="block text-xs text-muted-foreground">
              최고 {hi.toFixed(2)}% ({rows[hiAt][0]}) · 최저 {lo.toFixed(2)}% ({rows[loAt][0]})
            </span>
          </>
        ) : (
          <>
            <span className="text-muted-foreground">{dateText(rows[pick][0], true)} </span>
            <b className="tabular-nums">{rows[pick][1].toFixed(2)}%</b>
            <span className="block text-xs text-muted-foreground">
              {pickBar ? (
                <>
                  {unit === "day" ? "이날" : unit === "week" ? "이 주" : "이 달"} 순매수 <span className={`tabular-nums ${tone(pickBar.eok)}`}>{moneyText(pickBar.eok)}</span>
                </>
              ) : (
                "순매수 자료 없음"
              )}
            </span>
          </>
        )}
      </p>
      {width > 0 && (
        <svg
          width={width}
          height={barTop + BAR_H + 22}
          role="img"
          aria-label={`${rows[0][0]}부터 ${rows[n - 1][0]}까지 외국인 지분율. 시작 ${rows[0][1]}%, 끝 ${rows[n - 1][1]}%, 최고 ${hi}%, 최저 ${lo}%.`}
          className="block touch-pan-y select-none text-foreground"
          onPointerMove={move}
          onPointerDown={move}
          onPointerLeave={() => setAt(null)}
        >
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD_L} x2={PAD_L + inner} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={0.1} />
              <text x={PAD_L + inner + 6} y={y(v) + 4} fontSize={12} fill="currentColor" fillOpacity={0.65}>
                {v.toFixed(decimals)}%
              </text>
            </g>
          ))}
          <polyline points={rows.map(([, v], i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
          {view.odd.map((o) => {
            const i = rows.findIndex(([d]) => d === o.date);
            return <circle key={o.date} cx={x(i)} cy={y(rows[i][1])} r={4.5} fill="var(--background)" stroke="#d97706" strokeWidth={2.5} />;
          })}

          <text x={PAD_L} y={barTop - 6} fontSize={12} fill="currentColor" fillOpacity={0.65}>
            외국인 순매수 ({unitText}씩{(period === "y3" || period === "all") && ", 2023년 12월부터"})
          </text>
          <line x1={PAD_L} x2={PAD_L + inner} y1={zero} y2={zero} stroke="currentColor" strokeOpacity={0.25} />
          {bars.map((b) => {
            const h = (Math.abs(b.eok) / maxBar) * (BAR_H / 2);
            const slot = inner / (n - 1);
            const w = Math.max(1.5, (b.to - b.from + 1) * slot * 0.75);
            const cx = (x(b.from) + x(b.to)) / 2;
            const left = Math.max(PAD_L, Math.min(PAD_L + inner - w, cx - w / 2));
            return <rect key={b.from} x={left} width={w} y={b.eok >= 0 ? zero - h : zero} height={h} fill={b.eok >= 0 ? "#dc2626" : "#2563eb"} fillOpacity={pickBar === b ? 1 : 0.75} />;
          })}
          {bars.length > 0 && (
            <>
              <text x={PAD_L + inner + 6} y={barTop + 9} fontSize={11} fill="currentColor" fillOpacity={0.65}>
                {moneyText(maxBar)}
              </text>
              <text x={PAD_L + inner + 6} y={barTop + BAR_H} fontSize={11} fill="currentColor" fillOpacity={0.65}>
                {moneyText(-maxBar)}
              </text>
            </>
          )}
          {xLabels.map((i, k) => (
            <text key={k} x={x(i)} y={barTop + BAR_H + 17} fontSize={12} textAnchor={k === 0 ? "start" : k === xCount - 1 ? "end" : "middle"} fill="currentColor" fillOpacity={0.65}>
              {longSpan ? rows[i][0].slice(2, 7).replace("-", ".") : rows[i][0].slice(5).replace("-", ".")}
            </text>
          ))}
          {pick !== null && (
            <g pointerEvents="none">
              <line x1={x(pick)} x2={x(pick)} y1={TOP} y2={barTop + BAR_H} stroke="currentColor" strokeOpacity={0.35} />
              <circle cx={x(pick)} cy={y(rows[pick][1])} r={4} fill="currentColor" stroke="var(--background)" strokeWidth={2} />
            </g>
          )}
        </svg>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        세로축은 0%에서 시작하지 않습니다.{view.gap && " 순매수 자료가 없는 날이 섞여 있습니다."}
        {view.odd.length > 0 && (
          <>
            {" "}
            <span aria-hidden="true" className="mx-0.5 inline-block h-2.5 w-2.5 rounded-full border-2 border-amber-600 align-[-1px]" /> 순매수로 설명되지 않는 급변일입니다.
          </>
        )}
      </p>
    </div>
  );
}
