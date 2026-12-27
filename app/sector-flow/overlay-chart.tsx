"use client";

import { memo, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { fp, md, ymdShort, type ChartPeriod, type Num } from "./format";

/**
 * 모든 업종을 한 차트에 겹쳐 보는 선 차트.
 *
 *  - 전 업종을 옅은 회색 선으로 깔고, 고른 업종만 색 선으로 띄운다(최대 5개).
 *    20개를 전부 색으로 그리면 서로 구분할 수 없어서다.
 *  - 세로축은 비율 눈금: -50% 와 +100% 가 같은 거리.
 *  - 화면 폭을 재서 그 폭에 맞춰 한 벌만 그린다(글자가 화면 따라 작아지지 않게).
 *  - 이름표 글자는 본문색, 구분은 앞의 색 점으로 한다(색 글자는 대비가 부족하다).
 *  - 시점은 마우스·손가락·아래 막대(키보드) 세 가지로 고른다. 손가락은 떼어도 값이 남는다.
 *  - 색 4개(#0072B2·#D55E00·#009E73·#CC79A7)는 라이트·다크 모두 색각 이상 구분 검사를
 *    통과한 조합이고(이름을 직접 적는 조건), 다섯째는 글자색(검정·흰색)이다.
 */

const GRAY = "#8a8a84";
export const SLOT_COLORS = ["#0072B2", "#D55E00", "#009E73", "#CC79A7", "currentColor"];
export const MAX_PICK = SLOT_COLORS.length;
const TICKS = [10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 150, 200, 300, 400, 500, 700, 1000, 1500, 2000];
const L = 46;
const T = 12;
const B = 24;
const FONT = 12;

const toPct = (v: Num): Num => (v === null ? null : v - 100);
const pctText = (v: Num): string => fp(toPct(v), 0);

function lastIndex(v: Num[]): number {
  for (let i = v.length - 1; i >= 0; i--) if (v[i] !== null) return i;
  return -1;
}

interface Picked {
  key: string;
  name: string;
  color: string;
  values: Num[];
}

interface Geo {
  x: (i: number) => number;
  y: (v: number) => number;
  lo: number;
  hi: number;
}

function linePath(v: Num[], g: Geo): string {
  let d = "";
  let pen = false;
  v.forEach((p, i) => {
    if (p === null || p <= 0) {
      pen = false;
      return;
    }
    d += `${pen ? "L" : "M"}${g.x(i).toFixed(1)} ${g.y(p).toFixed(1)}`;
    pen = true;
  });
  return d;
}

/** 가로축 글자: 짧은 기간은 월/일, 긴 기간은 달이 바뀌는 점에 '26.4' */
function axisTicks(dates: string[], width: number): { i: number; text: string }[] {
  const daily = dates.length < 60 && Date.parse(dates[dates.length - 1]) - Date.parse(dates[0]) < 100 * 86400000;
  const cand: { i: number; text: string }[] = [];
  dates.forEach((d, i) => {
    if (daily) {
      const next = dates[i + 1];
      // 주의 마지막 거래일
      if (i === 0 || !next || new Date(next).getUTCDay() <= new Date(d).getUTCDay()) cand.push({ i, text: md(d) });
    } else if (i > 0 && d.slice(0, 7) !== dates[i - 1].slice(0, 7)) cand.push({ i, text: `${d.slice(2, 4)}.${Number(d.slice(5, 7))}` });
  });
  // 글자끼리 겹치지 않게 고르게 솎는다 (마지막에서부터)
  const room = Math.max(2, Math.floor(width / 48));
  const step = Math.max(1, Math.ceil(cand.length / room));
  return cand.filter((_, k) => (cand.length - 1 - k) % step === 0);
}

/** 짚은 시점과 상관없이 그대로인 부분 (손가락을 움직일 때마다 다시 그리지 않게 따로 뗐다) */
const Still = memo(function Still({ period, picked, g, W, H, R, showPct }: { period: ChartPeriod; picked: Picked[]; g: Geo; W: number; H: number; R: number; showPct: boolean }) {
  const yTicks: number[] = [100];
  for (const t of [...TICKS].sort((a, b) => Math.abs(Math.log(a / 100)) - Math.abs(Math.log(b / 100)))) {
    if (t < g.lo || t > g.hi) continue;
    if (yTicks.some((u) => Math.abs(g.y(t) - g.y(u)) < 24)) continue;
    yTicks.push(t);
  }
  const pickedKeys = new Set(picked.map((p) => p.key));
  const mi = lastIndex(period.market);
  const ends = [
    ...picked.map((p) => {
      const i = lastIndex(p.values);
      return i < 0 ? null : { name: p.name, color: p.color, i, v: p.values[i] as number, bold: true };
    }),
    mi < 0 ? null : { name: "코스피", color: GRAY, i: mi, v: period.market[mi] as number, bold: false },
  ]
    .filter((e): e is NonNullable<typeof e> => e !== null)
    .map((e) => ({ ...e, ly: g.y(e.v) }))
    .sort((a, b) => a.ly - b.ly);
  // 이름표가 겹치면 아래로 밀고, 바닥을 넘으면 겹치는 것만 위로 되민다
  const gap = FONT + 4;
  for (let k = 1; k < ends.length; k++) ends[k].ly = Math.max(ends[k].ly, ends[k - 1].ly + gap);
  let floor = H - B;
  for (let k = ends.length - 1; k >= 0; k--) {
    ends[k].ly = Math.min(ends[k].ly, floor);
    floor = ends[k].ly - gap;
  }

  return (
    <>
      {yTicks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={g.y(t)} y2={g.y(t)} stroke={GRAY} strokeOpacity={t === 100 ? 0.9 : 0.22} strokeWidth={1} />
          <text x={L - 6} y={g.y(t) + 4} textAnchor="end" fontSize={FONT - 1} className="fill-muted-foreground">
            {pctText(t)}
          </text>
        </g>
      ))}
      {axisTicks(period.dates, W - L - R).map((t) => (
        <text key={t.i} x={g.x(t.i)} y={H - 7} textAnchor="middle" fontSize={FONT - 1} className="fill-muted-foreground">
          {t.text}
        </text>
      ))}
      {period.series
        .filter((s) => !pickedKeys.has(s.key))
        .map((s) => (
          <path key={s.key} d={linePath(s.values, g)} fill="none" stroke={GRAY} strokeOpacity={0.35} strokeWidth={1} strokeLinejoin="round" />
        ))}
      <path d={linePath(period.market, g)} fill="none" stroke={GRAY} strokeWidth={2} strokeDasharray="5 3" />
      {picked.map((p) => (
        <path key={p.key} d={linePath(p.values, g)} fill="none" stroke={p.color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
      ))}
      {ends.map((e) => (
        <g key={e.name}>
          <circle cx={g.x(e.i)} cy={g.y(e.v)} r={3} fill={e.color} />
          <circle cx={W - R + 12} cy={e.ly} r={4} fill={e.color} />
          <text x={W - R + 20} y={e.ly + 4} fontSize={FONT} fontWeight={e.bold ? 700 : 400} fill="currentColor">
            {e.name}
            {showPct ? ` ${pctText(e.v)}` : ""}
          </text>
        </g>
      ))}
    </>
  );
});

export function OverlayChart({ period, slots }: { period: ChartPeriod; slots: (string | null)[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(0);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setW(Math.round(entries[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = period.dates.length;
  const wide = W >= 640;
  const H = wide ? 440 : 340;
  const R = wide ? 140 : 90;

  const picked = useMemo<Picked[]>(
    () =>
      slots
        .map((k, slot) => {
          const s = k ? period.series.find((z) => z.key === k) : undefined;
          return s ? { key: s.key, name: s.name, values: s.values, color: SLOT_COLORS[slot] } : null;
        })
        .filter((p): p is Picked => p !== null),
    [slots, period]
  );

  const g = useMemo<Geo | null>(() => {
    // 눈금은 전 업종 기준 — 고르는 업종이 바뀌어도 축이 움직이지 않는다
    const all = [...period.series.flatMap((s) => s.values), ...period.market].filter((v): v is number => v !== null && v > 0);
    if (n < 2 || all.length === 0 || W === 0) return null;
    const lo = all.reduce((a, b) => Math.min(a, b), 100) * 0.97;
    const hi = all.reduce((a, b) => Math.max(a, b), 100) * 1.03;
    const la = Math.log(lo);
    const lb = Math.log(hi);
    return { lo, hi, x: (i) => L + (i / (n - 1)) * (W - L - R), y: (v) => T + ((lb - Math.log(v)) / (lb - la)) * (H - T - B) };
  }, [period, n, W, H, R]);

  const at = Math.min(hover ?? n - 1, n - 1);
  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - b.left) / b.width) * (n - 1)))));
  };
  const summary = [...picked.map((p) => `${p.name} ${pctText(p.values[lastIndex(p.values)] ?? null)}`), `코스피 ${pctText(period.market[lastIndex(period.market)] ?? null)}`].join(", ");
  const valueText = `${ymdShort(period.dates[at] ?? period.dates[n - 1])} ${[...picked.map((p) => `${p.name} ${pctText(p.values[at] ?? null)}`), `코스피 ${pctText(period.market[at] ?? null)}`].join(", ")}`;

  return (
    <div>
      {/* 고른 시점의 값. 높이를 미리 잡아 두어 고른 개수가 바뀌어도 차트가 밀리지 않는다 */}
      <div className="grid min-h-[6.75rem] grid-cols-2 content-start gap-x-3 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-[13px] sm:flex sm:min-h-10 sm:flex-wrap sm:items-center">
        <span className="font-bold">
          {ymdShort(period.dates[at] ?? "")}
          {at === n - 1 && <span className="font-normal text-muted-foreground"> 최신</span>}
        </span>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: GRAY }} />
          코스피 <b className="tabular-nums">{pctText(period.market[at] ?? null)}</b>
        </span>
        {picked.map((p) => (
          <span key={p.key} className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
            {p.name} <b className="tabular-nums">{pctText(p.values[at] ?? null)}</b>
          </span>
        ))}
      </div>

      <div ref={box} className="mt-2 h-[340px] sm:h-[440px]">
        {g && (
          <svg width={W} height={H} role="img" aria-label={`업종별 주가 흐름 차트. ${period.basis}. 마지막 값: ${summary}`} className="block touch-pan-y text-foreground select-none">
            <Still period={period} picked={picked} g={g} W={W} H={H} R={R} showPct={wide} />
            {hover !== null && (
              <g>
                <line x1={g.x(at)} x2={g.x(at)} y1={T} y2={H - B} stroke="currentColor" strokeOpacity={0.5} strokeWidth={1} />
                {picked.map((p) => {
                  const v = p.values[at];
                  return v === null || v === undefined ? null : <circle key={p.key} cx={g.x(at)} cy={g.y(v)} r={4} fill={p.color} className="stroke-background" strokeWidth={1.5} />;
                })}
              </g>
            )}
            <rect
              x={L}
              y={0}
              width={W - L - R}
              height={H - B}
              fill="transparent"
              onPointerMove={onMove}
              onPointerDown={onMove}
              onPointerLeave={(e) => {
                if (e.pointerType === "mouse") setHover(null);
              }}
            />
          </svg>
        )}
      </div>

      <label className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
        <span className="shrink-0">시점 옮기기</span>
        <input
          type="range"
          min={0}
          max={n - 1}
          value={at}
          aria-valuetext={valueText}
          onChange={(e) => {
            const i = Number(e.target.value);
            setHover(i === n - 1 ? null : i);
          }}
          className="h-11 w-full accent-foreground"
        />
      </label>
    </div>
  );
}
