"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { formatPrice, linesAt, linesAtMs, type TrendBuyDetail, type TrendBuyPoint } from "@/lib/trend-buy-format";

/**
 * 종가와 세 선(하단선·상단선·저점선)을 로그 눈금으로 그린다.
 *  - 가격은 /api/trend-buy/[기호]/prices 에서 받는다. 저장된 종가와 배율이 다르면(그사이 액면분할) 맞춰서 그린다.
 *  - 세 선은 모두 오늘까지의 자료로 그은 것이다. 과거에 그 자리에 있던 선이 아니라는 말을 차트 아래에 적는다.
 *  - 오른쪽 옅은 칸은 선을 앞으로 늘린 구간이다.
 */
const LOWER = "#D85A30";
const UPPER = "#534AB7";
const LOW = "#1D7A5A";
/** 어두운 화면에서도 보이게 선에는 살짝 밝은 색을 쓴다 */
const STROKE = { lower: "text-[#D85A30] dark:text-[#ee7a52]", upper: "text-[#534AB7] dark:text-[#9d95f0]", low: "text-[#1D7A5A] dark:text-[#3fb488]" };
const GRAY = "#8a8a84";
const DAY = 86400000;
const PERIODS = [
  { id: "2", label: "2년", years: 2 },
  { id: "5", label: "5년", years: 5 },
  { id: "10", label: "10년", years: 10 },
  { id: "all", label: "전체", years: 0 },
] as const;
type PeriodId = (typeof PERIODS)[number]["id"];

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dot = (day: string) => day.replaceAll("-", ".");

/** 읽기 좋은 눈금 4~8개 */
function niceTicks(lo: number, hi: number): number[] {
  for (const mult of [[1], [1, 3], [1, 2, 5], [1, 1.5, 2, 3, 5, 7]]) {
    const out: number[] = [];
    for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++)
      for (const m of mult) if (m * 10 ** e >= lo && m * 10 ** e <= hi) out.push(m * 10 ** e);
    if (out.length >= 4 && out.length <= 8) return out;
  }
  const raw = (hi - lo) / 5;
  const e = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * e).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

export function TrendChart({ detail }: { detail: TrendBuyDetail }) {
  const [prices, setPrices] = useState<[string, number][] | null>(null);
  const [scaled, setScaled] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [period, setPeriod] = useState<PeriodId>("all");
  const [hover, setHover] = useState<number | null>(null);
  const [fit, setFit] = useState(false);
  const [width, setWidth] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const has = detail.lower !== undefined && detail.upper !== undefined;

  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/trend-buy/${encodeURIComponent(detail.symbol)}/prices`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { prices: [string, number][] }) => {
        // 계산에 쓴 마지막 종가까지만 그린다 (장중 가격이 종가처럼 보이지 않게)
        // 계산할 때 뺀 날은 빼고, 이어 붙인 비율도 똑같이 곱한다 (선과 가격의 기준이 같아야 한다)
        const cut = new Set(detail.cut ?? []);
        const p = j.prices
          .filter((x) => x[0] >= detail.start && x[0] <= detail.date && !cut.has(x[0]))
          .map(([day, v]): [string, number] => [day, (detail.fix ?? []).reduce((a, [until, k]) => (day < until ? a * k : a), v)]);
        const last = p[p.length - 1];
        if (p.length < 2 || !last) return setFailed("차트를 그릴 만큼 가격 자료가 없습니다.");
        if (last[0] !== detail.date || detail.price === null) return setFailed("계산에 쓴 날의 가격을 받지 못해 차트를 그리지 않았습니다.");
        const f = detail.price / last[1];
        const off = Math.abs(f - 1) > 0.01;
        setScaled(off);
        setPrices(off ? p.map(([day, v]) => [day, v * f]) : p);
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setFailed("차트에 쓸 가격을 받지 못했습니다. 잠시 후 다시 열어 주세요.");
      });
    return () => ac.abort();
  }, [detail.symbol, detail.start, detail.date, detail.price, detail.cut, detail.fix]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((es) => setWidth(Math.round(es[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const small = width < 560;
  const view = useMemo(() => {
    if (!prices || width < 200) return null;
    const last = Date.parse(prices[prices.length - 1][0]);
    const first = Date.parse(prices[0][0]);
    const y = PERIODS.find((p) => p.id === period)?.years ?? 0;
    const from = y ? Math.max(first, last - y * 365.25 * DAY) : first;
    const span = last - from;
    const to = last + (has ? Math.min(365 * DAY, Math.max(45 * DAY, span * 0.14)) : span * 0.02);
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
    if (pts[pts.length - 1][0] !== last) pts.push([last, shown[shown.length - 1][1]]);

    // 세로 범위: 가격이 납작해지지 않게, 가격과 가까운 구간의 선만 범위에 넣는다
    const pLo = Math.min(...pts.map((p) => p[1]));
    const pHi = Math.max(...pts.map((p) => p[1]));
    const at = has ? [linesAtMs(detail, from), linesAtMs(detail, last), linesAtMs(detail, to)] : [];
    const line = at.flatMap((q) => (q ? [q.lower, q.upper, q.low] : [])).filter((v): v is number => typeof v === "number" && v > pLo * 0.6 && v < pHi * 1.5);
    const now: [string, number][] = has ? [["상단선", detail.upper!], ["하단선", detail.lower!], ...(typeof detail.low === "number" ? [["저점선", detail.low] as [string, number]] : [])] : [];
    const must = fit ? now.map((q) => q[1]) : [];
    const lo = Math.min(pLo, ...line, ...must) * 0.93;
    const hi = Math.max(pHi, ...line, ...must) * 1.07;
    const hidden = now.filter(([, v]) => v < lo || v > hi);
    return { from, to, last, shown, pts, lo, hi, hidden };
  }, [prices, width, period, detail, has, fit]);

  const H = small ? 360 : 500;
  const font = small ? 11 : 12;
  const L = 2;
  const R = small ? 86 : 108;
  const T = 10;
  const B = 24;
  const num = (v: number) =>
    small && v >= 1e6 ? `${(v / 1e4).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}만` : detail.market === "US" ? v.toLocaleString("en-US", v >= 100 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : Math.round(v).toLocaleString("ko-KR");
  const tickText = (v: number) =>
    detail.market === "US" ? `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : v >= 10000 ? `${(v / 10000).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}만` : v.toLocaleString("ko-KR", { maximumFractionDigits: 1 });

  let body = null;
  let info: { day: string; kind: "now" | "past" | "next"; price: number | null; lower: number | null; upper: number | null; low: number | null; note: string } | null = null;
  if (view) {
    const { from, to, last, pts, lo, hi, shown } = view;
    const x = (ms: number) => L + ((ms - from) / (to - from)) * (width - L - R);
    const y = (v: number) => T + (Math.log(hi / v) / Math.log(hi / lo)) * (H - T - B);
    const path = (a: [number, number | null | undefined][]) => {
      let d = "";
      let pen = false;
      for (const [ms, v] of a) {
        if (v === null || v === undefined) {
          pen = false;
          continue;
        }
        d += `${pen ? "L" : "M"}${x(ms).toFixed(1)} ${y(v).toFixed(1)}`;
        pen = true;
      }
      return d;
    };
    const grid = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
    const line = (k: "lower" | "upper" | "low", a: number, b: number) => path(grid(a, b, 2).map((ms) => [ms, linesAtMs(detail, ms)?.[k]]));
    const tunnel = (a: number, b: number) => {
      const [p, q] = [linesAtMs(detail, a)!, linesAtMs(detail, b)!];
      return `M${x(a)} ${y(p.lower)}L${x(b)} ${y(q.lower)}L${x(b)} ${y(q.upper)}L${x(a)} ${y(p.upper)}Z`;
    };

    // 날짜 눈금: 2년은 3개월마다, 그보다 길면 해마다
    const years = (to - from) / (365.25 * DAY);
    const ticks: { ms: number; t: string; main: boolean }[] = [];
    const y0 = new Date(from).getUTCFullYear();
    const y1 = new Date(to).getUTCFullYear();
    if (years <= 3) {
      const every = small ? 6 : 3;
      for (let k = y0; k <= y1; k++) for (let m = 0; m < 12; m += every) ticks.push({ ms: Date.UTC(k, m, 1), t: m === 0 ? String(k) : `${m + 1}월`, main: m === 0 });
    } else {
      const every = Math.max(1, Math.ceil((y1 - y0 + 1) / (small ? 5 : 10)));
      for (let k = y0; k <= y1; k++) if ((y1 - k) % every === 0) ticks.push({ ms: Date.UTC(k, 0, 1), t: String(k), main: true });
    }

    // 오른쪽 가격 상자는 모두 "오늘 값"
    const price = detail.price!;
    const boxes = [
      { t: "종가", v: price, fill: "var(--foreground)", ink: "var(--background)" },
      ...(has ? [{ t: "상단", v: detail.upper!, fill: UPPER, ink: "#fff" }, { t: "하단", v: detail.lower!, fill: "#bf4a22", ink: "#fff" }] : []),
      ...(typeof detail.low === "number" ? [{ t: "저점", v: detail.low, fill: LOW, ink: "#fff" }] : []),
    ]
      .filter((q) => q.v >= lo && q.v <= hi)
      .map((q) => ({ ...q, ly: y(q.v) }))
      .sort((p, q) => p.ly - q.ly);
    const bh = font + 9;
    for (let k = 1; k < boxes.length; k++) boxes[k].ly = Math.max(boxes[k].ly, boxes[k - 1].ly + bh + 1);
    for (let k = boxes.length - 1; k >= 0; k--) boxes[k].ly = Math.min(boxes[k].ly, k === boxes.length - 1 ? H - B - bh / 2 : boxes[k + 1].ly - bh - 1);
    const free = (py: number) => boxes.every((q) => Math.abs(q.ly - py) > bh / 2 + 6);

    const inView = (q: TrendBuyPoint) => Date.parse(q[0]) >= from;
    const hits = [
      ...(detail.tl ?? []).map((q) => ({ q, k: "lower" as const, t: "하단선에서 반등" })),
      ...(detail.tu ?? []).map((q) => ({ q, k: "upper" as const, t: "상단선에서 하락" })),
      ...(detail.td ?? []).map((q) => ({ q, k: "low" as const, t: "저점선에서 반등" })),
    ].filter((h) => inView(h.q));
    const other = detail.base === "upper" ? "lower" : "upper";
    const anchors = (
      [
        ["①", detail.p1, detail.base ?? "lower"],
        ["②", detail.p2, detail.base ?? "lower"],
        ["③", detail.p3, other],
        ["④", detail.p4, "low"],
      ] as [string, TrendBuyPoint | null | undefined, "lower" | "upper" | "low"][]
    ).filter((q): q is [string, TrendBuyPoint, "lower" | "upper" | "low"] => Boolean(q[1]) && inView(q[1]!));

    // 표시 가까이를 짚으면 그날로 맞춘다 (설명과 값의 날짜가 어긋나지 않게)
    const reach = ((to - from) / (width - L - R)) * 7;
    const away = (d: string) => Math.abs(Date.parse(d) - (hover ?? 0));
    const hit = hover === null ? undefined : hits.filter((h) => away(h.q[0]) < reach).sort((a, b) => away(a.q[0]) - away(b.q[0]))[0];
    const mark = hover === null ? undefined : anchors.filter((q) => away(q[1][0]) < reach).sort((a, b) => away(a[1][0]) - away(b[1][0]))[0];
    const at = hit ? Date.parse(hit.q[0]) : mark ? Date.parse(mark[1][0]) : (hover ?? last);
    const next = at > last + 2 * DAY;
    let near = shown[0];
    for (const p of shown) if (Math.abs(Date.parse(p[0]) - at) <= Math.abs(Date.parse(near[0]) - at)) near = p;
    const day = next ? iso(at) : near[0];
    const ms = Date.parse(day);
    const isNow = day === detail.date;
    const l = linesAt(detail, day);
    info = {
      day,
      kind: next ? "next" : isNow ? "now" : "past",
      price: next ? null : near[1],
      lower: l?.lower ?? null,
      upper: l?.upper ?? null,
      low: l?.low ?? null,
      note: [hit && `${hit.t} ${formatPrice(hit.q[1], detail.market)}`, mark && mark[1][0] === day && `선을 그리는 점 ${mark[0]}`].filter(Boolean).join(" · "),
    };
    const move = (e: PointerEvent<SVGRectElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      setHover(Math.max(from, Math.min(to, from + ((e.clientX - r.left) / r.width) * (to - from))));
    };
    const cx = x(ms);
    body = (
      <svg width={width} height={H} role="img" aria-label={`${detail.name} 종가와 하단선·상단선·저점선, 비율 눈금`} className="block touch-pan-y select-none text-foreground">
        <defs>
          <clipPath id="tb-plot">
            <rect x={L} y={T - 4} width={width - L - R} height={H - T - B + 4} />
          </clipPath>
        </defs>
        {has && <rect x={x(last)} y={T} width={Math.max(0, width - R - x(last))} height={H - T - B} fill={GRAY} fillOpacity={0.1} />}
        {niceTicks(lo, hi).map((v) => (
          <g key={v}>
            <line x1={L} x2={width - R} y1={y(v)} y2={y(v)} stroke={GRAY} strokeOpacity={0.18} />
            {free(y(v)) && (
              <text x={width - R + 7} y={y(v) + 4} fontSize={font} className="fill-muted-foreground">
                {tickText(v)}
              </text>
            )}
          </g>
        ))}
        {ticks
          .filter((k) => k.ms >= from && k.ms <= to)
          .map((k) => {
            const px = x(k.ms);
            return (
              <g key={k.ms}>
                <line x1={px} x2={px} y1={T} y2={H - B} stroke={GRAY} strokeOpacity={k.main ? 0.18 : 0.08} />
                {px > 14 && px < width - R - 8 && (
                  <text x={px} y={H - 7} textAnchor="middle" fontSize={font} fontWeight={k.main && years <= 3 ? 700 : 400} className="fill-muted-foreground">
                    {k.t}
                  </text>
                )}
              </g>
            );
          })}
        <g clipPath="url(#tb-plot)">
          {has && <path d={tunnel(from, to)} fill="#7F77DD" fillOpacity={0.14} />}
          {has && <path d={line("upper", from, to)} fill="none" stroke="currentColor" className={STROKE.upper} strokeWidth={1.75} />}
          {has && <path d={line("lower", from, to)} fill="none" stroke="currentColor" className={STROKE.lower} strokeWidth={1.75} />}
          {has && <path d={line("low", from, to)} fill="none" stroke="currentColor" className={STROKE.low} strokeWidth={1.75} />}
          <path d={path(pts)} fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinejoin="round" />
          {hits.map((h) => {
            const k = hits.length > (small ? 14 : 40) ? 0.75 : 1;
            const s = h.k === "upper" ? -1 : 1;
            const px = x(Date.parse(h.q[0]));
            const py = y(h.q[1]) + 9 * k * s;
            return <path key={`${h.k}${h.q[0]}`} d={`M${px} ${py - 6 * k * s}L${px + 5.5 * k} ${py + 4 * k * s}L${px - 5.5 * k} ${py + 4 * k * s}Z`} fill="currentColor" className={STROKE[h.k]} stroke="var(--background)" strokeWidth={1} />;
          })}
          {anchors.map(([t, q, k]) => {
            const px = x(Date.parse(q[0]));
            const py = y(q[1]);
            const up = k === "upper";
            return (
              <g key={t} className={STROKE[k]}>
                <circle cx={px} cy={py} r={4.5} fill="var(--background)" stroke="currentColor" strokeWidth={2} />
                <text x={Math.max(L + 8, Math.min(width - R - 8, px))} y={up ? py - 20 : py + 32} textAnchor="middle" fontSize={small ? 15 : 17} fontWeight={700} fill="currentColor" stroke="var(--background)" strokeWidth={4} paintOrder="stroke">
                  {t}
                </text>
              </g>
            );
          })}
        </g>
        {/* 오늘 값에서 오른쪽 상자까지 잇는 점선 */}
        {boxes.map((q) => (
          <g key={q.t}>
            <line x1={x(last)} x2={width - R} y1={y(q.v)} y2={y(q.v)} stroke={q.fill} strokeOpacity={0.7} strokeDasharray="1.5 3" />
            <line x1={width - R} x2={width - R + 4} y1={y(q.v)} y2={q.ly} stroke={q.fill} strokeOpacity={0.7} />
            <rect x={width - R + 4} y={q.ly - bh / 2} width={R - 4} height={bh} rx={3} fill={q.fill} />
            <text x={width - R + 9} y={q.ly + font / 2 - 1.5} fontSize={font} fontWeight={700} fill={q.ink}>
              {q.t}
            </text>
            <text x={width - 5} y={q.ly + font / 2 - 1.5} fontSize={font} fontWeight={700} fill={q.ink} textAnchor="end">
              {num(q.v)}
            </text>
          </g>
        ))}
        <circle cx={x(last)} cy={y(price)} r={4} fill="currentColor" stroke="var(--background)" strokeWidth={1.5} />
        {view.hidden
          .filter(([, v]) => v < lo)
          .sort((a, b) => a[1] - b[1])
          .map(([t, v], i) => (
            <text key={t} x={width - R - 6} y={H - B - 6 - i * (font + 4)} textAnchor="end" fontSize={font} fontWeight={700} fill="currentColor" className={t === "하단선" ? STROKE.lower : t === "상단선" ? STROKE.upper : STROKE.low} stroke="var(--background)" strokeWidth={3} paintOrder="stroke">
              ↓ {t} {num(v)}
            </text>
          ))}
        {view.hidden
          .filter(([, v]) => v > hi)
          .map(([t, v], i) => (
            <text key={t} x={width - R - 6} y={T + font + i * (font + 4)} textAnchor="end" fontSize={font} fontWeight={700} fill="currentColor" className={t === "하단선" ? STROKE.lower : t === "상단선" ? STROKE.upper : STROKE.low} stroke="var(--background)" strokeWidth={3} paintOrder="stroke">
              ↑ {t} {num(v)}
            </text>
          ))}
        {hover !== null && (
          <g>
            <line x1={next ? x(at) : cx} x2={next ? x(at) : cx} y1={T} y2={H - B} stroke="currentColor" strokeOpacity={0.45} />
            {(
              [
                [info.price, "var(--foreground)"],
                [info.upper, UPPER],
                [info.lower, LOWER],
                [info.low, LOW],
              ] as const
            ).map(([v, c], i) => v !== null && v >= lo && v <= hi && <circle key={i} cx={next ? x(at) : cx} cy={y(v)} r={4} fill={c} stroke="var(--background)" strokeWidth={1.5} />)}
          </g>
        )}
        <rect
          x={L}
          y={0}
          width={width - L - R}
          height={H - B}
          fill="transparent"
          className="cursor-crosshair"
          onPointerMove={move}
          onPointerDown={move}
          // 손가락은 떼어도 값이 남는다. 마우스는 벗어나면 오늘 값으로 돌아간다
          onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}
        />
      </svg>
    );
  }

  const seg = (on: boolean) => `px-3 py-1.5 ${on ? "bg-foreground font-bold text-background" : "text-muted-foreground"}`;
  const cells: { t: string; v: number | null; c?: string }[] = info ? [{ t: "종가", v: info.price }, ...(has ? [{ t: "상단선", v: info.upper, c: UPPER }, { t: "하단선", v: info.lower, c: LOWER }, { t: "저점선", v: info.low, c: LOW }] : [])] : [];
  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="inline-flex overflow-hidden rounded-lg border border-border text-sm">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === period}
              onClick={() => {
                setPeriod(p.id);
                setHover(null);
              }}
              className={seg(p.id === period)}
            >
              {p.label}
            </button>
          ))}
        </div>
        {has && (fit || (view?.hidden.length ?? 0) > 0) && (
          <button type="button" aria-pressed={fit} onClick={() => setFit(!fit)} className="rounded-lg border border-border px-3 py-1.5 text-sm">
            {fit ? "가격만 크게 보기" : "선까지 다 보기"}
          </button>
        )}
      </div>

      <div className={`mt-3 rounded-xl bg-muted/40 px-3 py-2 tabular-nums ${has ? "h-[8.75rem] sm:h-[7rem]" : "h-[8.25rem] sm:h-[7rem]"}`}>
        {info && hover === null && (
          <p className="flex h-full items-center text-sm leading-relaxed text-muted-foreground">
            {has
              ? "차트를 짚으면 그날의 종가와 세 선의 값이 여기에 나옵니다. ▲는 반등한 자리, ▼는 막혀 내려간 자리입니다."
              : "차트를 짚으면 그날의 종가가 여기에 나옵니다."}
          </p>
        )}
        {info && hover !== null && (
          <>
            <p className="flex min-h-6 items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                <b className="text-sm text-foreground">{dot(info.day)}</b>{" "}
                {!has ? "" : info.kind === "now" ? "가장 최근" : info.kind === "next" ? "선을 늘린 값 (주가 예상이 아님)" : ""}
              </span>
              <button type="button" onClick={() => setHover(null)} className="shrink-0 rounded border border-border px-2 py-0.5 text-foreground">
                닫기
              </button>
            </p>
            <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-4">
              {cells.map((c) => (
                <div key={c.t} className="flex items-baseline justify-between gap-2 sm:block">
                  <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                    {c.c && <span className="inline-block h-2 w-2 rounded-full" style={{ background: c.c }} />}
                    {c.t}
                  </dt>
                  <dd className="whitespace-nowrap text-sm font-bold sm:text-lg">{formatPrice(c.v, detail.market)}</dd>
                </div>
              ))}
            </dl>
            {info.note && <p className="mt-1 text-xs leading-[1.15rem]">{info.note}</p>}
          </>
        )}
      </div>

      <div ref={boxRef} className="mt-2 w-full" style={{ minHeight: H }}>
        {body ?? (
          <p className="flex items-center justify-center text-sm text-muted-foreground" style={{ height: failed ? 120 : H }}>
            {failed ?? "차트를 그리고 있습니다"}
          </p>
        )}
      </div>

      {body && (
        <>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {has && (
              <>
                <Key c={STROKE.upper} t="상단선" />
                <Key c={STROKE.lower} t="하단선" />
                {typeof detail.low === "number" && <Key c={STROKE.low} t="저점선" />}
                <li>▲ 반등한 자리</li>
                <li>▼ 막혀 내려간 자리</li>
                <li>①②③{detail.p4 ? "④" : ""} 선을 그리는 점</li>
              </>
            )}
          </ul>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {has && "세 선은 지금까지의 자료로 그은 것입니다. 과거의 그날에 이 자리에 있던 선이 아닙니다. 오른쪽 회색 칸은 선을 앞으로 늘린 구간입니다. "}
            세로축은 비율 눈금(같은 높이 = 같은 비율)입니다.
            {scaled && " 그사이 주식 분할 등으로 가격 기준이 바뀌어, 계산한 날의 종가에 맞춰 그렸습니다."}
          </p>
        </>
      )}
    </section>
  );
}

function Key({ c, t }: { c: string; t: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <svg width={20} height={8} aria-hidden="true" className={c}>
        <line x1={0} x2={20} y1={4} y2={4} stroke="currentColor" strokeWidth={2.5} />
      </svg>
      {t}
    </li>
  );
}
