"use client";

/**
 * 위: 코스피 선 / 아래: 그날 개인 순매수 막대(코스피+코스닥, 억원).
 * 날짜 축만 함께 쓰고 세로축은 따로 둔다(한 그림에 축 두 개를 겹치지 않는다).
 */
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { netText, shortDate } from "@/lib/ant-trend/view";

export interface FlowPoint {
  date: string;
  close: number | null;
  chgPct: number | null;
  net: number | null; // 억원
}

const PERIODS = [
  { id: "1m", tab: "1개월", n: 20 },
  { id: "3m", tab: "3개월", n: 60 },
  { id: "all", tab: "전체", n: Infinity },
] as const;

const BUY = "#dc2626";
const SELL = "#2563eb";

/** 눈금 간격: 1·2·5 × 10^k 가운데 범위를 4칸 안팎으로 나누는 값 */
function niceStep(range: number): number {
  const raw = range / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

function joText(eok: number): string {
  if (eok === 0) return "0";
  const side = eok > 0 ? "산 " : "판 ";
  const jo = Math.abs(eok) / 10000;
  return side + (jo >= 1 ? `${Number(jo.toFixed(1))}조` : `${Math.round(Math.abs(eok)).toLocaleString("ko-KR")}억`);
}

function Chart({ pts, sel, setSel, W, font }: { pts: FlowPoint[]; sel: number; setSel: (i: number) => void; W: number; font: number }) {
  const L = font * 4.2;
  const R = 6;
  const T1 = font + 8;
  const H1 = 130;
  const T2 = T1 + H1 + font * 2 + 14;
  const H2 = 150;
  const H = T2 + H2 + font + 12;
  const n = pts.length;
  const slot = (W - L - R) / n;
  const x = (i: number) => L + slot * (i + 0.5);

  const closes = pts.map((p) => p.close).filter((v): v is number => v != null);
  const cLo = Math.min(...closes);
  const cHi = Math.max(...closes);
  const cPad = (cHi - cLo) * 0.06 || 1;
  const y1 = (v: number) => T1 + ((cHi + cPad - v) / (cHi - cLo + cPad * 2)) * H1;
  const cStep = niceStep(cHi - cLo || 1);
  const cTicks: number[] = [];
  for (let t = Math.ceil(cLo / cStep) * cStep; t <= cHi; t += cStep) cTicks.push(t);

  const nets = pts.map((p) => p.net ?? 0);
  const nHi = Math.max(...nets, 0);
  const nLo = Math.min(...nets, 0);
  const span = nHi - nLo || 1;
  const y2 = (v: number) => T2 + ((nHi - v) / span) * H2;
  const nStep = niceStep(span);
  const nTicks: number[] = [];
  for (let t = Math.ceil(nLo / nStep) * nStep; t <= nHi; t += nStep) nTicks.push(t);

  let d = "";
  let pen = false;
  pts.forEach((p, i) => {
    if (p.close == null) {
      pen = false;
      return;
    }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y1(p.close).toFixed(1)}`;
    pen = true;
  });

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - b.left) / b.width) * W;
    setSel(Math.max(0, Math.min(n - 1, Math.floor((px - L) / slot))));
  };
  const key = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    setSel(Math.max(0, Math.min(n - 1, sel + step)));
  };
  const labels = [0, Math.floor((n - 1) / 2), n - 1];
  const grid = { stroke: "currentColor", strokeOpacity: 0.12 } as const;
  const text = { fill: "currentColor", fillOpacity: 0.7, fontSize: font } as const;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block w-full cursor-crosshair select-none rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ touchAction: "pan-y" }}
      role="img"
      aria-label={`${pts[0].date}부터 ${pts[n - 1].date}까지 코스피와 개인 순매수. 좌우 화살표로 날짜를 옮길 수 있습니다. 최근 10거래일 숫자는 아래 표에도 있습니다.`}
      tabIndex={0}
      onKeyDown={key}
      onPointerDown={move}
      onPointerMove={move}
    >
      <text x={L} y={font} {...text} fontWeight={600} fillOpacity={0.9}>
        코스피
      </text>
      {cTicks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y1(t)} y2={y1(t)} {...grid} />
          <text x={L - 6} y={y1(t) + font / 3} textAnchor="end" {...text}>
            {t.toLocaleString("ko-KR")}
          </text>
        </g>
      ))}
      <path d={d} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />

      <text x={L} y={T2 - font * 0.9} {...text} fontWeight={600} fillOpacity={0.9}>
        개인 (위 = 산 날, 아래 = 판 날)
      </text>
      {nTicks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y2(t)} y2={y2(t)} {...grid} strokeOpacity={Math.abs(t) < 1e-6 ? 0.6 : 0.12} />
          <text x={L - 6} y={y2(t) + font / 3} textAnchor="end" {...text}>
            {joText(Math.abs(t) < 1e-6 ? 0 : t)}
          </text>
        </g>
      ))}
      <rect x={x(sel) - Math.max(slot, 2) / 2} y={T1} width={Math.max(slot, 2)} height={T2 + H2 - T1} fill="currentColor" fillOpacity={0.1} />
      {pts.map((p, i) =>
        p.net == null ? null : (
          <rect
            key={p.date}
            x={x(i) - (slot * 0.76) / 2}
            y={Math.min(y2(p.net), y2(0))}
            width={slot * 0.76}
            height={Math.max(1, Math.abs(y2(p.net) - y2(0)))}
            fill={p.net >= 0 ? BUY : SELL}
          />
        ),
      )}
      {p1(pts[sel], x(sel), y1)}
      {labels.map((i, k) => (
        <text key={k} x={k === 0 ? L : k === 2 ? W - R : x(i)} y={H - 4} textAnchor={k === 0 ? "start" : k === 2 ? "end" : "middle"} {...text}>
          {n > 130 ? pts[i].date.slice(2, 7).replace("-", "년 ").replace(/ 0?(\d+)$/, " $1월") : shortDate(pts[i].date).replace(/\(.*/, "")}
        </text>
      ))}
    </svg>
  );
}

function p1(p: FlowPoint, cx: number, y1: (v: number) => number) {
  return p.close == null ? null : <circle cx={cx} cy={y1(p.close)} r={4} fill="currentColor" />;
}

export function FlowChart({ points }: { points: FlowPoint[] }) {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("3m");
  const [selDate, setSelDate] = useState<string | null>(null);
  const pts = points.slice(-PERIODS.find((p) => p.id === period)!.n);
  if (pts.length < 2) return null;
  const found = pts.findIndex((p) => p.date === selDate);
  const sel = found < 0 ? pts.length - 1 : found;
  const cur = pts[sel];
  const setSel = (i: number) => setSelDate(pts[i].date);

  return (
    <div>
      <div className="flex gap-1.5" role="group" aria-label="기간">
        {PERIODS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={period === p.id}
            onClick={() => setPeriod(p.id)}
            className={`min-h-10 rounded-full border px-4 text-sm font-medium ${
              period === p.id ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {p.tab}
          </button>
        ))}
      </div>
      <p className="mt-3 min-h-12 text-sm tabular-nums sm:min-h-6" aria-live="polite">
        <b>
          {pts.length > 130 && `${cur.date.slice(0, 4)}년 `}
          {shortDate(cur.date)}
        </b>{" "}
        코스피 {cur.close == null ? "자료 없음" : cur.close.toLocaleString("ko-KR", { maximumFractionDigits: 0 })}
        {cur.chgPct != null && ` (${cur.chgPct > 0 ? "+" : ""}${cur.chgPct.toFixed(2)}%)`} · 개인{" "}
        <b className={cur.net == null ? "" : cur.net > 0 ? "text-red-600 dark:text-red-400" : "text-blue-600 dark:text-blue-400"}>
          {netText(cur.net)}
        </b>
      </p>
      <div className="mt-1 sm:hidden">
        <Chart pts={pts} sel={sel} setSel={setSel} W={360} font={11} />
      </div>
      <div className="mt-1 hidden sm:block">
        <Chart pts={pts} sel={sel} setSel={setSel} W={820} font={12} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        그림을 누르면 그날 숫자가 위에 나옵니다. 코스피 세로축은 0부터가 아닙니다.
      </p>
    </div>
  );
}
