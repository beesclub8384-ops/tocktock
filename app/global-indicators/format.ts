import type { DateKind, IndicatorDef } from "@/lib/global-indicators-catalog";
import type { LiveIndicatorData } from "@/lib/types/global-indicators";

function fixed(n: number, decimals: number): string {
  return Math.abs(n).toLocaleString("ko-KR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** 화면 자릿수로 반올림했을 때의 방향 — "-0.00" 이나 "▼ 0.00" 이 나오지 않게 */
function direction(n: number, decimals: number): -1 | 0 | 1 {
  const r = Number(n.toFixed(decimals));
  return r > 0 ? 1 : r < 0 ? -1 : 0;
}

export function formatValue(def: IndicatorDef, value: number): string {
  const dir = direction(value, def.decimals);
  return `${dir < 0 ? "−" : def.signed && dir > 0 ? "+" : ""}${fixed(value, def.decimals)}`;
}

export interface ChangeView {
  dir: -1 | 0 | 1 | null;
  /** 화면 글자 */
  text: string;
  /** 읽어 주는 글자 */
  spoken: string;
}

export function formatChange(def: IndicatorDef, d: Pick<LiveIndicatorData, "change" | "changePct">): ChangeView {
  if (d.change === null) return { dir: null, text: "비교 자료 없음", spoken: "비교 자료 없음" };
  const decimals = def.changeDecimals ?? def.decimals;
  const dir = direction(d.change, decimals);
  if (dir === 0) return { dir, text: "변동 없음", spoken: "변동 없음" };
  const unit = def.changeUnit ?? def.unit;
  const amount = `${fixed(d.change, decimals)}${unit.startsWith("%") || unit === "" ? unit : ` ${unit}`}`;
  const pct = d.changePct === null || direction(d.changePct, 1) === 0 ? "" : ` (${fixed(d.changePct, 1)}%)`;
  return { dir, text: `${dir > 0 ? "▲" : "▼"} ${amount}${pct}`, spoken: `${amount}${pct} ${dir > 0 ? "오름" : "내림"}` };
}

const kstYear = () => new Date(Date.now() + 9 * 3_600_000).getUTCFullYear();

export function formatDate(kind: DateKind, ymd: string | null): string {
  if (!ymd) return "기준일 확인 안 됨";
  const [y, m, day] = ymd.split("-").map(Number);
  const year = y === kstYear() ? "" : `${y}년 `;
  if (kind === "quarter") return `${year}${Math.floor((m - 1) / 3) + 1}분기 자료`;
  if (kind === "month") return `${year}${m}월 자료`;
  return `${year}${m}월 ${day}일 ${kind === "market" ? "시세" : "기준"}`;
}

export function formatKst(iso: string): string {
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

export const DIR_COLOR = {
  up: "text-rose-700 dark:text-rose-400",
  down: "text-blue-700 dark:text-blue-400",
  flat: "text-zinc-600 dark:text-zinc-400",
};
export const dirColor = (dir: -1 | 0 | 1 | null) => (dir === 1 ? DIR_COLOR.up : dir === -1 ? DIR_COLOR.down : DIR_COLOR.flat);

/** 카드와 상세 창이 함께 쓰는 값 정리 — 못 받았으면 마지막 값, 그것도 없으면 "—" */
export function resolve(def: IndicatorDef, d: LiveIndicatorData | undefined) {
  if (d && d.value !== null) {
    return { shown: formatValue(def, d.value), old: false, change: formatChange(def, d), date: formatDate(def.dateKind, d.date), notice: d.stale ? "새 자료 확인 필요" : null };
  }
  const g = d?.lastGood;
  if (g) {
    const [, m, day] = g.receivedOn.split("-").map(Number);
    return { shown: formatValue(def, g.value), old: true, change: null, date: formatDate(def.dateKind, g.date), notice: `새 값을 못 받음 · ${m}월 ${day}일에 받은 값` };
  }
  return { shown: "—", old: true, change: null, date: null, notice: "값을 못 받음" };
}
