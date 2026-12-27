"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { formatPrice, linesAt, signed, type TrendBuyDetail } from "@/lib/trend-buy-format";

/**
 * 종가·추세선(중심선)·매수선을 로그 눈금으로 그린다.
 *  - 가격은 /api/trend-buy/[기호]/prices 에서 받는다. 저장된 종가와 배율이 다르면(그사이 액면분할) 맞춰서 그린다.
 *  - 과거 구간의 1차·2차는 "그때 계산했을 매수선"(detail.h)이다. 오늘 선을 과거로 늘린 것은 단추를 눌러야 옅게 보인다.
 *    오늘 선을 과거에 그냥 그리면 그때도 거기 있었던 선으로 읽혀 실제보다 잘 맞아 보인다.
 *  - 오른쪽 옅은 칸은 오늘 선을 앞으로 늘린 구간이다.
 */
const C1 = "#2f7fd6";
const C2 = "#8b5cf6";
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
  const span0 = (Date.parse(detail.date) - Date.parse(detail.start)) / DAY / 365.25;
  const [period, setPeriod] = useState<PeriodId>(span0 > 6 ? "5" : "all");
  const [hover, setHover] = useState<number | null>(null);
  const [back, setBack] = useState(false);
  const [fit, setFit] = useState(false);
  const [width, setWidth] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const has = detail.buy1 !== undefined && detail.buy2 !== undefined;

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

  /** 그때의 매수선 (칸마다 시작 시각) */
  const past = useMemo(() => {
    const s = Date.parse(detail.start);
    return (detail.h ?? []).map(([d, b1, b2]) => ({ ms: s + d * DAY, b1, b2 }));
  }, [detail]);

  const hasHits = (detail.t1?.length ?? 0) + (detail.t2?.length ?? 0) > 0;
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

    // 세로 범위: 가격이 납작해지지 않게, 가격의 절반~두 배 안에 드는 매수선만 범위에 넣는다
    const pLo = Math.min(...pts.map((p) => p[1]));
    const pHi = Math.max(...pts.map((p) => p[1]));
    const end = linesAt(detail, iso(to));
    const line = [...past.filter((q) => q.ms >= from).flatMap((q) => [q.b1, q.b2]), detail.buy1, detail.buy2, end?.buy1, end?.buy2].filter(
      (v): v is number => typeof v === "number" && v > pLo * 0.5 && v < pHi * 1.6
    );
    const must = fit && has ? [detail.buy1!, detail.buy2!] : [];
    const lo = Math.min(pLo, ...line, ...must) * 0.93;
    const hi = Math.max(pHi, ...line, ...must) * 1.07;
    const center = linesAt(detail, detail.date)?.center;
    const hidden = (has ? ([["1차", detail.buy1!], ["2차", detail.buy2!]] as [string, number][]) : center ? ([["추세선", center]] as [string, number][]) : []).filter(([, v]) => v < lo || v > hi);
    return { from, to, last, shown, pts, lo, hi, hidden };
  }, [prices, width, period, detail, past, has, fit]);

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
  let info: { day: string; kind: "now" | "past" | "next"; price: number | null; b1: number | null; b2: number | null; note: string } | null = null;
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
    const today = (k: "center" | "buy1" | "buy2", a: number, b: number) => path(grid(a, b, 80).map((ms) => [ms, linesAt(detail, iso(ms))?.[k]]));

    // 그때의 매수선: 화면 왼쪽 끝 바로 앞 칸부터 오늘까지
    const at0 = past.findLastIndex((q) => q.ms <= from);
    const seg = past.slice(Math.max(0, at0));
    const then1: [number, number | null][] = [...seg.map((q): [number, number | null] => [q.ms, q.b1]), ...(has ? [[last, detail.buy1!] as [number, number]] : [])];
    const then2: [number, number | null][] = [...seg.map((q): [number, number | null] => [q.ms, q.b2]), ...(has ? [[last, detail.buy2!] as [number, number]] : [])];
    const next1 = has ? grid(last, to, 24).map((ms): [number, number] => [ms, linesAt(detail, iso(ms))!.buy1!]) : [];
    const next2 = has ? grid(last, to, 24).map((ms): [number, number] => [ms, linesAt(detail, iso(ms))!.buy2!]) : [];
    const band = (up: [number, number | null][], dn: [number, number | null][]) => {
      let d = "";
      for (let i = 1; i < up.length; i++) {
        const q = [up[i - 1], up[i], dn[i], dn[i - 1]];
        if (q.every((v) => v[1] !== null)) d += `M${q.map((v) => `${x(v[0]).toFixed(1)} ${y(v[1]!).toFixed(1)}`).join("L")}Z`;
      }
      return d;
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
    const center = linesAt(detail, detail.date)?.center ?? null;
    const boxes = [
      { t: "종가", v: price, fill: "var(--foreground)", ink: "var(--background)" },
      ...(has ? [{ t: "1차", v: detail.buy1!, fill: C1, ink: "#fff" }, { t: "2차", v: detail.buy2!, fill: "#7c3aed", ink: "#fff" }] : []),
    ]
      .filter((q) => q.v >= lo && q.v <= hi)
      .map((q) => ({ ...q, ly: y(q.v) }))
      .sort((p, q) => p.ly - q.ly);
    const bh = font + 9;
    for (let k = 1; k < boxes.length; k++) boxes[k].ly = Math.max(boxes[k].ly, boxes[k - 1].ly + bh + 1);
    for (let k = boxes.length - 1; k >= 0; k--) boxes[k].ly = Math.min(boxes[k].ly, k === boxes.length - 1 ? H - B - bh / 2 : boxes[k + 1].ly - bh - 1);
    const free = (py: number) => boxes.every((q) => Math.abs(q.ly - py) > bh / 2 + 6);

    const lows = detail.lows.filter((l) => Date.parse(l[0]) >= from);
    const hits = [...(detail.t1 ?? []).map((q) => ({ q, n: 1 })), ...(detail.t2 ?? []).map((q) => ({ q, n: 2 }))].filter((h) => Date.parse(h.q[0]) >= from);

    // ▲나 ○ 가까이를 짚으면 그날로 맞춘다 (설명과 값의 날짜가 어긋나지 않게)
    const reach = ((to - from) / (width - L - R)) * 7;
    const away = (d: string) => Math.abs(Date.parse(d) - (hover ?? 0));
    const hit = hover === null ? undefined : hits.filter((h) => away(h.q[0]) < reach).sort((a, b) => away(a.q[0]) - away(b.q[0]))[0];
    const low = hover === null || hit ? undefined : lows.filter((q) => away(q[0]) < reach).sort((a, b) => away(a[0]) - away(b[0]))[0];
    const at = hit ? Date.parse(hit.q[0]) : low ? Date.parse(low[0]) : (hover ?? last);
    const next = at > last + 2 * DAY;
    let near = shown[0];
    for (const p of shown) if (Math.abs(Date.parse(p[0]) - at) <= Math.abs(Date.parse(near[0]) - at)) near = p;
    const day = next ? iso(at) : near[0];
    const ms = Date.parse(day);
    const isNow = day === detail.date;
    const thenRow = isNow || next ? null : (past.findLast((q) => q.ms <= ms) ?? null);
    const l = isNow || next ? linesAt(detail, day) : null;
    info = {
      day,
      kind: next ? "next" : isNow ? "now" : "past",
      price: next ? null : near[1],
      b1: l?.buy1 ?? thenRow?.b1 ?? null,
      b2: l?.buy2 ?? thenRow?.b2 ?? null,
      note: hit
        ? `${dot(hit.q[0])} ${hit.n}차에 닿은 뒤 ${formatPrice(hit.q[1], detail.market)}: ${hit.q[2] === null ? "아직 1년이 안 됨" : `1년 뒤 ${signed(hit.q[2])}`}, 가장 내렸을 때 ${signed(hit.q[3])}`
        : low
          ? `${dot(low[0])} 저점 ${formatPrice(low[1], detail.market)}. 저점으로 확인된 날은 ${dot(low[2])}, 이미 ${formatPrice(low[3], detail.market)}`
          : "",
    };
    const move = (e: PointerEvent<SVGRectElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      setHover(Math.max(from, Math.min(to, from + ((e.clientX - r.left) / r.width) * (to - from))));
    };
    const cx = x(ms);
    body = (
      <svg width={width} height={H} role="img" aria-label={`${detail.name} 종가와 추세선, 비율 눈금`} className="block touch-pan-y select-none text-foreground">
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
          {has && <path d={band(then1, then2)} fill={C1} fillOpacity={0.1} />}
          {has && <path d={band(next1, next2)} fill={C1} fillOpacity={0.2} />}
          <path d={today("center", from, to)} fill="none" stroke={GRAY} strokeWidth={1.5} />
          {back && has && (
            <>
              <path d={today("buy1", from, last)} fill="none" stroke={C1} strokeWidth={1.25} strokeOpacity={0.55} strokeDasharray="2 4" />
              <path d={today("buy2", from, last)} fill="none" stroke={C2} strokeWidth={1.25} strokeOpacity={0.55} strokeDasharray="2 4" />
            </>
          )}
          <path d={path(then2)} fill="none" stroke={C2} strokeWidth={1.5} strokeDasharray="5 3" />
          <path d={path(then1)} fill="none" stroke={C1} strokeWidth={2} />
          <path d={path(next2)} fill="none" stroke={C2} strokeWidth={2.25} strokeDasharray="5 3" />
          <path d={path(next1)} fill="none" stroke={C1} strokeWidth={3} />
          <path d={path(pts)} fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinejoin="round" />
          {lows.map((q) => (
            <circle key={q[0]} cx={x(Date.parse(q[0]))} cy={y(q[1])} r={3.75} fill="var(--background)" stroke="currentColor" strokeWidth={1.5} />
          ))}
          {hits.map((h) => {
            const px = x(Date.parse(h.q[0]));
            const k = hits.length > (small ? 12 : 24) ? 0.7 : 1;
            const py = y(h.q[1]) + 8 * k;
            return <path key={`${h.n}${h.q[0]}`} d={`M${px} ${py - 6 * k}L${px + 5.5 * k} ${py + 4 * k}L${px - 5.5 * k} ${py + 4 * k}Z`} fill={h.n === 1 ? C1 : C2} stroke="var(--background)" strokeWidth={1} />;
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
        {center !== null && has && center >= lo && center <= hi && free(y(center)) && !niceTicks(lo, hi).some((v) => Math.abs(y(v) - y(center)) < font + 1) && (
          <text x={width - R + 7} y={y(center) + 4} fontSize={font} fill={GRAY}>
            추세선
          </text>
        )}
        {view.hidden
          .filter(([, v]) => v < lo)
          .sort((a, b) => a[1] - b[1])
          .map(([t, v], i) => (
            <text key={t} x={width - R - 6} y={H - B - 6 - i * (font + 4)} textAnchor="end" fontSize={font} fontWeight={700} fill={t === "1차" ? C1 : t === "2차" ? C2 : GRAY} stroke="var(--background)" strokeWidth={3} paintOrder="stroke">
              ↓ {t} {num(v)}
            </text>
          ))}
        {view.hidden
          .filter(([, v]) => v > hi)
          .map(([t, v], i) => (
            <text key={t} x={width - R - 6} y={T + font + i * (font + 4)} textAnchor="end" fontSize={font} fontWeight={700} fill={t === "1차" ? C1 : t === "2차" ? C2 : GRAY} stroke="var(--background)" strokeWidth={3} paintOrder="stroke">
              ↑ {t} {num(v)}
            </text>
          ))}
        {hover !== null && (
          <g>
            <line x1={next ? x(at) : cx} x2={next ? x(at) : cx} y1={T} y2={H - B} stroke="currentColor" strokeOpacity={0.45} />
            {(
              [
                [info.price, "var(--foreground)"],
                [info.b1, C1],
                [info.b2, C2],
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
  const cells: { t: string; v: number | null; c?: string }[] = info ? [{ t: "종가", v: info.price }, ...(has ? [{ t: "1차 매수선", v: info.b1, c: C1 }, { t: "2차 매수선", v: info.b2, c: C2 }] : [])] : [];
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
            {fit ? "가격만 크게 보기" : "매수선까지 다 보기"}
          </button>
        )}
      </div>

      <div className={`mt-3 rounded-xl bg-muted/40 px-3 py-2 tabular-nums ${has ? "h-[8.75rem] sm:h-[7rem]" : "h-[8.25rem] sm:h-[7rem]"}`}>
        {info && hover === null && (
          <p className="flex h-full items-center text-sm leading-relaxed text-muted-foreground">
            {has
              ? "차트를 짚으면 그날의 종가와, 그때 계산했을 매수선이 여기에 나옵니다. ▲나 ○를 짚으면 그 뒤에 어떻게 됐는지 볼 수 있습니다."
              : "차트를 짚으면 그날의 종가가 여기에 나옵니다."}
          </p>
        )}
        {info && hover !== null && (
          <>
            <p className="flex min-h-6 items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                <b className="text-sm text-foreground">{dot(info.day)}</b>{" "}
                {!has ? "" : info.kind === "now" ? "가장 최근" : info.kind === "next" ? "선을 늘린 값 (주가 예상이 아님)" : info.b1 === null ? (detail.h ? "그때는 매수선을 낼 수 없었음" : "") : "그때 계산한 매수선"}
              </span>
              <button type="button" onClick={() => setHover(null)} className="shrink-0 rounded border border-border px-2 py-0.5 text-foreground">
                닫기
              </button>
            </p>
            <dl className="mt-1 grid grid-cols-3 gap-2">
              {cells.map((c) => (
                <div key={c.t}>
                  <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                    {c.c && <span className="inline-block h-2 w-2 rounded-full" style={{ background: c.c }} />}
                    {c.t}
                  </dt>
                  <dd className="whitespace-nowrap text-[15px] font-bold sm:text-lg">{formatPrice(c.v, detail.market)}</dd>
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
            {detail.a !== undefined && <Key c={GRAY} t="추세선 (오늘 그은 중심선)" />}
            {has && (
              <>
                <Key c={C1} t="1차 매수선" w={3} />
                <Key c={C2} t="2차 매수선" w={2} dash />
                {hasHits && <li>
                  <span style={{ color: C1 }}>▲</span>
                  <span style={{ color: C2 }}>▲</span> 매수선에 닿은 다음 날
                </li>}
              </>
            )}
            {detail.lows.length > 0 && <li>○ 과거 저점</li>}
          </ul>
          {has && (
            <label className="mt-2 inline-flex items-center gap-2 py-1 text-xs text-muted-foreground">
              <input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} className="h-4 w-4" />
              오늘 매수선을 과거로 늘려 보기 (점선. 그때는 없던 선입니다)
            </label>
          )}
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {detail.h && "과거의 1차·2차는 그날 전까지의 자료만으로 계산한 값입니다. 선이 없는 구간은 매수선을 낼 수 없던 때입니다. "}
            {has && "오른쪽 회색 칸은 오늘 선을 앞으로 늘린 구간입니다. "}
            세로축은 비율 눈금(같은 높이 = 같은 비율)입니다.
            {scaled && " 그사이 주식 분할 등으로 가격 기준이 바뀌어, 계산한 날의 종가에 맞춰 그렸습니다."}
          </p>
        </>
      )}
    </section>
  );
}

function Key({ c, t, w = 1.5, dash }: { c: string; t: string; w?: number; dash?: boolean }) {
  return (
    <li className="flex items-center gap-1.5">
      <svg width={20} height={8} aria-hidden="true">
        <line x1={0} x2={20} y1={4} y2={4} stroke={c} strokeWidth={w} strokeDasharray={dash ? "5 3" : undefined} />
      </svg>
      {t}
    </li>
  );
}
