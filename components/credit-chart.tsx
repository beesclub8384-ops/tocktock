"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ColorType,
  createChart,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
} from "lightweight-charts";

export interface CreditLine {
  id: string;
  label: string;
  /** [밝은 화면, 어두운 화면] */
  colors: [string, string];
  width: 1 | 2 | 3;
  axis: "left" | "right";
  points: { date: string; value: number }[];
  format: (v: number) => string;
  /** 눈금에 쓰는 짧은 표기 */
  tick: (v: number) => string;
}

const NO_GUIDES: number[] = [];
const darkQuery = "(prefers-color-scheme: dark)";

function useIsDark(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(darkQuery);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(darkQuery).matches,
    () => false
  );
}

const koDate = (d: string) => d.replaceAll("-", ".");

/**
 * 빚투 화면 공용 선 차트. 손으로 끌거나 확대하지 않는다(폰에서 화면 넘기기를 막지 않게).
 * 마우스를 올리거나 손가락으로 누르면 차트 위 한 줄에 그날 값을 보여 준다.
 */
export function CreditChart({
  lines,
  guides = NO_GUIDES,
  ariaLabel,
}: {
  lines: CreditLine[];
  guides?: number[];
  ariaLabel: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const dark = useIsDark();
  const [picked, setPicked] = useState<string | null>(null);

  const hasLeft = lines.some((l) => l.axis === "left");

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const text = dark ? "#a1a1aa" : "#52525b";
    const grid = dark ? "#27272a" : "#e4e4e7";
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: text, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: grid } },
      crosshair: { horzLine: { visible: false, labelVisible: false } },
      handleScroll: false,
      handleScale: false,
      localization: { locale: "ko-KR", dateFormat: "yyyy.MM.dd" },
      timeScale: { borderColor: grid, minBarSpacing: 0.01, lockVisibleTimeRangeOnResize: true },
      leftPriceScale: { visible: hasLeft, borderVisible: false },
      rightPriceScale: { visible: true, borderVisible: false },
    });
    chartRef.current = chart;

    let first: ISeriesApi<"Line"> | null = null;
    for (const line of lines) {
      const series = chart.addSeries(LineSeries, {
        color: line.colors[dark ? 1 : 0],
        lineWidth: line.width,
        priceScaleId: line.axis,
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: { type: "custom", minMove: 0.001, formatter: (v: number) => (v < 0 ? "" : line.tick(v)) },
      });
      series.setData(line.points.map((p) => ({ time: p.date as Time, value: p.value })));
      first ??= series;
    }
    for (const g of guides) {
      first?.createPriceLine({
        price: g,
        color: dark ? "#71717a" : "#a1a1aa",
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        axisLabelColor: dark ? "#52525b" : "#71717a",
        axisLabelTextColor: "#ffffff",
        title: "", // 이름을 붙이면 가장 최근 값을 가린다 — 뜻은 차트 아래에 적는다
      });
    }
    chart.timeScale().fitContent();

    const onPick = (p: MouseEventParams) => setPicked(p.time ? String(p.time) : null);
    chart.subscribeCrosshairMove(onPick);

    // 손가락: 도구의 기본 처리는 연달아 누르면 무시하고 표시도 남기지 않아 직접 처리한다.
    // 옆으로 문지르면 값이 따라오고, 위아래로 밀면 화면이 넘어간다(touch-action: pan-y).
    const onTouch = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || !first) return;
      const left = hasLeft ? chart.priceScale("left").width() : 0;
      const time = chart.timeScale().coordinateToTime(e.clientX - el.getBoundingClientRect().left - left);
      if (time == null) return;
      const value = lines[0].points.find((p) => p.date === time)?.value;
      if (value == null) return;
      setPicked(String(time));
      chart.setCrosshairPosition(value, time, first);
    };
    el.addEventListener("pointerdown", onTouch, true);
    el.addEventListener("pointermove", onTouch, true);

    // 폭이 바뀌면(폰 돌리기 등) 전체 기간이 다시 화면에 들어오게 한다
    const ro = new ResizeObserver(() => chart.timeScale().fitContent());
    ro.observe(el);
    return () => {
      ro.disconnect();
      el.removeEventListener("pointerdown", onTouch, true);
      el.removeEventListener("pointermove", onTouch, true);
      chart.remove();
      chartRef.current = null;
    };
  }, [lines, guides, dark, hasLeft]);

  const byDate = useMemo(
    () => lines.map((l) => new Map(l.points.map((p) => [p.date, p.value]))),
    [lines]
  );
  const lastDate = lines[0]?.points.at(-1)?.date ?? "";
  const shown = picked && byDate[0]?.has(picked) ? picked : lastDate;

  return (
    <div>
      <div className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1 text-sm tabular-nums">
        <span className="text-muted-foreground">{koDate(shown)}</span>
        {lines.map((l, i) => {
          const v = byDate[i].get(shown);
          return (
            <span key={l.id} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 rounded" style={{ backgroundColor: l.colors[dark ? 1 : 0] }} />
              {l.label} <b className="font-semibold">{v == null ? "–" : l.format(v)}</b>
            </span>
          );
        })}
      </div>
      <div ref={boxRef} role="img" aria-label={ariaLabel} className="mt-1 h-[260px] w-full touch-pan-y [&_*]:touch-pan-y sm:h-[340px]" />
    </div>
  );
}
