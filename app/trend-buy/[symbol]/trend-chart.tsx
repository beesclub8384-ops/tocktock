"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import { futureDates, stillOpen, toFrame, type Candle, type DayRow, type Frame } from "@/lib/candles";
import { exactPrice, linesAt, type TrendBuyDetail, type TrendBuyPoint, type TrendLines } from "@/lib/trend-buy-format";

/**
 * 일봉·주봉·월봉 캔들과 장기선 세 개(실선), 단기선 세 개(점선). 색은 상단선·하단선·저점선을 뜻한다.
 *  - 일봉은 /api/trend-buy/[기호]/candles 에서 받고, 주봉·월봉은 그 일봉을 묶어 만든다(lib/candles.ts).
 *  - 선은 봉마다 그 날짜의 linesAt 값을 넣는다. 가로축은 "봉 하나 = 한 칸"이라 양 끝만 이으면 연휴·거래정지 때문에 선이 어긋난다.
 *  - 선은 지금까지의 자료로 그은 것이다. 과거에 그 자리에 있던 선이 아니라는 말을 차트 아래에 적는다.
 */
type LineId = "upper" | "lower" | "low";
type Term = "long" | "short";
const TERMS: { id: Term; name: string }[] = [
  { id: "long", name: "장기" },
  { id: "short", name: "단기" },
];
/** 단기선은 마지막 주에서 13주 뒤까지만 늘린다 */
const SHORT_AHEAD = 13 * 7;
const LINES: { id: LineId; name: string; light: string; dark: string; tag: string }[] = [
  { id: "upper", name: "상단선", light: "#534AB7", dark: "#9d95f0", tag: "#534AB7" },
  { id: "lower", name: "하단선", light: "#D85A30", dark: "#ee7a52", tag: "#bf4a22" },
  { id: "low", name: "저점선", light: "#1D7A5A", dark: "#3fb488", tag: "#1D7A5A" },
];
const UP = "#e0393e";
const DOWN = "#2f6fde";
const FRAMES: { id: Frame; label: string }[] = [
  { id: "D", label: "일봉" },
  { id: "W", label: "주봉" },
  { id: "M", label: "월봉" },
];
const PERIODS = [
  { years: 1, label: "1년" },
  { years: 3, label: "3년" },
  { years: 5, label: "5년" },
  { years: 0, label: "전체" },
];
const DAY = 86400000;
/** 오른쪽에 비워 두는 폭 (선을 앞으로 늘린 자리) */
const ROOM = 0.13;

const dot = (d: string) => d.replaceAll("-", ".");
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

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

/** 축 눈금용 짧은 표기 */
function axisPrice(v: number, us: boolean): string {
  if (us) return v >= 1000 ? Math.round(v).toLocaleString("en-US") : v.toFixed(v < 1 ? 4 : 2);
  return Math.round(v).toLocaleString("ko-KR");
}

interface Built {
  chart: IChartApi;
  candles: ISeriesApi<"Candlestick">;
  lines: { term: Term; id: LineId; series: ISeriesApi<"Line"> }[];
  setMarks: (m: SeriesMarker<Time>[]) => void;
}

export function TrendChart({ detail }: { detail: TrendBuyDetail }) {
  const [days, setDays] = useState<DayRow[] | null>(null);
  const [backup, setBackup] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [frame, setFrame] = useState<Frame>("W");
  const [fit, setFit] = useState(false);
  const [proof, setProof] = useState(false);
  const [on, setOn] = useState<Record<Term, boolean>>({ long: true, short: true });
  const [today] = useState(() => isoOf(Date.now() + 9 * 3_600_000)); // 한국 날짜
  const [picked, setPicked] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const built = useRef<Built | null>(null);
  /** 봉 종류를 바꿔도 보던 기간을 유지한다 */
  const seen = useRef<{ from: string; to: string } | null>(null);
  const shown = useRef<{ dates: string[]; bars: Candle[] }>({ dates: [], bars: [] });
  const fitRef = useRef(false);
  const onRef = useRef(on);
  /** 새로 만든 빈 차트가 보던 기간을 덮어쓰지 않게, 봉을 채운 뒤부터 기간을 기억한다 */
  const ready = useRef(false);
  const dark = useIsDark();
  const us = detail.market === "US";
  const has = detail.lower !== undefined && detail.upper !== undefined;
  /** 장기선은 상세의 바깥 칸, 단기선은 recent. 없으면 null */
  const sets = useMemo<Record<Term, TrendLines | null>>(() => ({ long: has ? (detail as TrendBuyDetail & TrendLines) : null, short: has && detail.recent?.hold === null ? detail.recent : null }), [detail, has]);
  const recentStart = detail.recent?.start ?? "";
  /** 반등·하락 자리를 표시할 선. 장기선을 끄면 단기선 */
  const marked = on.long && sets.long ? sets.long : on.short ? sets.short : null;
  /** 단기선은 시작 주부터 앞으로 13주까지만 */
  const valueAt = useCallback(
    (t: Term, day: string) => {
      const s = sets[t];
      if (!s || (t === "short" && (day < recentStart || Date.parse(day) > Date.parse(s.weekEnd) + SHORT_AHEAD * DAY))) return null;
      return linesAt(s, day);
    },
    [sets, recentStart]
  );

  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/trend-buy/${encodeURIComponent(detail.symbol)}/candles`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { days: DayRow[]; backup?: boolean }) => {
        setBackup(Boolean(j.backup));
        setDays(j.days);
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setFailed("차트에 쓸 가격을 받지 못했습니다. 잠시 후 다시 열어 주세요.");
      });
    return () => ac.abort();
  }, [detail.symbol, detail.date]);

  const bars = useMemo(() => (days ? toFrame(days, frame) : []), [days, frame]);
  const byDate = useMemo(() => new Map(bars.map((b) => [b.date, b])), [bars]);

  // 차트 틀 (색이 바뀔 때만 다시 만든다)
  useEffect(() => {
    const el = boxRef.current;
    if (!el || !days) return;
    // 휴대폰 브라우저가 밝은 화면을 강제로 어둡게 바꾸면 배경만 바뀌고 차트 색은 그대로 남는다. 그래서 눈금과 격자는
    // 흰 배경과 검은 배경 어디서나 보이는 중간색·반투명으로 둔다(#ececee 로 두면 어두운 배경에서 새하얗게 보인다)
    const text = dark ? "#a1a1aa" : "#75757d";
    const grid = "rgba(128, 128, 136, 0.2)";
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: text, fontSize: 12, attributionLogo: true },
      grid: { vertLines: { color: grid }, horzLines: { color: grid } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { mode: PriceScaleMode.Logarithmic, borderVisible: false, scaleMargins: { top: 0.06, bottom: 0.06 } },
      timeScale: { borderVisible: false, minBarSpacing: 0.02, enableConflation: true },
      // 휴대폰에서 위아래로 밀면 화면이 넘어가고, 옆으로 밀면 차트가 움직인다
      handleScroll: { vertTouchDrag: false },
      localization: { locale: "ko-KR", dateFormat: "yyyy.MM.dd", priceFormatter: (v: number) => axisPrice(v, us) },
    });
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: UP, wickUpColor: UP, downColor: DOWN, wickDownColor: DOWN, borderVisible: false, priceLineVisible: false, lastValueVisible: true,
      // 멀리 있는 선까지 넣으면 캔들이 납작해진다. "선까지 보기"를 눌렀을 때만 넣는다
      autoscaleInfoProvider: (base: () => AutoscaleInfo | null) => {
        const r = base();
        if (!r?.priceRange || !fitRef.current) return r;
        const v = TERMS.flatMap((t) => (onRef.current[t.id] && sets[t.id] ? [sets[t.id]!.lower, sets[t.id]!.upper, sets[t.id]!.low] : [])).filter((x): x is number => typeof x === "number");
        return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, ...v), maxValue: Math.max(r.priceRange.maxValue, ...v) } };
      },
    });
    const lines: Built["lines"] = [];
    for (const { id: term } of TERMS) {
      for (const l of LINES) {
        const now = sets[term]?.[l.id];
        if (typeof now !== "number") continue;
        const long = term === "long";
        const series = chart.addSeries(LineSeries, {
          color: dark ? l.dark : l.light, lineWidth: 2, lineStyle: long ? LineStyle.Solid : LineStyle.Dashed, visible: onRef.current[term],
          priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null,
        });
        // 축에는 선 끝이 아니라 기준일의 값을 적는다. 이름까지 적으면 최근 캔들을 가려서 값만 둔다(장기 = 색칠한 칸, 단기 = 흰 칸)
        series.createPriceLine({ price: now, color: l.tag, lineVisible: false, axisLabelVisible: true, axisLabelColor: long ? l.tag : "#ffffff", axisLabelTextColor: long ? "#ffffff" : l.tag, title: "" });
        lines.push({ term, id: l.id, series });
      }
    }
    const plugin = createSeriesMarkers(candles, []);
    built.current = { chart, candles, lines, setMarks: (m) => plugin.setMarkers(m) };

    const onMove = (p: MouseEventParams) => setPicked(p.time ? String(p.time) : null);
    chart.subscribeCrosshairMove(onMove);
    const onRange = () => {
      const r = chart.timeScale().getVisibleLogicalRange();
      const d = shown.current.dates;
      if (!ready.current || !r || d.length === 0) return;
      const at = (i: number) => d[Math.max(0, Math.min(d.length - 1, Math.round(i)))];
      seen.current = { from: at(r.from), to: at(r.to) };
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    return () => {
      built.current = null;
      ready.current = false;
      chart.remove();
    };
  }, [days, dark, sets, us]);

  const showYears = useCallback((y: number) => {
    const c = built.current;
    const { bars: b } = shown.current;
    if (!c || b.length === 0) return;
    const from = y ? isoOf(Date.parse(b[b.length - 1].date) - y * 365.25 * DAY) : "";
    const i = Math.max(0, b.findIndex((x) => x.date >= from));
    const n = b.length - i;
    c.chart.timeScale().setVisibleLogicalRange({ from: i - 0.5, to: b.length - 0.5 + n * (has ? ROOM : 0.03) });
  }, [has]);

  // 봉과 선
  useEffect(() => {
    const c = built.current;
    if (!c || bars.length === 0) return;
    const keep = seen.current;
    c.candles.setData(bars.map((b) => ({ time: b.date as Time, open: b.open ?? b.close, high: b.high, low: b.low, close: b.close })));
    const next = has ? futureDates(bars[bars.length - 1].date, frame) : [];
    const dates = [...bars.map((b) => b.date), ...next];
    for (const l of c.lines) l.series.setData(dates.flatMap((d) => ((v) => (typeof v === "number" ? [{ time: d as Time, value: v }] : []))(valueAt(l.term, d)?.[l.id])));
    shown.current = { dates, bars };
    if (!keep) showYears(5);
    else {
      const at = (d: string) => ((i) => (i < 0 ? dates.length - 1 : i))(dates.findIndex((x) => x >= d));
      c.chart.timeScale().setVisibleLogicalRange({ from: at(keep.from), to: Math.max(at(keep.from) + 5, at(keep.to)) });
    }
    ready.current = true;
  }, [bars, frame, has, valueAt, dark, showYears]);

  // 표시: 저점선 반등은 늘, 나머지는 "근거 보기"에서만. 장기선을 끄면 단기선의 자리를 보여 준다
  useEffect(() => {
    const c = built.current;
    if (!c || bars.length === 0) return;
    const color = (id: LineId) => ((l) => (dark ? l.dark : l.light))(LINES.find((l) => l.id === id)!);
    const marks: SeriesMarker<Time>[] = [];
    const put = (p: TrendBuyPoint, id: LineId, text?: string) => {
      const bar = bars.find((b) => b.date >= p[0]);
      if (!bar) return;
      const over = id === "upper";
      marks.push({ time: bar.date as Time, position: over ? "aboveBar" : "belowBar", shape: over ? "arrowDown" : "arrowUp", color: color(id), size: text ? 1.4 : 1, ...(text ? { text } : {}) });
    };
    const s = marked;
    if (s) {
      s.td.forEach((p) => put(p, "low"));
      if (proof) {
        s.tl.forEach((p) => put(p, "lower"));
        s.tu.forEach((p) => put(p, "upper"));
        put(s.p1, s.base, "①");
        put(s.p2, s.base, "②");
        put(s.p3, s.base === "lower" ? "upper" : "lower", "③");
        if (s.p4) put(s.p4, "low", "④");
      }
    }
    c.setMarks(marks.sort((a, b) => (String(a.time) < String(b.time) ? -1 : 1)));
  }, [bars, proof, dark, marked]);

  useEffect(() => {
    fitRef.current = fit;
    onRef.current = on;
    built.current?.lines.forEach((l) => l.series.applyOptions({ visible: on[l.term] }));
    built.current?.chart.priceScale("right").applyOptions({ autoScale: true });
  }, [fit, on, bars, dark]);

  const last = bars[bars.length - 1];
  const bar = (picked && byDate.get(picked)) || (picked ? null : last) || null;
  const at = picked ?? last?.date;
  const rows = at ? TERMS.filter((t) => on[t.id] && sets[t.id]).map((t) => ({ ...t, v: valueAt(t.id, at) })) : [];
  const prev = bar ? bars[bars.indexOf(bar) - 1] : undefined;
  const change = bar && prev ? (bar.close / prev.close - 1) * 100 : null;
  const open = bar === last && last ? stillOpen(last.date, frame, today) : false;
  const p = (v: number | null | undefined) => (typeof v === "number" ? exactPrice(v, detail.market) : "–");
  const noOpen = days?.some((d) => d[1] === null) ?? false;

  const seg = (on: boolean) => `px-3 py-2 text-sm ${on ? "bg-foreground font-bold text-background" : "text-muted-foreground"}`;
  const toggle = (on: boolean) => `rounded-lg border px-3 py-2 text-sm ${on ? "border-foreground bg-foreground font-bold text-background" : "border-border text-muted-foreground"}`;

  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="봉 종류" className="inline-flex overflow-hidden rounded-lg border border-border">
          {FRAMES.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={f.id === frame}
              onClick={() => {
                setPicked(null);
                setFrame(f.id);
              }}
              className={seg(f.id === frame)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div role="group" aria-label="보는 기간" className="inline-flex overflow-hidden rounded-lg border border-border">
          {PERIODS.map((x) => (
            <button key={x.label} type="button" onClick={() => showYears(x.years)} className={`${seg(false)} active:bg-muted`}>
              {x.label}
            </button>
          ))}
        </div>
        {has && (
          <>
            {TERMS.filter((t) => sets[t.id]).map((t) => (
              <button key={t.id} type="button" aria-pressed={on[t.id]} onClick={() => setOn({ ...on, [t.id]: !on[t.id] })} className={toggle(on[t.id])}>
                {t.name}선
              </button>
            ))}
            <button type="button" aria-pressed={fit} onClick={() => setFit(!fit)} className={toggle(fit)}>
              선까지 보기
            </button>
            <button type="button" aria-pressed={proof} onClick={() => setProof(!proof)} className={toggle(proof)}>
              근거 보기
            </button>
          </>
        )}
      </div>

      <div className="mt-3 min-h-[8.75rem] text-[13px] tabular-nums sm:min-h-[4.75rem] sm:text-sm">
        {at && (
          <>
            <p className="flex flex-wrap gap-x-3">
              <b>{bar && frame !== "D" && bar.from !== bar.date ? `${dot(bar.from)} ~ ${dot(bar.date).slice(5)}` : dot(at)}</b>
              {bar ? (
                <>
                  <span>시 {p(bar.open)}</span>
                  <span>고 {p(bar.high)}</span>
                  <span>저 {p(bar.low)}</span>
                  <span>
                    종 <b>{p(bar.close)}</b>
                  </span>
                  {change !== null && <span style={{ color: change > 0 ? UP : change < 0 ? DOWN : undefined }}>{`${change > 0 ? "+" : ""}${change.toFixed(2)}%`}</span>}
                  {open && <span className="text-muted-foreground">{frame === "W" ? "이번 주 진행 중" : "이번 달 진행 중"}</span>}
                  {bar.tentative && <span className="text-muted-foreground">잠정</span>}
                </>
              ) : (
                <span className="text-muted-foreground">선을 앞으로 늘린 값입니다. 주가 예상이 아닙니다.</span>
              )}
            </p>
            {rows.map((t) => (
              <p key={t.id} className="mt-1 flex flex-wrap gap-x-3">
                <b>{t.name}</b>
                {t.v
                  ? LINES.filter((l) => typeof t.v![l.id] === "number").map((l) => (
                      <span key={l.id} className="inline-flex items-center gap-1">
                        <span aria-hidden="true" className="inline-block w-4 border-t-[3px]" style={{ borderColor: dark ? l.dark : l.light, borderStyle: t.id === "long" ? "solid" : "dashed" }} />
                        {l.name} {p(t.v![l.id])}
                      </span>
                    ))
                  : <span className="text-muted-foreground">이날에는 {t.name}선이 없습니다</span>}
              </p>
            ))}
          </>
        )}
      </div>

      <div className="relative mt-1 h-[420px] w-full sm:h-[560px]">
        <div ref={boxRef} role="img" aria-label={`${detail.name} ${FRAMES.find((f) => f.id === frame)!.label} 캔들과 장기선·단기선`} className="absolute inset-0" />
        {!days && <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">{failed ?? "차트를 그리고 있습니다"}</p>}
      </div>

      {days && (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {has && (
            <>
              실선은 장기선{sets.short && ", 점선은 단기선"}입니다. {marked && marked.td.length > 0 && `초록 ▲는 ${on.long ? "장기" : "단기"} 저점선에서 반등한 자리입니다. `} {proof && marked && "주황 ▲는 하단선에서 반등한 자리, 보라 ▼는 상단선에서 막혀 내려간 자리이고, ①②③④는 선을 그리는 점입니다. "}선은 지금까지의 주봉 종가로 그은 것이라 과거의 그날에 이 자리에 있던 선이 아닙니다.{" "}
            </>
          )}
          세로축은 비율 눈금(같은 높이 = 같은 비율)입니다. 주봉과 월봉은 일봉을 묶어 만듭니다.
          {backup && " 지금은 보관된 자료를 읽지 못해 Yahoo Finance 가격으로 그렸습니다. 선과 조금 어긋날 수 있습니다."}
          {noOpen && " 1992년 6월 15일 전 미국 자료에는 시가가 없어 몸통 없이 그렸습니다."} 차트 도구: TradingView Lightweight Charts™, Copyright © 2026{" "}
          <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" className="underline">
            TradingView, Inc.
          </a>
        </p>
      )}
    </section>
  );
}
