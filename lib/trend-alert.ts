import { redis } from "@/lib/redis";
import { getTrendBuyList, TREND_BUY_LIST_KEY } from "@/lib/trend-buy";
import { formatPrice, type TrendBuyList, type TrendBuyRow } from "@/lib/trend-buy-format";

/**
 * 추세선 알림 — 주가가 저점선에 닿은 종목을 텔레그램으로 알린다. (2026-12-29 태양님 방식: "가까워지면"이 아니라 "닿으면")
 *
 * 언제: 매일 계산(GitHub Actions)이 목록을 바꾼 바로 뒤 /api/cron/trend-buy-ingest 가 부른다. 장이 끝난 뒤의 저가로 본다.
 * 닿음 = 그날 정규장 저가 <= 그 주가 시작하기 전에 이미 그어져 있던 저점선. 날마다의 값은 build.py(core.touch_days)가 계산해 보낸다.
 *   - 앞 거래일 종가가 선보다 위였을 때만 센다. 선이 새로 그어져 주가 위로 올라간 것은 닿은 것이 아니다.
 *   - 한 번 닿은 뒤에는 종가가 선 위 10%(REARM)를 넘겨 올라갔다가 다시 닿아야 또 알린다.
 *   - 처음 보는 종목은 알리지 않고 기억만 한다. 이미 선 아래인 종목은 10% 위로 회복한 뒤부터 센다.
 *   - 내려가는 선은 알리지 않고 수만 적는다.
 * 한국의 당일 값은 잠정이고 다음 영업일에 거래소 확정값이 온다. 그래서 "확정된 날까지의 상태"만 기억하고 그 뒤는 매번 다시 판단한다.
 *   확정값에서 새로 닿은 것으로 바뀌면 그때 알리고, 닿지 않은 것으로 바뀌면 정정을 보낸다. 며칠 빠지고 돌아도 그사이 닿은 날을 찾는다.
 * 규칙을 바꾸면 scripts/trend-buy/backtest.py 의 touches 도 같이 바꾸고 `npx tsx scripts/verify-trend-alert.ts` 를 돌린다.
 */
const STATE_KEY = "trend-buy:touch:state";
const STATUS_KEY = "trend-buy:alert:status";
const LOCK_KEY = "trend-buy:alert:lock";
const REARM = 0.1;
const MAX_LINES = 15;
const KEEP_DAYS = 20;
/** 기억한 날과 받은 첫날 사이가 이보다 벌어지면 이어지지 않는 것으로 본다. 보통은 기억한 날부터 받으므로 0일이다 */
const GAP_DAYS = 5;
const PAGE = "https://tocktock.vercel.app/trend-buy";

/** [날짜, 시가|null, 저가, 종가, 앞 거래일 종가, 그날 유효했던 저점선, 올라가는 선 1·내려가는 선 0, 확정 1·잠정 0] 날짜 순 */
export type TouchDay = [string, number | null, number, number, number, number, 0 | 1, 0 | 1];
export type TouchDays = Record<string, TouchDay[]>;
export interface AlertState {
  /** 종목마다 확정된 마지막 날까지의 상태. A = 닿기를 기다림, N = 이미 닿았거나 선 아래. 예: "A2026-12-28" */
  s: Record<string, string>;
  /** 이미 알린(또는 알리지 않기로 한) 것. 키 = "종목|날짜", 값 1 = 글로 알림, 0 = 말없이 넘김 */
  sent: Record<string, 0 | 1>;
}
export interface AlertHit {
  row: TrendBuyRow;
  day: TouchDay;
}
export interface Picked {
  hits: AlertHit[];
  /** 알렸는데 확정값에서는 닿지 않은 것 */
  undone: AlertHit[];
  falling: { kr: number; us: number };
  next: AlertState;
}
export interface AlertStatus {
  connected: boolean;
  lastSentAt: string | null;
  lastRunAt: string | null;
  lastCount: number | null;
  lastError: string | null;
}
type SavedStatus = Omit<AlertStatus, "connected"> & { listUpdatedAt: string | null };

/** 하루를 지난 뒤의 [기다리는 중인가, 그날 닿았는가] */
export function step(armed: boolean, [, , low, close, before, line]: TouchDay): [boolean, boolean] {
  const hit = armed && before > line && low <= line;
  const under = armed && before <= line; // 선이 새로 그어져 이미 아래가 됨
  return [close > line * (1 + REARM) || (armed && !hit && !under), hit];
}

/** 최근 날들과 앞선 기억으로 알릴 종목을 고른다 (순수 함수) */
export function pickHits(rows: TrendBuyRow[], days: TouchDays, state: AlertState | null): Picked {
  const hits: AlertHit[] = [];
  const undone: AlertHit[] = [];
  const falling = { kr: 0, us: 0 };
  const next: AlertState = { s: { ...state?.s }, sent: { ...state?.sent } };
  for (const row of rows) {
    const symbol = row[0];
    const list = days[symbol];
    if (row[6] || !list?.length) continue; // 계산을 보류한 종목은 기억만 이어 간다
    // 오래 보류됐다 돌아온 종목은 그사이를 모른다. 옛 기억으로 알리면 이미 닿았던 것을 새로 닿은 것으로 볼 수 있어 처음 보는 종목처럼 다시 시작한다
    const kept = next.s[symbol];
    const old = kept && Date.parse(list[0][0]) - Date.parse(kept.slice(1)) > GAP_DAYS * 86400000 ? undefined : kept;
    let armed = old?.[0] === "A";
    let from = old?.slice(1) ?? "";
    if (!old) {
      // 처음 보는 종목: 확정된 마지막 날의 자리에서 시작한다
      const base = [...list].reverse().find((d) => d[7] === 1) ?? list[0];
      armed = base[3] > base[5];
      from = base[0];
      next.s[symbol] = `${armed ? "A" : "N"}${from}`;
    }
    for (const day of list) {
      if (day[0] <= from) continue;
      const [after, hit] = step(armed, day);
      armed = after;
      const id = `${symbol}|${day[0]}`;
      if (hit && !(id in next.sent)) {
        next.sent[id] = old && day[6] === 1 ? 1 : 0;
        if (old && day[6] === 1) hits.push({ row, day });
        else if (old) falling[row[2] === "US" ? "us" : "kr"] += 1;
      } else if (!hit && day[7] === 1 && next.sent[id] === 1) {
        undone.push({ row, day });
        delete next.sent[id];
      }
      if (day[7] === 1) next.s[symbol] = `${armed ? "A" : "N"}${day[0]}`;
    }
  }
  const newest = Object.values(days).reduce((a, d) => (d.length && d[d.length - 1][0] > a ? d[d.length - 1][0] : a), "");
  if (newest) {
    const oldest = new Date(Date.parse(newest) - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
    for (const id of Object.keys(next.sent)) if (id.split("|")[1] < oldest) delete next.sent[id];
  }
  return { hits, undone, falling, next };
}

const day = (d: string | null) => (d ? `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일` : "–");

/** 보낼 글. 나라별로 하나씩, 알릴 것이 없는 나라는 보내지 않는다 */
export function messages(meta: TrendBuyList["meta"], { hits, undone, falling }: Omit<Picked, "next">): { us: boolean; text: string }[] {
  const out: { us: boolean; text: string }[] = [];
  for (const [country, us] of [["한국", false], ["미국", true]] as const) {
    const of = (a: AlertHit[]) => a.filter((h) => (h.row[2] === "US") === us);
    // 거래가 많은 종목부터. 모르는 종목은 뒤로
    const mine = of(hits).sort((a, b) => (b.row[12] ?? 0) - (a.row[12] ?? 0));
    const back = of(undone);
    if (mine.length === 0 && back.length === 0) continue;
    const today = us ? meta.usDate : meta.krDate;
    const text = [`[톡톡 저점선 알림] ${country} ${day(today)}`];
    if (mine.length > 0) {
      text.push("", `저점선에 닿은 종목 ${mine.length}개`);
      for (const { row: r, day: d } of mine.slice(0, MAX_LINES)) {
        const p = (v: number) => formatPrice(v, r[2]);
        const gap = (d[3] / d[5] - 1) * 100;
        const notes = [
          `종가 ${p(d[3])} (${Math.abs(gap) < 0.05 ? "선과 같음" : `선보다 ${Math.abs(gap).toFixed(1)}% ${gap > 0 ? "위" : "아래"}`})`,
          ...(d[1] !== null && d[1] < d[5] ? ["시가부터 선 아래"] : []),
          ...(r[15] ? [`과거 반등 ${r[15]}번`] : []),
        ];
        text.push("", `■ ${r[1]}${d[0] === today ? "" : ` (${day(d[0])})`}`, `저가 ${p(d[2])}, 저점선 ${p(d[5])}${d[7] === 1 ? "" : " (잠정)"}`, notes.join(", "), `${PAGE}/${encodeURIComponent(r[0])}`);
      }
      if (mine.length > MAX_LINES) text.push("", `그 밖에 ${mine.length - MAX_LINES}개: ${PAGE}?m=${us ? "US" : "KR"}&f=low`);
    }
    if (back.length > 0) text.push("", "정정: 거래소 확정값에서는 저점선에 닿지 않았습니다.", ...back.slice(0, MAX_LINES).map(({ row: r, day: d }) => `· ${r[1]} ${day(d[0])} (저가 ${formatPrice(d[2], r[2])}, 저점선 ${formatPrice(d[5], r[2])})`));
    const down = us ? falling.us : falling.kr;
    if (down > 0) text.push("", `내려가는 저점선에 닿은 ${down}개는 뺐습니다.`);
    if (mine.length > 0) text.push("", "선에 닿아도 더 내려갈 수 있습니다.");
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
  let unsure = false; // 응답을 못 받았을 뿐 이미 도착했을 수 있다
  // 두 통을 다 보내도 창구 제한 60초 안에 끝나게 한다 (한 통 최대 18초)
  for (let k = 0; k < 2; k++) {
    if (k > 0) await new Promise((r) => setTimeout(r, 2000));
    let res: Response;
    try {
      res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN!.trim()}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID!.trim(), text: unsure ? `(다시 보냄)\n${text}` : text, disable_web_page_preview: true }),
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
    } catch (e) {
      unsure = true;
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

/** 종목마다 알림이 확정값으로 판단을 마친 마지막 날. 매일 계산은 그날부터만 선을 되짚으면 된다. 기억이 없으면 비어 있다 */
export async function judgedUntil(us: boolean): Promise<Record<string, string>> {
  const s = (await redis.get<AlertState>(STATE_KEY))?.s ?? {};
  return Object.fromEntries(Object.entries(s).filter(([symbol]) => !/\.(KS|KQ)$/.test(symbol) === us).map(([symbol, v]) => [symbol, v.slice(1)]));
}

/** 이 목록에 대한 알림 처리가 끝났는지 (예비 실행이 다시 할 일이 있는지 볼 때) */
export async function alertDoneFor(updatedAt: string): Promise<boolean> {
  const s = await redis.get<SavedStatus>(STATUS_KEY);
  return s?.listUpdatedAt === updatedAt && (s.lastError === null || !isConnected());
}

export async function runAlerts(days: TouchDays): Promise<{ connected: boolean; hits: number; falling: { kr: number; us: number }; sent: number }> {
  // 같은 때 두 번 불려도 한 번만 보낸다
  const mine = `${Date.now()}-${Math.random()}`;
  if (!(await redis.set(LOCK_KEY, mine, { nx: true, ex: 70 }))) throw new Error("다른 실행이 보내는 중");
  try {
    const list = await getTrendBuyList();
    if (!list) throw new Error(`${TREND_BUY_LIST_KEY} 가 비어 있음`);
    const before = await redis.get<SavedStatus>(STATUS_KEY);
    const state = await redis.get<AlertState>(STATE_KEY);
    const picked = pickHits(list.rows, days, state);
    const { hits, falling, next } = picked;
    const now = new Date().toISOString();
    const base = { lastRunAt: now, listUpdatedAt: list.meta.updatedAt };
    const old = { lastSentAt: before?.lastSentAt ?? null, lastCount: before?.lastCount ?? null };
    if (!isConnected()) {
      // 기억을 만들지 않는다. 연결된 뒤 첫 실행이 그때 자리를 기준으로 시작하므로 지난 것이 한꺼번에 가지 않는다
      await redis.set(STATUS_KEY, { ...base, ...old, lastError: null } satisfies SavedStatus);
      return { connected: false, hits: hits.length, falling, sent: 0 };
    }
    if (Object.keys(days).length === 0) throw new Error("판단할 날이 하나도 오지 않음");
    const us = new Set(list.rows.filter((r) => r[2] === "US").map((r) => r[0]));
    const merge = (to: AlertState, isUs: boolean): AlertState => {
      const pick = <T>(a: Record<string, T>, b: Record<string, T>) => Object.fromEntries([...Object.entries(a).filter(([k]) => us.has(k.split("|")[0]) !== isUs), ...Object.entries(b).filter(([k]) => us.has(k.split("|")[0]) === isUs)]);
      return { s: pick(to.s, next.s), sent: pick(to.sent, next.sent) };
    };
    let sent = 0;
    let part: AlertState = state ?? { s: {}, sent: {} };
    try {
      for (const t of messages(list.meta, picked)) {
        await sendTelegram(t.text);
        sent += 1;
        // 나라마다 보낸 직후 기억한다. 다음 글에서 막히거나 멈춰도 같은 글이 두 번 가지 않는다
        part = merge(part, t.us);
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
