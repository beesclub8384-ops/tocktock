/**
 * 1층 결론 (업그레이드 2B단계) — "지금 어떤가 / 왜인가 / 무엇이 달라졌나" 를 쉬운 말로 (결정 로그 참고)
 *
 * ⚠ 판정하지 않는다. 갈래별 판정(components)·시작 시점(since)·판정 기록(status-log)을 읽어 문장으로 옮기기만 한다.
 * ⚠ 지표 개수로 점수를 매기지 않는다("12개 중 1개" 같은 말 금지). 전체 위험 점수도 만들지 않는다.
 * ⚠ 뜻 문장(why)은 판정 규칙이 실제로 보는 것만 말한다. 규칙이 "수준" 을 보면 수준으로, "변화" 를 보면 변화로 쓴다.
 * ⚠ 순수 함수만 둔다 (Redis 접근 없음).
 */
import type { ObservatoryIndicatorKey } from "@/lib/observatory-catalog";
import type { ObservatoryStatus } from "@/lib/observatory-constants";
import {
  componentLayer,
  layersOf,
  layerState,
  type Layer,
  type LayerSnapshot,
  type LayerState,
  type SinceInfo,
} from "@/lib/observatory-layers";
import { whenText } from "@/lib/observatory-reasons";
import type { StatusLog } from "@/lib/observatory-status-log";

type Fired = "caution" | "warning";
type Cadence = "매일" | "매주" | "입찰마다" | "매월" | "분기마다";

interface Plain {
  /** 쉬운 이름 */
  name: string;
  cadence: Cadence;
  /** 켜졌을 때 그 뜻 — [주의, 경보] */
  why: [string, string];
}

/** "지표/갈래" → 쉬운 말 */
export const PLAIN: Record<string, Plain> = {
  "rrp/balance": {
    name: "남는 돈을 맡겨 두는 쿠션(역레포)",
    cadence: "매일",
    why: ["쿠션이 얇습니다.", "쿠션이 거의 남지 않았습니다."],
  },
  "reserves/balance": {
    name: "은행이 연준에 맡겨 둔 현금(지급준비금)",
    cadence: "매주",
    why: ["넉넉하다고 보는 기준보다 적습니다.", "위험하다고 보는 기준보다 적습니다."],
  },
  "sofr-iorb/spread": {
    name: "하루짜리 돈을 빌리는 이자(SOFR−IORB)",
    cadence: "매일",
    why: [
      "최근 2주 가운데 절반 이상, 연준이 은행에 주는 이자보다 높았습니다.",
      "최근 2주 안에, 월말이 아닌데도 연준이 은행에 주는 이자보다 크게 높아진 날이 있었습니다.",
    ],
  },
  "srf/usage": {
    name: "담보를 맡기고 연준에서 돈을 빌리는 창구(SRF)",
    cadence: "매일",
    why: ["최근 2주 안에 눈에 띄는 금액이 쓰인 날이 있었습니다.", "최근 2주 안에 눈에 띄는 금액이 여러 날 쓰였습니다."],
  },
  "discount-window/balance": {
    name: "은행이 연준에서 급히 빌린 돈(재할인 창구)",
    cadence: "매주",
    why: ["빌린 금액이 기준보다 많거나, 한 주 사이 크게 늘었습니다.", "빌린 금액이 경보 기준을 넘었습니다."],
  },
  "unrealized-losses/ratio": {
    name: "은행의 숨은 채권 손실(미실현손실)",
    cadence: "분기마다",
    why: ["아직 팔지 않은 채권의 손실이 자기자본에 견줘 큰 편입니다.", "아직 팔지 않은 채권의 손실이 자기자본에 견줘 매우 큽니다."],
  },
  "fhlb/growth": {
    name: "은행이 조용히 쓰는 자금줄(FHLB 차입)",
    cadence: "분기마다",
    why: ["한 분기 사이 빌린 돈이 크게 늘었습니다.", "한 분기 사이 빌린 돈이 급격히 늘었습니다."],
  },
  "deposit-flight/weekly": {
    name: "소형 은행의 예금 이탈",
    cadence: "매주",
    why: [
      "한 주 사이 소형 은행의 예금 몫이 눈에 띄게 줄고 대형 은행 쪽이 늘었습니다.",
      "한 주 사이 소형 은행의 예금 몫이 크게 줄고 대형 은행 쪽이 늘었습니다.",
    ],
  },
  "deposit-flight/uninsured": {
    name: "보험으로 보호받지 못하는 예금의 비중",
    cadence: "분기마다",
    why: ["불안할 때 빨리 빠져나갈 수 있는 예금이 많은 편입니다.", "불안할 때 빨리 빠져나갈 수 있는 예금이 매우 많습니다."],
  },
  "cre/delinquency": {
    name: "상업용 부동산의 부실 대출",
    cadence: "분기마다",
    why: ["제때 못 갚는 대출의 비율이 높은 편입니다.", "제때 못 갚는 대출의 비율이 매우 높습니다."],
  },
  "cre/momentum": {
    name: "상업용 부동산 부실이 늘어나는 속도",
    cadence: "분기마다",
    why: ["한 해 사이 못 갚는 대출의 비율이 눈에 띄게 올랐습니다.", "한 해 사이 못 갚는 대출의 비율이 크게 올랐습니다."],
  },
  "cre/concentration": {
    name: "지역은행의 상업용 부동산 쏠림",
    cadence: "분기마다",
    why: [
      "자산 가운데 상업용 부동산 대출이 많은 편이라, 부동산 값이 떨어지면 다치기 쉽습니다.",
      "자산 가운데 상업용 부동산 대출이 매우 많아, 부동산 값이 떨어지면 크게 다칠 수 있습니다.",
    ],
  },
  "basis-trade/liquidation": {
    name: "빌린 돈으로 하는 국채 거래(국채 베이시스)",
    cadence: "매주",
    why: ["쌓여 있던 규모가 평소보다 크게 줄었습니다.", "쌓여 있던 규모가 아주 크게 줄었거나, 많이 쌓인 상태에서 크게 줄었습니다."],
  },
  "nbfi-loans/growth": {
    name: "은행이 비예금 금융기관에 빌려준 돈",
    cadence: "매주",
    why: ["한 해 사이 늘어난 속도가 과거보다 빠른 편입니다.", "한 해 사이 늘어난 속도가 과거보다 매우 빠릅니다."],
  },
  "scoos-hedge-fund/net": {
    name: "헤지펀드가 돈을 빌리는 조건",
    cadence: "분기마다",
    why: ["조건이 까다로워졌다는 답이 과거보다 많은 편입니다.", "조건이 까다로워졌다는 답이 과거보다 매우 많습니다."],
  },
  "auction-bid-to-cover/window": {
    name: "미국 국채 입찰의 수요(응찰 배율)",
    cadence: "입찰마다",
    why: ["최근 4주 입찰 가운데 수요가 약했던 것이 있습니다.", "최근 4주 입찰 가운데 수요가 크게 약했던 것이 있습니다."],
  },
  "auction-dealer-share/window": {
    name: "국채 입찰에서 대형 증권사가 떠안은 몫",
    cadence: "입찰마다",
    why: ["최근 4주 입찰 가운데 떠안은 몫이 평소보다 컸던 것이 있습니다.", "최근 4주 입찰 가운데 떠안은 몫이 평소보다 크게 컸던 것이 있습니다."],
  },
  "rate-volatility/vol": {
    name: "미국 10년물 금리의 흔들림",
    cadence: "매일",
    why: ["최근 한 달 금리가 과거보다 많이 흔들린 편입니다.", "최근 한 달 금리가 과거보다 매우 크게 흔들렸습니다."],
  },
  "foreign-holdings/growth": {
    name: "해외가 가진 미국 국채",
    cadence: "매월",
    why: [
      "한 해 사이의 변화가 과거보다 나쁜 편입니다. 판 것이 아니라 국채 값이 떨어져도 이렇게 나올 수 있습니다.",
      "한 해 사이의 변화가 과거보다 매우 나쁩니다. 판 것이 아니라 국채 값이 떨어져도 이렇게 나올 수 있습니다.",
    ],
  },
  "dealer-treasury-positions/change4w": {
    name: "대형 증권사가 쌓아 둔 미국 국채",
    cadence: "매주",
    why: ["4주 사이 평소보다 많이 늘었습니다.", "4주 사이 평소보다 매우 많이 늘었습니다."],
  },
  "gz-spread/spread": {
    name: "회사채에 붙는 추가 금리(GZ 스프레드)",
    cadence: "매월",
    why: ["회사가 돈을 빌릴 때 더 내는 금리가 과거보다 높은 편입니다.", "회사가 돈을 빌릴 때 더 내는 금리가 과거보다 매우 높습니다."],
  },
  "business-chargeoffs/rate": {
    name: "은행이 떼인 기업대출(상각률)",
    cadence: "분기마다",
    why: [
      "손실로 처리한 비율이 과거보다 높은 편입니다. 이미 난 손실이 늦게 나타나는 자료입니다.",
      "손실로 처리한 비율이 과거보다 매우 높습니다. 이미 난 손실이 늦게 나타나는 자료입니다.",
    ],
  },
  "ai-capex/growth": {
    name: "대형 기술기업의 설비투자",
    cadence: "분기마다",
    why: ["한 해 사이 늘어난 속도가 과거보다 빠른 편입니다.", "한 해 사이 늘어난 속도가 과거보다 매우 빠릅니다."],
  },
};

/** 이만큼(일) 넘게 주의 이상이 이어졌으면 "오래 켜져 있는 신호" */
export const LONG_RUNNING_DAYS = 180;
/** 변화를 보여 주는 기간(일) */
export const CHANGE_WINDOW_DAYS = 7;
const DAY = 86_400_000;

export interface ConclusionItem {
  id: string;
  indicator: ObservatoryIndicatorKey;
  layer: Layer;
  level: Fired;
  name: string;
  why: string;
  cadence: Cadence;
  since: SinceInfo | null;
}

/** 자료 시점 이름 → 그 기간의 마지막 날 (UTC ms). 알 수 없으면 null */
export function labelEnd(label: string): number | null {
  const q = /^(\d{4})Q([1-4])$/.exec(label);
  if (q) return Date.UTC(Number(q[1]), Number(q[2]) * 3, 0);
  const d = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(label);
  if (!d) return null;
  return d[3] ? Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3])) : Date.UTC(Number(d[1]), Number(d[2]), 0);
}

const isLong = (s: SinceInfo | null, now: number) => {
  const t = s ? labelEnd(s.firedFrom) : null;
  return t !== null && now - t >= LONG_RUNNING_DAYS * DAY;
};

/* ── 첫 문장 ────────────────────────────────────────────────── */

const HEAD: Record<Layer, Record<ObservatoryStatus, string>> = {
  pressure: {
    normal: "지금 돈이 막히거나 시장이 흔들린다는 신호는 켜져 있지 않습니다",
    caution: "지금 돈을 구하기가 조금 빡빡하거나 시장이 흔들린다는 신호가 있습니다",
    warning: "지금 돈을 구하기 어렵거나 시장이 크게 흔들린다는 신호가 있습니다",
  },
  weakness: {
    normal: "충격이 오면 크게 다칠 만한 곳이라는 신호는 켜져 있지 않습니다",
    caution: "충격이 오면 다칠 수 있는 약한 곳이 있습니다",
    warning: "충격이 오면 크게 다칠 수 있는 약한 곳이 있습니다",
  },
};
const LAYER_NAME: Record<Layer, string> = { pressure: "압박", weakness: "약점" };

export function headline(layer: Layer, s: LayerState): string {
  if (s.status === null) {
    const what = layer === "pressure" ? "지금 돈이 막혔는지" : "약한 곳이 있는지";
    return `${what}는 ${s.kind === "pending" ? "아직 판정할 수 없습니다" : "자료를 다 읽지 못해 말할 수 없습니다"}(${LAYER_NAME[layer]}: ${s.label}).`;
  }
  return `${HEAD[layer][s.status]}(${LAYER_NAME[layer]}: ${s.label}).`;
}

/* ── 최근 변화 ──────────────────────────────────────────────── */

/**
 * 지금쯤 끝나 있어야 할 가장 최근 수집 시각 (평일 13:00 UTC = 22:00 KST 시작, 그 시간대 안 아무 때나 돈다).
 * 시작 뒤 90분까지는 아직 안 끝난 것으로 봐 준다.
 */
export function lastExpectedRun(now: number): number {
  for (let back = 0; ; back++) {
    const d = new Date(now - back * DAY);
    const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 13);
    const w = new Date(at).getUTCDay();
    if (w !== 0 && w !== 6 && at + 90 * 60_000 <= now) return at;
  }
}

/** ISO 시각 → "12월 28일" (한국 시간) */
export function kstDay(iso: string | number): string {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}

const STATUS_WORD = (s: ObservatoryStatus | null) =>
  s === "warning" ? "경보" : s === "caution" ? "주의" : s === "normal" ? "정상" : "판정 보류";

export interface ChangeView {
  /** 기록을 읽지 못했으면 "unreadable", 수집이 멈췄으면 "stalled", 7일이 안 쌓였으면 "collecting" */
  kind: "unreadable" | "stalled" | "collecting" | "ready";
  text: string;
  changes: { key: string; text: string; worse: boolean | null }[];
}

const RANK: Record<ObservatoryStatus, number> = { normal: 0, caution: 1, warning: 2 };

export function recentChanges(log: StatusLog | null, now: number): ChangeView {
  if (!log)
    return { kind: "unreadable", text: "판정 기록을 읽지 못해, 최근에 바뀐 것이 있는지 말할 수 없습니다.", changes: [] };
  const from = now - CHANGE_WINDOW_DAYS * DAY;
  const changes = log.changes
    // 갈래 단위로만 센다 — "overall" 은 같은 변화를 한 번 더 말하게 된다
    .filter((c) => c.component !== "overall" && Date.parse(c.at) >= from)
    .reverse()
    .map((c, i) => ({
      key: `${c.at}/${c.indicator}/${c.component}/${i}`,
      text: `${kstDay(c.at)} 확인 — ${PLAIN[`${c.indicator}/${c.component}`]?.name ?? c.indicator}: ${STATUS_WORD(c.from)} → ${STATUS_WORD(c.to)}`,
      worse: c.from === null || c.to === null ? null : RANK[c.to] > RANK[c.from],
    }));
  if (Date.parse(log.checkedAt) < lastExpectedRun(now))
    return {
      kind: "stalled",
      text: `${kstDay(log.checkedAt)} 뒤로 새 점검이 없어, 그 뒤에 바뀐 것이 있는지 말할 수 없습니다.`,
      changes,
    };
  if (Date.parse(log.baselineAt) > from)
    return {
      kind: "collecting",
      text: `기록을 모으는 중입니다(${kstDay(log.baselineAt)} 시작). ${changes.length > 0 ? "지금까지 확인한 변화입니다." : "지금까지 바뀐 판정은 없습니다."}`,
      changes,
    };
  return {
    kind: "ready",
    text: changes.length > 0 ? "" : `최근 ${CHANGE_WINDOW_DAYS}일 동안 바뀐 판정이 없습니다.`,
    changes,
  };
}

/* ── 묶음 ───────────────────────────────────────────────────── */

export interface Conclusion {
  headlines: { layer: Layer; status: ObservatoryStatus | null; text: string }[];
  /** 최근에 켜진 신호 */
  recent: ConclusionItem[];
  /** 오래 켜져 있는 신호 */
  long: ConclusionItem[];
  pending: ObservatoryIndicatorKey[];
  unknown: ObservatoryIndicatorKey[];
  change: ChangeView;
  /** 마지막 점검 시각 (ISO). 기록이 없으면 null */
  checkedAt: string | null;
}

export function buildConclusion(
  keys: ObservatoryIndicatorKey[],
  snapshots: Partial<Record<ObservatoryIndicatorKey, LayerSnapshot>>,
  log: StatusLog | null,
  now: number
): Conclusion {
  const items: ConclusionItem[] = [];
  for (const k of keys)
    for (const c of snapshots[k]?.components ?? []) {
      if (c.missing || (c.status !== "caution" && c.status !== "warning")) continue;
      const id = `${k}/${c.id}`;
      const p = PLAIN[id];
      items.push({
        id,
        indicator: k,
        layer: componentLayer(k, c.id) ?? layersOf(k)[0],
        level: c.status,
        name: p.name,
        why: p.why[c.status === "warning" ? 1 : 0],
        cadence: p.cadence,
        since: snapshots[k]?.since?.[c.id] ?? null,
      });
    }
  // 압박 먼저, 그 안에서 경보 먼저
  items.sort(
    (a, b) =>
      Number(a.layer === "weakness") - Number(b.layer === "weakness") ||
      Number(b.level === "warning") - Number(a.level === "warning")
  );
  const states = (["pressure", "weakness"] as Layer[]).map((layer) => ({
    layer,
    s: layerState(layer, keys, snapshots, (k) => k),
  }));
  const uniq = (f: (s: LayerState) => ObservatoryIndicatorKey[]) =>
    keys.filter((k) => states.some(({ s }) => f(s).includes(k)));
  return {
    headlines: states.map(({ layer, s }) => ({ layer, status: s.status, text: headline(layer, s) })),
    recent: items.filter((i) => !isLong(i.since, now)),
    long: items.filter((i) => isLong(i.since, now)),
    pending: uniq((s) => s.pending),
    unknown: uniq((s) => s.unknown),
    change: recentChanges(log, now),
    checkedAt: log?.checkedAt ?? null,
  };
}

/** "2022년 1분기 자료부터" — 주의 이상이 시작된 시점. 모르면 null */
export function startText(s: SinceInfo | null): string | null {
  return s ? `${s.firedOpen ? "적어도 " : ""}${whenText(s.firedFrom)} 자료부터` : null;
}
