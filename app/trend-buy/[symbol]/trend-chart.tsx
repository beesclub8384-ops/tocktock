"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { formatPrice, linesAt, type TrendBuyDetail } from "@/lib/trend-buy-format";

/**
 * 종가·중심선·매수선을 로그 눈금으로 그린다.
 *  - 가격은 /api/trend-buy/[기호]/prices 에서 받고, 선은 저장된 직선 식으로 그린다.
 *  - 오늘 오른쪽 1년은 선만 늘린 구간이라 옅게 칠한다.
 */
const BLUE = "#2f7fd6";
const GRAY = "#8a8a84";
const DAY = 86400000;
const PERIODS = [
  { id: "all", label: "전체", years: 0 },
  { id: "10", label: "10년", years: 10 },
  { id: "5", label: "5년", years: 5 },
  { id: "2", label: "2년", years: 2 },
] as const;

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function niceTicks(lo: number, hi: number): number[] {
  const pick = (mult: number[]) => {
    const out: number[] = [];
    for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++)
      for (const m of mult) {
        const v = m * 10 ** e;
        if (v >= lo && v <= hi) out.push(v);
      }
    return out;
  };
  for (const m of [[1], [1, 3], [1, 2, 5], [1, 1.5, 2, 3, 5, 7]]) {
    const t = pick(m);
    if (t.length >= 4) return t;
  }
  return pick([1, 1.2, 1.4, 1.6, 1.8, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9]);
}

export function TrendChart({ detail }: { detail: TrendBuyDetail }) {
  const [prices, setPrices] = useState<[string, number][] | null>(null);
  const [failed, setFailed] = useState(false);
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("all");
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/trend-buy/${encodeURIComponent(detail.symbol)}/prices`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      // 계산에 쓴 마지막 종가까지만 그린다 (장중 가격이 종가처럼 보이지 않게)
      .then((j: { prices: [string, number][] }) => setPrices(j.prices.filter((p) => p[0] >= detail.start && p[0] <= detail.date)))
      .catch((e: Error) => {
        if (e.name !== "AbortError") setFailed(true);
      });
    return () => ac.abort();
  }, [detail.symbol, detail.start, detail.date]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((es) => setWidth(Math.round(es[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const view = useMemo(() => {
    if (!prices || prices.length < 2 || width < 200) return null;
    const last = Date.parse(prices[prices.length - 1][0]);
    const first = Date.parse(prices[0][0]);
    const y = PERIODS.find((p) => p.id === period)?.years ?? 0;
    const from = y ? Math.max(first, last - y * 365.25 * DAY) : first;
    const span = last - from;
    const hasLine = detail.a !== undefined;
    const to = hasLine ? last + Math.min(365 * DAY, Math.max(120 * DAY, span * 0.25)) : last + span * 0.02;
    const shown = prices.filter((p) => Date.parse(p[0]) >= from);
    // 화면 폭보다 점이 많으면 묶음마다 최저·최고를 남겨 저점이 사라지지 않게 줄인다
    const step = Math.max(1, Math.floor(shown.length / (width * 1.2)));
    const pts: [number, number][] = [];
    for (let i = 0; i < shown.length; i += step) {
      const g = shown.slice(i, i + step);
      const lo = g.reduce((a, b) => (b[1] < a[1] ? b : a));
      const hi = g.reduce((a, b) => (b[1] > a[1] ? b : a));
      for (const p of lo === hi ? [lo] : lo[0] < hi[0] ? [lo, hi] : [hi, lo]) pts.push([Date.parse(p[0]), p[1]]);
    }
    const tail = shown[shown.length - 1];
    if (pts[pts.length - 1][0] !== last) pts.push([last, tail[1]]);
    const grid: number[] = [];
    for (let i = 0; i <= 120; i++) grid.push(from + ((to - from) * i) / 120);
    const lines = hasLine ? grid.map((ms) => ({ ms, l: linesAt(detail, iso(ms))! })) : [];
    let lo = Math.min(...pts.map((p) => p[1]));
    let hi = Math.max(...pts.map((p) => p[1]));
    // 축은 가격과 최근 매수선이 다 보이게 잡되, 먼 과거의 선 때문에 가격이 납작해지지 않게 한다
    const near = lines.filter((x) => x.ms >= last - span * 0.3);
    const seen = near.flatMap((x) => [x.l.center, x.l.buy1, x.l.buy2]).filter((v): v is number => v !== null && v > hi / 200 && v < lo * 2000);
    lo = Math.min(lo, ...seen);
    hi = Math.max(hi, ...seen);
    return { from, to, last, shown, pts, lines, lo: lo * 0.88, hi: hi * 1.14 };
  }, [prices, width, period, detail]);

  const H = width < 560 ? 340 : 440;
  const L = 8;
  const R = width < 560 ? 62 : 78;
  const T = 12;
  const B = 26;
  const font = width < 560 ? 11 : 12;

  let body = null;
  let info: { day: string; price: number | null; b1: number | null; b2: number | null; c: number | null } | null = null;
  if (view) {
    const { from, to, last, pts, lines, lo, hi, shown } = view;
    const x = (ms: number) => L + ((ms - from) / (to - from)) * (width - L - R);
    const y = (v: number) => T + (Math.log(hi / v) / Math.log(hi / lo)) * (H - T - B);
    const path = (a: [number, number | null][]) => {
      let d = "";
      let pen = false;
      for (const [ms, v] of a) {
        if (v === null) {
          pen = false;
          continue;
        }
        d += `${pen ? "L" : "M"}${x(ms).toFixed(1)} ${y(v).toFixed(1)}`;
        pen = true;
      }
      return d;
    };
    const pick = (k: "center" | "buy1" | "buy2") => path(lines.map((q) => [q.ms, q.l[k]]));
    const y0 = new Date(from).getUTCFullYear() + 1;
    const y1 = new Date(to).getUTCFullYear();
    const every = Math.max(1, Math.ceil((y1 - y0 + 1) / (width < 560 ? 5 : 9)));
    const years: number[] = [];
    for (let k = y0; k <= y1; k++) if ((k - y1) % every === 0) years.push(k);
    const end = lines.length ? lines[lines.length - 1].l : null;
    const tags = [
      { t: "중심선", v: end?.center ?? null },
      { t: "1차", v: end?.buy1 ?? null },
      { t: "2차", v: end?.buy2 ?? null },
    ]
      .filter((q): q is { t: string; v: number } => q.v !== null && q.v > lo && q.v < hi)
      .map((q) => ({ ...q, ly: y(q.v) }))
      .sort((p, q) => p.ly - q.ly);
    for (let k = 1; k < tags.length; k++) if (tags[k].ly - tags[k - 1].ly < font + 3) tags[k].ly = tags[k - 1].ly + font + 3;
    const lows = detail.lows.filter((l) => Date.parse(l[0]) >= from);
    const at = hover ?? last;
    let near = shown[0];
    for (const p of shown) if (Math.abs(Date.parse(p[0]) - at) <= Math.abs(Date.parse(near[0]) - at)) near = p;
    const day = at > last + 2 * DAY ? iso(at) : near[0];
    const l = linesAt(detail, day);
    info = { day, price: at > last + 2 * DAY ? null : near[1], b1: l?.buy1 ?? null, b2: l?.buy2 ?? null, c: l?.center ?? null };
    const move = (e: PointerEvent<SVGRectElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      setHover(Math.max(from, Math.min(to, from + ((e.clientX - r.left) / r.width) * (to - from))));
    };
    const tickText = (v: number) => (detail.market === "US" ? `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : v >= 10000 ? `${(v / 10000).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}만` : v.toLocaleString("ko-KR", { maximumFractionDigits: 1 }));
    body = (
      <svg width={width} height={H} role="img" aria-label={`${detail.name} 종가와 추세선, 로그 눈금`} className="block touch-pan-y select-none text-foreground">
        <defs>
          <clipPath id="tb-plot">
            <rect x={L} y={T - 4} width={width - L - R} height={H - T - B + 4} />
          </clipPath>
        </defs>
        <rect x={x(last)} y={T} width={Math.max(0, width - R - x(last))} height={H - T - B} fill={GRAY} fillOpacity={0.1} />
        {niceTicks(lo, hi).map((v) => (
          <g key={v}>
            <line x1={L} x2={width - R} y1={y(v)} y2={y(v)} stroke={GRAY} strokeOpacity={0.2} />
            <text x={L + 2} y={y(v) - 4} fontSize={font - 1} className="fill-muted-foreground">
              {tickText(v)}
            </text>
          </g>
        ))}
        {years.map((k) => (
          <text key={k} x={x(Date.UTC(k, 0, 1))} y={H - 8} textAnchor="middle" fontSize={font} className="fill-muted-foreground">
            {k}
          </text>
        ))}
        <g clipPath="url(#tb-plot)">
          <path d={pick("center")} fill="none" stroke={BLUE} strokeWidth={1.25} strokeOpacity={0.75} />
          <path d={pick("buy1")} fill="none" stroke={BLUE} strokeWidth={2.75} />
          <path d={pick("buy2")} fill="none" stroke={BLUE} strokeWidth={2} strokeDasharray="6 4" />
          <path d={path(pts)} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinejoin="round" />
          {lows.map((q) => (
            <circle key={q[0]} cx={x(Date.parse(q[0]))} cy={y(q[1])} r={4.5} fill={q[5] === "broken" ? "var(--background)" : "currentColor"} stroke="currentColor" strokeWidth={1.75} />
          ))}
          {hover !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="currentColor" strokeOpacity={0.45} />}
        </g>
        {tags.map((q) => (
          <text key={q.t} x={width - R + 6} y={q.ly + 4} fontSize={font} fontWeight={q.t === "중심선" ? 400 : 700} fill="currentColor">
            {q.t === "중심선" ? q.t : `${q.t} 매수선`}
          </text>
        ))}
        <rect x={L} y={0} width={width - L - R} height={H - B} fill="transparent" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} />
      </svg>
    );
  }

  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex overflow-hidden rounded-lg border border-border text-sm">
          {PERIODS.map((p) => (
            <button key={p.id} type="button" aria-pressed={p.id === period} onClick={() => setPeriod(p.id)} className={`px-3 py-1.5 ${p.id === period ? "bg-foreground font-bold text-background" : "text-muted-foreground"}`}>
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 min-h-[2.75rem] text-sm tabular-nums sm:min-h-0">
        {info && (
          <>
            <b>{info.day.replaceAll("-", ".")}</b>
            {info.price !== null ? ` 종가 ${formatPrice(info.price, detail.market)}` : " (선을 늘린 값)"}
            {info.b1 !== null && ` · 1차 ${formatPrice(info.b1, detail.market)} · 2차 ${formatPrice(info.b2, detail.market)}`}
          </>
        )}
      </p>
      <div ref={boxRef} className="mt-2 w-full" style={{ minHeight: H }}>
        {body ?? (
          <p className="flex items-center justify-center text-sm text-muted-foreground" style={{ height: H }}>
            {failed ? "차트에 쓸 가격을 받지 못했습니다. 잠시 후 다시 열어 주세요." : "차트를 그리고 있습니다"}
          </p>
        )}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        세로축은 비율 눈금(로그)입니다.
        {detail.a !== undefined && " 회색 칸은 선을 앞으로 늘린 구간입니다."}
        {detail.lows.length > 0 && " ● 과거 저점, ○ 1년 안에 더 내려간 저점."}
        {detail.hold === "downtrend" && " 가는 파란 선은 내려가고 있는 중심선입니다."}
      </p>
    </section>
  );
}
