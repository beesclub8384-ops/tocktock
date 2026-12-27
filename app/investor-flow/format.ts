import type { Subject } from "@/lib/investor-flow-core";

export const SUBJECT_LABEL: Record<Subject, string> = {
  foreign: "외국인",
  institution: "기관",
  individual: "개인",
  other: "기타법인",
  trust: "투신",
  private: "사모펀드",
  pension: "연기금",
};

/** 1.23조, 4,560억, 7.8억, 900만 (부호 없음) */
export function wonAbs(v: number): string {
  const a = Math.abs(v);
  if (a >= 0.9995e12) return `${(a / 1e12).toFixed(a >= 99.5e12 ? 0 : a >= 9.95e12 ? 1 : 2)}조`;
  if (a >= 9.95e8) return `${Math.round(a / 1e8).toLocaleString("ko-KR")}억`;
  if (a >= 0.95e8) return `${(a / 1e8).toFixed(1)}억`;
  if (a >= 5e3) return `${Math.round(a / 1e4).toLocaleString("ko-KR")}만`;
  return "0";
}
const sign = (v: number, text: string) => (text === "0" ? "0" : `${v < 0 ? "-" : "+"}${text}`);
export const won = (v: number) => sign(v, wonAbs(v));

/** 눈금: 100억, 2.5조, -5,000억 (필요 없는 소수점 0은 뺀다) */
export function wonTick(v: number): string {
  const a = Math.abs(v);
  if (a < 1) return "0";
  const [n, u] = a >= 1e12 ? [a / 1e12, "조"] : a >= 1e8 ? [a / 1e8, "억"] : [a / 1e4, "만"];
  return `${v < 0 ? "-" : ""}${Number(n.toFixed(2)).toLocaleString("ko-KR")}${u}`;
}

/** 표에 쓰는 억원 숫자 (단위 없이). 10억 미만은 소수 한 자리 */
export function eok(v: number): string {
  const a = Math.abs(v) / 1e8;
  const t = a >= 9.95 ? Math.round(a).toLocaleString("ko-KR") : a.toFixed(1);
  return sign(v, t === "0.0" ? "0" : t);
}
export const shares = (v: number) => sign(v, Math.abs(v).toLocaleString("ko-KR"));
export const price = (v: number) => `${Math.round(v).toLocaleString("ko-KR")}원`;
/** 소수 한 자리로 줄였을 때 0이면 부호를 붙이지 않는다 */
export const pct = (v: number) => (Math.abs(v) < 0.05 ? "0.0%" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);

export const dot = (d: string) => d.replaceAll("-", ".");
export const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
export const ymd = (d: string) => `${d.slice(0, 4)}년 ${md(d)}`;

/** 한국 관행: 순매수·상승 빨강, 순매도·하락 파랑 */
export const tone = (v: number | null | undefined) =>
  !v ? "" : v > 0 ? "text-red-600 dark:text-red-400" : "text-blue-600 dark:text-blue-400";

/** 받침에 맞춘 은/는, 을/를, 이/가 */
export function josa(word: string, pair: "은는" | "을를" | "이가"): string {
  const c = word.charCodeAt(word.length - 1);
  const has = c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
  return word + pair[has ? 0 : 1];
}

export const pill = (on: boolean) =>
  `inline-flex min-h-10 items-center rounded-full border px-3.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground ${
    on ? "border-foreground bg-foreground text-background" : "border-border hover:bg-muted"
  }`;
