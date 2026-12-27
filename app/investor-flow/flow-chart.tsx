"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { flowOf, type FlowDay, type FlowTotal, type Subject } from "@/lib/investor-flow-core";
import { dot, price, SUBJECT_LABEL, tone, won, wonTick } from "./format";

/**
 * 위: 주가, 아래: 누적 순매수 금액. 날짜 축을 같이 쓴다.
 * 한 칸에 두 눈금을 겹치지 않는다 — 눈금을 어떻게 잡느냐에 따라 관계가 있어 보이기 때문.
 * 주체 색은 순매수·순매도에 쓰는 빨강·파랑을 피했다. 기타법인은 나머지 값이라 회색 점선.
 */
const LINES = [
  { s: "foreign", c: "#7c5cf0", dash: undefined },
  { s: "institution", c: "#0f9f8f", dash: undefined },
  { s: "individual", c: "#d97706", dash: undefined },
  { s: "other", c: "#7a7a74", dash: "5 4" },
] as const;
export type LineId = (typeof LINES)[number]["s"];

/** 읽기 좋은 눈금. 적어도 두 개가 나오도록 간격을 줄인다 */
function niceTicks(lo: number, hi: number, n: number): number[] {
  const out = ticksBy(lo, hi, n);
  return out.length < 2 && n < 12 ? niceTicks(lo, hi, n + 2) : out;
}
function ticksBy(lo: number, hi: number, n: number): number[] {
  const span = hi - lo || Math.abs(hi) || 1;
  const raw = span / n;
  const e = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * e).find((v) => v >= raw * 0.999)!;
  const out: number[] = [];
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++) out.push(k * step);
  return out;
}

export function FlowChart({ days, totals, name, chosen, onChoose }: {
  days: FlowDay[];
  totals: Record<Subject, FlowTotal | null>;
  name: string;
  /** 사용자가 고른 선. 고르지 않았으면 null (기간을 바꿔도 남도록 바깥에서 들고 있다) */
  chosen: Record<LineId, boolean> | null;
  onChoose: (on: Record<LineId, boolean>) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  const auto = useMemo((): Record<LineId, boolean> => {
    // 기타법인은 다른 주체만큼 클 때만 처음부터 켠다 (자사주 매입처럼 흐름의 주인공일 때)
    const max = Math.max(...(["foreign", "institution", "individual"] as const).map((s) => Math.abs(totals[s]?.value ?? 0)));
    return { foreign: true, institution: true, individual: true, other: Math.abs(totals.other?.value ?? 0) >= max * 0.3 };
  }, [totals]);
  const on = chosen ?? auto;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver((es) => setWidth(Math.round(es[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** 날마다의 누적 금액. 자료가 없는 날은 앞 값을 그대로 잇는다 */
  const cum = useMemo(() => {
    const out = {} as Record<LineId, number[]>;
    for (const { s } of LINES) {
      let v = 0;
      out[s] = days.map((d) => (v += flowOf(d, s)?.[1] ?? 0));
    }
    return out;
  }, [days]);

  const n = days.length;
  const small = width < 560;
  const L = small ? 46 : 60;
  const R = small ? 52 : 64;
  const H1 = small ? 140 : 180;
  const H2 = small ? 210 : 260;
  const top2 = 18 + H1 + 44;
  const H = top2 + H2 + 28;
  const x = (i: number) => (n < 2 ? (L + width - R) / 2 : L + (i / (n - 1)) * (width - L - R));

  const v = useMemo(() => {
    const closes = days.map((d) => d.close).filter((c): c is number => c !== null);
    if (closes.length === 0) return null;
    const [pl, ph] = [Math.min(...closes), Math.max(...closes)];
    const pad = (ph - pl || ph * 0.02) * 0.08;
    const shown = LINES.filter((l) => on[l.s]).flatMap((l) => cum[l.s]);
    const [fl, fh] = [Math.min(0, ...shown), Math.max(0, ...shown)];
    const fp = (fh - fl || 1) * 0.06;
    return { p: [pl - pad, ph + pad] as const, f: [fl - fp, fh + fp] as const };
  }, [days, cum, on]);

  if (n < 2 || !v) return <div ref={box} />;
  const yp = (c: number) => 18 + H1 - ((c - v.p[0]) / (v.p[1] - v.p[0])) * H1;
  const yf = (c: number) => top2 + H2 - ((c - v.f[0]) / (v.f[1] - v.f[0])) * H2;
  const path = (list: (number | null)[], y: (c: number) => number) => {
    let d = "";
    let pen = false;
    list.forEach((c, i) => {
      if (c === null) return void (pen = false);
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(c).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  // 선 끝 이름: 겹치면 아래로 민다
  const ends = LINES.filter((l) => on[l.s])
    .map((l) => ({ ...l, y: yf(cum[l.s][n - 1]) }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 14);
  const over = ends.length ? ends[ends.length - 1].y - (top2 + H2) : 0;
  if (over > 0) for (let i = ends.length - 1, lim = top2 + H2; i >= 0; i--, lim -= 14) ends[i].y = Math.min(ends[i].y, lim);

  const ticksX = (() => {
    const count = Math.max(2, Math.min(small ? 4 : 7, n));
    const long = n > 260;
    return Array.from({ length: count }, (_, k) => Math.round((k * (n - 1)) / (count - 1))).map((i) => ({
      i,
      t: long ? days[i].date.slice(2, 7).replace("-", ".") : `${Number(days[i].date.slice(5, 7))}/${Number(days[i].date.slice(8))}`,
    }));
  })();

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setAt(Math.max(0, Math.min(n - 1, Math.round(((px - L) / (width - L - R)) * (n - 1)))));
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") return setAt(null);
    const d = { ArrowLeft: -1, ArrowRight: 1, Home: -n, End: n }[e.key];
    if (!d) return;
    e.preventDefault();
    setAt((i) => Math.max(0, Math.min(n - 1, (i ?? n - 1) + d)));
  };
  const i = Math.min(at ?? n - 1, n - 1); // 기간을 바꾸면 날 수가 줄 수 있다
  const any = LINES.some((l) => on[l.s]);
  const day = days[i];

  return (
    <section className="mt-10">
      <h3 className="text-lg font-bold tracking-tight">주가와 누적 순매수</h3>
      <p className="mt-0.5 text-sm text-muted-foreground">누적은 기간 첫날부터 그날까지의 순매수를 모두 더한 값입니다. 차트를 누르면 그날 값이 나옵니다.</p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="차트에 그릴 투자자">
        {LINES.map((l) => (
          <button
            key={l.s}
            type="button"
            aria-pressed={on[l.s]}
            onClick={() => onChoose({ ...on, [l.s]: !on[l.s] })}
            className={`inline-flex min-h-10 items-center gap-2 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground border px-3.5 text-sm ${on[l.s] ? "border-foreground/60" : "border-border text-muted-foreground line-through decoration-1"}`}
          >
            <svg width="16" height="4" aria-hidden>
              <line x1="0" x2="16" y1="2" y2="2" stroke={l.c} strokeWidth="3" strokeDasharray={l.dash} opacity={on[l.s] ? 1 : 0.4} />
            </svg>
            {SUBJECT_LABEL[l.s]}
          </button>
        ))}
      </div>

      {/* 고른 날의 값: 떠다니는 상자 대신 정해진 자리에 두어 차트와 손가락에 가리지 않게 한다 */}
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-muted/50 px-4 py-2.5 text-sm tabular-nums sm:flex sm:flex-wrap sm:gap-x-6">
        <div className="col-span-2 flex gap-2">
          <dt className="font-medium">{dot(day.date)}</dt>
          <dd>{day.close !== null ? price(day.close) : "종가 없음"}</dd>
        </div>
        {LINES.filter((l) => on[l.s]).map((l) => (
          <div key={l.s} className="flex justify-between gap-2 sm:justify-start">
            <dt className="text-muted-foreground">{SUBJECT_LABEL[l.s]} 누적</dt>
            <dd className={`font-medium ${tone(cum[l.s][i])}`}>{won(cum[l.s][i])}</dd>
          </div>
        ))}
      </dl>

      <div ref={box} className="mt-2">
        {width > 200 && (
          <svg
            width={width}
            height={H}
            className="block touch-pan-y select-none outline-none focus-visible:ring-2 focus-visible:ring-ring"
            role="img"
            tabIndex={0}
            aria-label={`${name} ${dot(days[0].date)}부터 ${dot(days[n - 1].date)}까지 주가와 누적 순매수 차트.${any ? " 마지막 날 누적: " : ""}${LINES.filter((l) => on[l.s])
              .map((l) => `${SUBJECT_LABEL[l.s]} ${won(cum[l.s][n - 1])}원`)
              .join(", ")}${any ? "." : ""} 좌우 화살표로 날짜를 옮길 수 있습니다.`}
            onPointerMove={move}
            onPointerDown={move}
            onPointerLeave={(e) => e.pointerType === "mouse" && setAt(null)}
            onKeyDown={keys}
          >
            <g className="fill-muted-foreground" fontSize={small ? 11 : 12}>
              <text x={0} y={10} className="fill-foreground" fontWeight={600}>주가 (원)</text>
              {niceTicks(v.p[0], v.p[1], 3).map((t) => (
                <g key={t}>
                  <line x1={L} x2={width - R} y1={yp(t)} y2={yp(t)} className="stroke-border" />
                  <text x={L - 6} y={yp(t) + 4} textAnchor="end">
                    {t >= 1e5 ? `${Number((t / 1e4).toFixed(1)).toLocaleString("ko-KR")}만` : t.toLocaleString("ko-KR")}
                  </text>
                </g>
              ))}
              <text x={0} y={top2 - 14} className="fill-foreground" fontWeight={600}>누적 순매수 (원)</text>
              {!any && (
                <text x={(L + width - R) / 2} y={top2 + H2 / 2 - 12} textAnchor="middle">위에서 투자자를 하나 이상 골라 주세요.</text>
              )}
              {(any ? niceTicks(v.f[0], v.f[1], 4) : [0]).map((t) => (
                <g key={t}>
                  <line x1={L} x2={width - R} y1={yf(t)} y2={yf(t)} className={Math.abs(t) < 1 ? "stroke-foreground/50" : "stroke-border"} />
                  <text x={L - 6} y={yf(t) + 4} textAnchor="end">
                    {wonTick(t)}
                  </text>
                </g>
              ))}
              {ticksX.map(({ i: k, t }, j) => (
                <text key={k} x={x(k)} y={H - 6} textAnchor={j === 0 ? "start" : j === ticksX.length - 1 ? "end" : "middle"}>
                  {t}
                </text>
              ))}
            </g>
            <path d={path(days.map((d) => d.close), yp)} fill="none" className="stroke-foreground" strokeWidth={1.8} strokeLinejoin="round" />
            {LINES.filter((l) => on[l.s]).map((l) => (
              <path key={l.s} d={path(cum[l.s], yf)} fill="none" stroke={l.c} strokeWidth={2} strokeDasharray={l.dash} strokeLinejoin="round" />
            ))}
            {ends.map((l) => (
              <text key={l.s} x={width - R + 6} y={l.y + 4} fontSize={small ? 11 : 12} className="fill-foreground">
                {SUBJECT_LABEL[l.s]}
              </text>
            ))}
            {at !== null && (
              <g pointerEvents="none">
                <line x1={x(i)} x2={x(i)} y1={18} y2={top2 + H2} className="stroke-foreground/40" />
                {day.close !== null && <circle cx={x(i)} cy={yp(day.close)} r={4} className="fill-foreground stroke-background" strokeWidth={2} />}
                {LINES.filter((l) => on[l.s]).map((l) => (
                  <circle key={l.s} cx={x(i)} cy={yf(cum[l.s][i])} r={4} fill={l.c} className="stroke-background" strokeWidth={2} />
                ))}
              </g>
            )}
          </svg>
        )}
      </div>
    </section>
  );
}
