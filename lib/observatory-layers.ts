/**
 * 두 층 — 압박과 약점 (업그레이드 2A단계, 결정 로그 27장)
 *
 * 규칙
 *  - 압박(pressure): 켜지면 "돈을 못 구하고 있다 / 시장이 흔들린다" 는 뜻인 신호
 *  - 약점(weakness): 켜지면 "충격이 오면 크게 다칠 수 있다 / 손실이 이미 쌓였다" 는 뜻인 신호
 *
 * ⚠ 이 배정은 2026-12-26 에 **지금 상태를 본 뒤** 정했다. 과거 위기에 대 보기(3단계) 전에 확정한 것이고,
 *   결과가 나빠도 바꾸지 않는다. 새 지표를 더할 때만 늘린다.
 * ⚠ 판정하지 않는다. 갈래별 판정(components)을 두 묶음으로 나눠 읽기만 한다. 두 층 중 나쁜 쪽은
 *   언제나 기존 종합 배지와 같아야 한다(scripts/test-observatory-layers.ts).
 * ⚠ 순수 데이터·함수만 둔다 (Redis 접근 없음).
 */
import { worstStatus, type ObservatoryIndicatorKey } from "@/lib/observatory-catalog";
import type { ObservatoryStatus } from "@/lib/observatory-constants";
import type { StalePart } from "@/lib/observatory-freshness";
import { whenText, type ReasonComponent } from "@/lib/observatory-reasons";

export type Layer = "pressure" | "weakness";
export const LAYERS: Layer[] = ["pressure", "weakness"];

export const LAYER_META: Record<Layer, { name: string; meaning: string }> = {
  pressure: { name: "압박", meaning: "지금 돈을 구하기 어렵거나 시장이 흔들린다는 신호" },
  weakness: { name: "약점", meaning: "충격이 오면 크게 다칠 수 있거나 손실이 이미 쌓였다는 신호" },
};

/** 갈래마다 층이 다른 지표만 객체로 적는다 (키 = ReasonComponent.id) */
export const INDICATOR_LAYER: Record<ObservatoryIndicatorKey, Layer | Record<string, Layer>> = {
  rrp: "weakness",
  reserves: "weakness",
  "sofr-iorb": "pressure",
  srf: "pressure",
  "discount-window": "pressure",
  "unrealized-losses": "weakness",
  fhlb: "pressure",
  "deposit-flight": { weekly: "pressure", uninsured: "weakness" },
  cre: "weakness",
  "basis-trade": "pressure",
  "nbfi-loans": "weakness",
  "scoos-hedge-fund": "pressure",
  "auction-bid-to-cover": "pressure",
  "auction-dealer-share": "pressure",
  "rate-volatility": "pressure",
  "foreign-holdings": "weakness",
  "dealer-treasury-positions": "pressure",
  "gz-spread": "pressure",
  "business-chargeoffs": "weakness",
  "ai-capex": "weakness",
};

/** 이 지표가 걸친 층들 (화면 순서대로) */
export function layersOf(k: ObservatoryIndicatorKey): Layer[] {
  const l = INDICATOR_LAYER[k];
  if (typeof l === "string") return [l];
  const used = new Set(Object.values(l));
  return LAYERS.filter((x) => used.has(x));
}

/** 갈래의 층. 갈래 이름을 알 수 없으면(통째로 못 읽음) null — 그 지표가 걸친 모든 층에서 확인 불가로 센다 */
export function componentLayer(k: ObservatoryIndicatorKey, componentId: string): Layer | null {
  const l = INDICATOR_LAYER[k];
  return typeof l === "string" ? l : (l[componentId] ?? null);
}

/** 갈래가 여럿인 지표에서, 어느 갈래가 켜졌는지 밝히는 이름 */
const COMPONENT_NAME: Partial<Record<ObservatoryIndicatorKey, Record<string, string>>> = {
  "deposit-flight": { weekly: "예금 이동", uninsured: "무보험 예금 비중" },
  cre: {
    delinquency: "상업용 부동산 부실채권",
    momentum: "상업용 부동산 부실채권 증가",
    concentration: "지역은행의 상업용 부동산 쏠림",
  },
};

/** 지금 상태가 언제부터 이어졌는가 — 저장된 자료로 다시 계산한 값 */
export interface SinceInfo {
  /** 지금과 같은 등급이 이어진 첫 자료 시점 */
  from: string;
  /** 주의 이상이 이어진 첫 자료 시점 (from 과 같을 수 있다) */
  firedFrom: string;
  /** true 면 그 앞을 판정할 수 없어 "적어도" 라고 말해야 한다 */
  fromOpen: boolean;
  firedOpen: boolean;
  /** 마지막 자료 시점 */
  latest: string;
}

/** 갈래 하나의 과거 판정을 다시 내는 방법 */
export interface HistoryTrack {
  component: string;
  /** 자료 시점들 (오래된 → 최신) */
  labels: string[];
  /** i 번째 자료 시점까지만 알았을 때의 판정. 판정할 수 없으면 null */
  statusAt: (i: number) => ObservatoryStatus | null;
}

/** 뒤에서부터 거슬러 올라가 지금 상태의 시작을 찾는다. 지금 켜져 있지 않으면 null */
export function findSince(t: HistoryTrack): SinceInfo | null {
  const last = t.labels.length - 1;
  if (last < 0) return null;
  const now = t.statusAt(last);
  if (now !== "caution" && now !== "warning") return null;
  let from = last;
  let sameLevel = true;
  let fromOpen = true;
  let i = last - 1;
  for (; i >= 0; i--) {
    const s = t.statusAt(i);
    if (sameLevel) {
      if (s === now) from = i;
      else {
        sameLevel = false;
        fromOpen = s === null;
      }
    }
    if (s !== "caution" && s !== "warning") {
      return {
        from: t.labels[from],
        firedFrom: t.labels[i + 1],
        fromOpen,
        firedOpen: s === null,
        latest: t.labels[last],
      };
    }
  }
  return { from: t.labels[from], firedFrom: t.labels[0], fromOpen: sameLevel, firedOpen: true, latest: t.labels[last] };
}

const WORD: Record<"caution" | "warning", string> = { caution: "주의", warning: "경보" };

/** "2022년 1분기 자료부터 주의 이상, 지금의 경보는 2024년 2분기 자료부터" */
export function sinceText(s: SinceInfo, level: "caution" | "warning"): string {
  const at = (label: string, open: boolean) => `${open ? "적어도 " : ""}${whenText(label)} 자료부터`;
  return s.firedFrom === s.from
    ? `${at(s.from, s.fromOpen)} ${WORD[level]}`
    : `${at(s.firedFrom, s.firedOpen)} 주의 이상, 지금의 ${WORD[level]}는 ${at(s.from, s.fromOpen)}`;
}

/** 월·분기 자료인가 (시점 이름으로 구분한다) */
export const isSlowLabel = (label: string) => /^\d{4}(Q[1-4]|-\d{2})$/.test(label);

/** 층 판정에 필요한 만큼만 받는다 */
export interface LayerSnapshot {
  status: ObservatoryStatus | null;
  value?: unknown;
  components?: ReasonComponent[];
  since?: Record<string, SinceInfo>;
  stale?: StalePart[] | null;
  frequent?: { components?: string[] }[];
}

export interface LayerState {
  /** 보는 지표가 없으면 "empty" */
  kind: "fired" | "normal" | "pending" | "unknown" | "empty";
  status: ObservatoryStatus | null;
  /** 배지 글자 */
  label: string;
  /** 켜진 갈래들 — 나쁜 것부터 */
  culprits: { name: string; level: "caution" | "warning"; since: SinceInfo | null }[];
  pending: ObservatoryIndicatorKey[];
  unknown: ObservatoryIndicatorKey[];
}

export function layerState(
  layer: Layer,
  keys: ObservatoryIndicatorKey[],
  snapshots: Partial<Record<ObservatoryIndicatorKey, LayerSnapshot>>,
  nameOf: (k: ObservatoryIndicatorKey) => string
): LayerState {
  const mine = keys.filter((k) => layersOf(k).includes(layer));
  if (mine.length === 0)
    return { kind: "empty", status: null, label: "보는 지표 없음", culprits: [], pending: [], unknown: [] };

  const culprits: LayerState["culprits"] = [];
  const pending: ObservatoryIndicatorKey[] = [];
  const unknown: ObservatoryIndicatorKey[] = [];
  let seen = 0; // 하나라도 읽은 지표 수
  for (const k of mine) {
    const parts = (snapshots[k]?.components ?? []).filter((c) => {
      const l = componentLayer(k, c.id);
      return l === null || l === layer;
    });
    if (parts.length === 0 || parts.some((c) => c.missing)) unknown.push(k);
    else if (parts.every((c) => c.status === null)) pending.push(k);
    if (parts.some((c) => !c.missing)) seen++;
    for (const c of parts) {
      if (c.missing || (c.status !== "caution" && c.status !== "warning")) continue;
      culprits.push({
        name: COMPONENT_NAME[k]?.[c.id] ?? nameOf(k),
        level: c.status,
        since: snapshots[k]?.since?.[c.id] ?? null,
      });
    }
  }
  culprits.sort((a, b) => (a.level === b.level ? 0 : a.level === "warning" ? -1 : 1));

  const base = { culprits, pending, unknown };
  if (culprits.length > 0) {
    const status = worstStatus(culprits.map((c) => c.level))!;
    return { ...base, kind: "fired", status, label: WORD[status as "caution" | "warning"] };
  }
  if (unknown.length > 0)
    return { ...base, kind: "unknown", status: null, label: seen === 0 ? "확인 불가" : "일부 확인 불가" };
  if (pending.length === mine.length) return { ...base, kind: "pending", status: null, label: "판정 보류" };
  return {
    ...base,
    kind: "normal",
    status: "normal",
    label: pending.length > 0 ? `정상 · 보류 ${pending.length}개` : "정상",
  };
}
