import { redis } from "@/lib/redis";
import { getTrendBuyList, TREND_BUY_LIST_KEY } from "@/lib/trend-buy";
import { formatPrice, NEAR_ABOVE, NEAR_BELOW, type TrendBuyList, type TrendBuyRow } from "@/lib/trend-buy-format";

/**
 * 추세선 알림 — 종가가 하단선·저점선에 새로 가까워진 종목을 텔레그램으로 알린다.
 *
 * 언제: 매일 계산(GitHub Actions)이 목록을 바꾼 바로 뒤 /api/cron/trend-buy-ingest 가 부른다. 종가 기준이라 장중에는 보내지 않는다.
 * 조건(종목마다, 선마다 따로 기억한다):
 *   - 선 위 5%(NEAR_ABOVE)보다 높이 있던 종가가 5% 안으로 내려오면 한 번 알린다. 하루에 선을 뚫고 내려가도 알린다.
 *   - 알린 뒤에는 선 위 10%(REARM)를 넘겨 올라갔다가 다시 와야 또 알린다. 선 근처에서 오르내릴 때 날마다 울리지 않게.
 *   - 주가는 그대로인데 선이 새로 그어져 가까워진 것은, -3%~+5% 안에 있을 때만 "선이 바뀜"이라고 적어 알린다.
 *   - 처음 보는 종목은 -3%~+5% 안에 있을 때만 알린다. 이미 한참 아래인 종목은 "가까워진" 것이 아니다.
 *   - 두 선에 함께 걸리면 더 아래인 저점선으로 한 번만 알린다.
 *   - 내려가는 선(기울기 0 이하)은 알리지 않고 수만 적는다.
 * 보낸 뒤에 기억을 저장한다. 연결이 안 됐거나 보내지 못했으면 기억을 바꾸지 않아 다음 실행이 다시 알린다.
 * 규칙을 바꾸면 scripts/trend-buy/backtest.py 의 signals 도 같이 바꾸고 `npx tsx scripts/verify-trend-alert.ts` 를 돌린다.
 */
const STATE_KEY = "trend-buy:alert:state";
const STATUS_KEY = "trend-buy:alert:status";
const LOCK_KEY = "trend-buy:alert:lock";
const REARM = 0.1;
const MAX_LINES = 15;
const PAGE = "https://tocktock.vercel.app/trend-buy";

/** [하단선 한 글자][저점선 한 글자][그때 종가]. A = 멀리 위(기다림), N = 이미 알렸거나 아래, - = 선 없음. 예: "NA75200" */
export type AlertState = Record<string, string>;
export interface AlertHit {
  row: TrendBuyRow;
  line: "lower" | "low";
  /** 종가가 선보다 몇 배 위(+)·아래(-)인지 */
  gap: number;
  /** 주가가 내려온 것이 아니라 선이 새로 그어져 가까워졌는지 */
  moved: boolean;
}
export interface AlertStatus {
  connected: boolean;
  lastSentAt: string | null;
  lastRunAt: string | null;
  lastCount: number | null;
  lastError: string | null;
}
type SavedStatus = Omit<AlertStatus, "connected"> & { listUpdatedAt: string | null };

/** 선 하나의 [다음 상태, 알릴지, 선이 바뀌어서인지]. before = 지난번 종가가 오늘 선보다 얼마나 위였는지 */
export function step(prev: string | undefined, gap: number, before: number | null): [string, boolean, boolean] {
  if (prev === "N") return [gap > REARM ? "A" : "N", false, false];
  if (gap > NEAR_ABOVE) return ["A", false, false];
  const came = prev === "A" && (before === null || before > NEAR_ABOVE);
  return ["N", came || gap >= -NEAR_BELOW, prev === "A" && !came];
}

/** 오늘 목록과 어제까지의 기억으로 알릴 종목을 고른다 (순수 함수) */
export function pickHits(list: TrendBuyList, state: AlertState): { hits: AlertHit[]; falling: { kr: number; us: number }; next: AlertState } {
  const hits: AlertHit[] = [];
  const next: AlertState = {};
  const falling = { kr: 0, us: 0 };
  for (const row of list.rows) {
    const [symbol, , market, price, date, , hold, lower, low] = row;
    const slope = row[13];
    // 앞선 값을 남긴 종목과 계산을 보류한 종목은 판단하지 않고 기억만 이어 간다
    if (hold || price === null || lower === null || date !== (market === "US" ? list.meta.usDate : list.meta.krDate)) {
      if (state[symbol]) next[symbol] = state[symbol];
      continue;
    }
    const prev = state[symbol] ?? "";
    const known = (c: string | undefined) => (c === "A" || c === "N" ? c : undefined);
    const g1 = price / lower - 1;
    const g2 = low === null ? null : price / low - 1;
    const last = Number(prev.slice(2)) || null; // 지난번 종가
    const [s1, hit1, moved1] = step(known(prev[0]), g1, last && last / lower - 1);
    const [s2, hit2, moved2] = low === null || g2 === null ? ["-", false, false] : step(known(prev[1]), g2, last && last / low - 1);
    next[symbol] = `${s1}${s2}${price}`;
    if (!hit1 && !hit2) continue;
    if (!((slope ?? 0) > 0)) falling[market === "US" ? "us" : "kr"] += 1;
    else hits.push(hit2 ? { row, line: "low", gap: g2!, moved: moved2 } : { row, line: "lower", gap: g1, moved: moved1 });
  }
  return { hits, falling, next };
}

const day = (d: string | null) => (d ? `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일` : "–");

/** 보낼 글. 나라별로 하나씩, 알릴 것이 없는 나라는 보내지 않는다 */
export function messages(list: TrendBuyList, hits: AlertHit[], falling: { kr: number; us: number }): { us: boolean; text: string }[] {
  const out: { us: boolean; text: string }[] = [];
  for (const [country, us] of [["한국", false], ["미국", true]] as const) {
    const mine = hits.filter((h) => (h.row[2] === "US") === us);
    if (mine.length === 0) continue;
    const text = [`[톡톡 추세선 알림] ${country} ${day(us ? list.meta.usDate : list.meta.krDate)} 종가`];
    for (const [line, name, note, filter] of [
      ["low", "저점선", "반등", "low"],
      ["lower", "하단선", "반등+하락", "lower"],
    ] as const) {
      // 거래가 많은 종목부터. 모르는 종목은 뒤로
      const part = mine.filter((h) => h.line === line).sort((a, b) => (b.row[12] ?? 0) - (a.row[12] ?? 0));
      if (part.length === 0) continue;
      text.push("", `■ ${name}에 가까워진 종목 ${part.length}개`);
      for (const h of part.slice(0, MAX_LINES)) {
        const r = h.row;
        const p = Math.abs(h.gap * 100).toFixed(1);
        const where = p === "0.0" ? "선과 같음" : h.gap > 0 ? `선까지 ${p}%` : `선보다 ${p}% 아래`;
        text.push(`· ${r[1]} ${formatPrice(r[3], r[2])} (${name} ${formatPrice(line === "low" ? r[8] : r[7], r[2])}, ${where}, ${note} ${line === "low" ? r[15] : r[14]}번${h.moved ? ", 선이 바뀜" : ""})`);
      }
      if (part.length > MAX_LINES) text.push(`· 그 밖에 ${part.length - MAX_LINES}개`);
      text.push(`${PAGE}?m=${us ? "US" : "KR"}&f=${filter}`);
    }
    const down = us ? falling.us : falling.kr;
    if (down > 0) text.push("", `내려가는 선에 가까워진 ${down}개는 뺐습니다.`);
    text.push("", "종가 기준입니다. 선에 닿아도 더 내려갈 수 있습니다.");
    out.push({ us, text: text.join("\n") });
  }
  return out;
}

export function isConnected(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim());
}

/** 실패하면 이유를 던진다. 토큰이 든 주소는 오류 글에 넣지 않는다 */
export async function sendTelegram(text: string): Promise<void> {
  let why = "";
  // 두 통을 다 보내도 창구 제한 60초 안에 끝나게 한다 (한 통 최대 18초)
  for (let k = 0; k < 2; k++) {
    if (k > 0) await new Promise((r) => setTimeout(r, 2000));
    let res: Response;
    try {
      res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN!.trim()}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID!.trim(), text, disable_web_page_preview: true }),
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
    } catch (e) {
      why = `텔레그램에 닿지 못함 (${e instanceof Error ? e.name : "?"})`;
      continue;
    }
    const body = (await res.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
    if (res.ok && body?.ok) return;
    const said = body?.description ?? "";
    const hint =
      res.status === 401 || res.status === 404
        ? "봇 토큰이 맞지 않습니다"
        : res.status === 403
          ? "봇이 차단돼 있습니다"
          : /chat not found/i.test(said)
            ? "대화방 번호가 틀렸거나, 봇에게 먼저 말을 걸지 않았습니다"
            : "텔레그램이 받지 않았습니다";
    why = `${hint} (${res.status}${said && ` ${said}`})`;
    if (res.status >= 400 && res.status < 500 && res.status !== 429) break; // 토큰·대화방 번호가 틀리면 다시 해도 같다
  }
  throw new Error(why);
}

export async function getAlertStatus(): Promise<AlertStatus> {
  const s = await redis.get<SavedStatus>(STATUS_KEY);
  return { connected: isConnected(), lastSentAt: s?.lastSentAt ?? null, lastRunAt: s?.lastRunAt ?? null, lastCount: s?.lastCount ?? null, lastError: s?.lastError ?? null };
}

/** 이 목록에 대한 알림 처리가 끝났는지 (예비 실행이 다시 할 일이 있는지 볼 때) */
export async function alertDoneFor(updatedAt: string): Promise<boolean> {
  const s = await redis.get<SavedStatus>(STATUS_KEY);
  return s?.listUpdatedAt === updatedAt && (s.lastError === null || !isConnected());
}

export async function runAlerts(): Promise<{ connected: boolean; hits: number; falling: { kr: number; us: number }; sent: number }> {
  // 같은 때 두 번 불려도 한 번만 보낸다
  const mine = `${Date.now()}-${Math.random()}`;
  if (!(await redis.set(LOCK_KEY, mine, { nx: true, ex: 70 }))) throw new Error("다른 실행이 보내는 중");
  try {
    const list = await getTrendBuyList();
    if (!list) throw new Error(`${TREND_BUY_LIST_KEY} 가 비어 있음`);
    const before = await redis.get<SavedStatus>(STATUS_KEY);
    const state = (await redis.get<AlertState>(STATE_KEY)) ?? {};
    const { hits, falling, next } = pickHits(list, state);
    const texts = messages(list, hits, falling);
    const now = new Date().toISOString();
    const base = { lastRunAt: now, listUpdatedAt: list.meta.updatedAt };
    const old = { lastSentAt: before?.lastSentAt ?? null, lastCount: before?.lastCount ?? null };
    if (!isConnected()) {
      await redis.set(STATUS_KEY, { ...base, ...old, lastError: null } satisfies SavedStatus);
      return { connected: false, hits: hits.length, falling, sent: 0 };
    }
    let sent = 0;
    const part = { ...state };
    try {
      for (const t of texts) {
        await sendTelegram(t.text);
        sent += 1;
        // 나라마다 보낸 직후 기억한다. 다음 글에서 막히거나 멈춰도 같은 글이 두 번 가지 않는다
        for (const r of list.rows) if ((r[2] === "US") === t.us && next[r[0]]) part[r[0]] = next[r[0]];
        await redis.set(STATE_KEY, part);
      }
    } catch (e) {
      const why = e instanceof Error ? e.message : "보내지 못함";
      await redis.set(STATUS_KEY, { ...base, lastSentAt: sent > 0 ? now : old.lastSentAt, lastCount: old.lastCount, lastError: why } satisfies SavedStatus);
      throw new Error(why);
    }
    await redis.set(STATE_KEY, next);
    await redis.set(STATUS_KEY, { ...base, lastSentAt: sent > 0 ? now : old.lastSentAt, lastCount: hits.length, lastError: null } satisfies SavedStatus);
    return { connected: true, hits: hits.length, falling, sent };
  } finally {
    if ((await redis.get(LOCK_KEY)) === mine) await redis.del(LOCK_KEY);
  }
}
