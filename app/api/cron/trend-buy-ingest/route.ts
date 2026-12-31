import { NextResponse } from "next/server";
import { rejectReason } from "@/lib/github-oidc";
import { IS_PRODUCTION_REDIS, redis } from "@/lib/redis";
import { listPriceDays, readBarsBase, readLinks, readPriceDay } from "@/lib/price-history";
import { alertDoneFor, judgedUntil, runAlerts, type TouchDays } from "@/lib/trend-alert";
import {
  parseTrendBuySymbol,
  TREND_BUY_CURRENT_KEY,
  TREND_BUY_DETAIL_KEY,
  TREND_BUY_LIST_KEY,
  TREND_BUY_VERSION,
  type TrendBuyCurrent,
  type TrendBuyDetail,
  type TrendBuyList,
} from "@/lib/trend-buy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 추세선 매수가 계산 결과 받기 — GitHub Actions 의 trend-buy.yml 만 보낼 수 있다(lib/github-oidc.ts).
 * Vercel cron 이 아니라 GitHub 가 POST 로 보낸다.
 *
 * 순서: 상세 묶음 여러 번({ run, detail }) → 마지막에 목록({ run, keep, list }).
 * 상세는 실행 번호가 붙은 새 해시에 담고, 목록이 오면 목록과 "지금 쓰는 해시"를 한 번에 바꾼다.
 * 중간에 끊기면 화면은 목록도 상세도 앞선 날 값 그대로다.
 * 목록이 바뀐 뒤 { run, alert: true, days } 가 오면 저점선에 닿은 종목을 텔레그램으로 알린다(lib/trend-alert.ts).
 * { run, op: "base" | "days" | "day" | "since", market } 은 계산에 쓸 보관함 자료를 읽어 준다(price-history 의 추세선 묶음, 장이 열린 날, 하루치).
 * { run, check: true } 는 오늘 한국 종가까지 반영한 갱신과 알림이 끝났는지만 답한다. 예비 실행이 쓴다.
 */
const REPO = "beesclub8384-ops/tocktock";
const CALLER = {
  audience: "tocktock-trend-buy",
  repository: REPO,
  repositoryId: "1159956316",
  workflowRef: `${REPO}/.github/workflows/trend-buy.yml@refs/heads/master`,
  ref: "refs/heads/master",
};
const MIN_ROWS = 2000;
const DRAFT_TTL = 2 * 24 * 60 * 60;
const OLD_TTL = 2 * 24 * 60 * 60;

const isDay = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
/** 끝에 덧붙인 단기선 세 칸 [기울기, 1년 등락, 위치]. 칸이 없는 옛 형식도 받는다 */
function recentOk(r: TrendBuyList["rows"][number]): boolean {
  if (r.length === 16) return true;
  if (r.length !== 19) return false;
  const [slope, year, pos] = r.slice(16);
  if (r[6]) return slope === null && year === null && pos === null;
  const yearOk = year === null || (typeof year === "number" && Number.isFinite(year) && year > -1);
  return yearOk && (slope === null ? pos === null : typeof slope === "number" && Number.isFinite(slope) && slope !== 0 && (pos === 1 || pos === 0 || pos === -1));
}
function rowOk(r: TrendBuyList["rows"][number]): boolean {
  if (!Array.isArray(r) || r.length < 10 || parseTrendBuySymbol(String(r[0])) !== r[0] || typeof r[1] !== "string" || !isDay(r[4]) || !recentOk(r)) return false;
  if (r[6]) return r[7] === null && r[8] === null && (num(r[3]) || (r[3] === null && r[6] === "mismatch"));
  // 상단선 > 하단선 > 저점선(없을 수 있음)
  return num(r[3]) && num(r[7]) && num(r[11]) && r[11]! > r[7]! && (r[8] === null || (num(r[8]) && r[8]! < r[7]!)) && typeof r[9] === "string" && Number.isFinite(r[13]) && num(r[14]);
}

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(request: Request) {
  if (!IS_PRODUCTION_REDIS) return bad("운영에서만 받습니다", 403);
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return bad("인증이 필요합니다", 401);
  const reason = await rejectReason(token, CALLER).catch((e: unknown) => `확인 실패: ${e instanceof Error ? e.name : "?"}`);
  if (reason) {
    console.error("trend-buy ingest 거절:", reason);
    return bad("인증에 실패했습니다", 401);
  }

  let body: { run?: string; keep?: string[]; detail?: Record<string, TrendBuyDetail>; list?: TrendBuyList; alert?: boolean; days?: TouchDays; check?: boolean; op?: string; market?: string; name?: string; date?: string; kind?: string; names?: string[] };
  try {
    body = await request.json();
  } catch {
    return bad("JSON 본문이 필요합니다");
  }
  if (typeof body.run !== "string" || !/^\d{1,20}-\d{1,4}$/.test(body.run)) return bad("실행 번호가 필요합니다");
  if (body.op) {
    const m = body.market;
    if (m !== "KR" && m !== "US") return bad("나라가 필요합니다");
    try {
      if (body.op === "base" && new RegExp(`^(index_${m}|base_${m}_\\d{1,20}_\\d{1,3})$`).test(body.name ?? "")) return NextResponse.json({ file: await readBarsBase(body.name!) });
      // 큰 파일은 주소만 준다. 이 창구를 지나면 Vercel 전송량으로 잡힌다
      if (body.op === "links" && (body.kind === "base" || body.kind === "day") && Array.isArray(body.names) && body.names.length > 0 && body.names.length <= 100) {
        const ok = body.kind === "day" ? isDay : (n: unknown) => typeof n === "string" && new RegExp(`^(index_${m}|base_${m}_\\d{1,20}_\\d{1,3})$`).test(n);
        if (!body.names.every(ok)) return bad("파일 이름이 이상합니다");
        return NextResponse.json({ links: await readLinks(m, body.kind, body.names) });
      }
      if (body.op === "since") return NextResponse.json({ dates: await judgedUntil(m === "US") });
      if (body.op === "days") return NextResponse.json({ days: (await listPriceDays(m, new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10))).filter((d) => d.status === "ok").map((d) => d.date) });
      if (body.op === "day" && isDay(body.date)) {
        const csv = await readPriceDay(m, body.date!);
        return csv ? NextResponse.json({ csv }) : bad("그날 자료가 없습니다", 404);
      }
    } catch (e) {
      console.error("trend-buy 보관함:", e instanceof Error ? e.message : e);
      return bad("보관함을 읽지 못했습니다", 502);
    }
    return bad("요청 형식이 다릅니다");
  }
  const key = `${TREND_BUY_DETAIL_KEY}:${body.run}`;
  const now = await redis.get<TrendBuyCurrent>(TREND_BUY_CURRENT_KEY);

  if (body.check) {
    // 오늘 오후 5시 30분(한국 종가를 쓰기 시작하는 때) 뒤에 계산한 것만 "오늘 것"이다. 낮이나 새벽에 돈 것은 치지 않는다
    const day = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
    const today = now?.v === TREND_BUY_VERSION && Date.parse(now.updatedAt) >= Date.parse(`${day}T17:30:00+09:00`);
    return NextResponse.json({ ok: true, fresh: today && (await alertDoneFor(now!.updatedAt)) });
  }

  if (body.alert) {
    if (now?.detailKey !== key) return bad("이 실행의 목록이 화면에 나가 있지 않아 알리지 않았습니다", 409);
    try {
      const r = await runAlerts(body.days && typeof body.days === "object" ? body.days : {});
      console.log("trend-buy 알림", JSON.stringify(r));
      return NextResponse.json({ ok: true, ...r });
    } catch (e) {
      console.error("trend-buy 알림 실패:", e instanceof Error ? e.message : e);
      return bad(`알림을 보내지 못했습니다: ${e instanceof Error ? e.message : "?"}`, 502);
    }
  }

  if (body.detail) {
    if (now?.detailKey === key) return bad("이미 화면에 나가고 있는 묶음입니다", 409);
    const items = Object.entries(body.detail);
    if (items.length === 0 || items.length > 500) return bad("상세 개수가 맞지 않습니다");
    for (const [k, v] of items) {
      const priceOk = v?.price === null ? v.hold === "mismatch" : Number.isFinite(v?.price) && v.price! > 0;
      if (parseTrendBuySymbol(k) !== k || v?.symbol !== k || !isDay(v.date) || !priceOk) return bad(`상세 값이 이상합니다: ${k}`);
    }
    await redis.hset(key, body.detail);
    await redis.expire(key, DRAFT_TTL); // 목록까지 오지 못한 묶음은 저절로 사라진다
    return NextResponse.json({ ok: true, saved: items.length });
  }

  if (body.list) {
    const { meta, rows } = body.list;
    if (now?.detailKey === key) return NextResponse.json({ ok: true, rows: rows?.length ?? 0, already: true });
    if (meta?.v !== TREND_BUY_VERSION || !Number.isFinite(Date.parse(meta.updatedAt)) || !Array.isArray(rows) || rows.length < MIN_ROWS) return bad("목록이 너무 짧거나 형식이 다릅니다");
    const wrong = rows.find((r) => !rowOk(r));
    if (wrong) return bad(`목록 값이 이상합니다: ${JSON.stringify(wrong).slice(0, 120)}`);
    const have = new Set(await redis.hkeys(key));
    const missing = rows.filter((r) => !have.has(r[0]));
    if (missing.length > 0) return bad(`상세가 없는 종목이 ${missing.length}개라 목록을 바꾸지 않았습니다`, 409);

    // 상장돼 있는데 이번에 가격을 못 받은 종목은 앞선 값을 (그 날짜 그대로) 옮겨 담는다
    const last = await redis.get<TrendBuyList>(TREND_BUY_LIST_KEY);
    const old = last?.meta.v === TREND_BUY_VERSION ? last : null; // 옛 형식의 값은 옮겨 담지 않는다
    // 새벽에 늦게 돈 실행은 야후가 전날 종가를 아직 안 줘서 더 옛날 값일 수 있다. 화면을 뒤로 돌리지 않는다
    const back = (a: string | null | undefined, b: string | null | undefined) => Boolean(b) && (!a || a < b!);
    if (old && (back(meta.krDate, old.meta.krDate) || back(meta.usDate, old.meta.usDate))) {
      return NextResponse.json({ ok: true, rows: 0, skipped: `한국 ${meta.krDate}, 미국 ${meta.usDate} 종가는 지금 화면(${old.meta.krDate}, ${old.meta.usDate})보다 옛날 값입니다` });
    }
    const keep = new Set((Array.isArray(body.keep) ? body.keep : []).filter((s) => typeof s === "string" && !have.has(s)));
    // 2주 넘게 못 받으면 상장폐지·인수로 보고 더는 남기지 않는다
    const oldest = new Date(Date.parse(meta.updatedAt) - 14 * 86400000).toISOString().slice(0, 10);
    const kept = (old?.rows ?? []).filter((r) => keep.has(r[0]) && r[4] >= oldest);
    const oldKey = now?.detailKey ?? TREND_BUY_DETAIL_KEY;
    const carried: typeof rows = [];
    for (let i = 0; i < kept.length; i += 50) {
      const part = kept.slice(i, i + 50);
      const got = await redis.hmget<Record<string, TrendBuyDetail | null>>(oldKey, ...part.map((r) => r[0]));
      const ok = Object.fromEntries(part.filter((r) => got?.[r[0]]).map((r) => [r[0], got![r[0]]!]));
      if (Object.keys(ok).length > 0) await redis.hset(key, ok);
      carried.push(...part.filter((r) => ok[r[0]]));
    }
    const all = [...rows, ...carried];
    if (old && all.length < old.rows.length * 0.95) return bad(`종목이 ${old.rows.length}개에서 ${all.length}개로 줄어 저장하지 않았습니다`, 409);

    // 목록과 상세 묶음을 한 번에 바꾼다
    const next: TrendBuyCurrent = { v: TREND_BUY_VERSION, detailKey: key, updatedAt: meta.updatedAt, krDate: meta.krDate, usDate: meta.usDate };
    const tx = redis.multi();
    tx.persist(key);
    tx.set(TREND_BUY_LIST_KEY, { meta: { ...meta, carried: carried.length }, rows: all });
    tx.set(TREND_BUY_CURRENT_KEY, next);
    if (oldKey !== key) tx.expire(oldKey, OLD_TTL); // 옛 묶음은 이틀 뒤 저절로 사라진다
    await tx.exec();
    return NextResponse.json({ ok: true, rows: all.length, carried: carried.length });
  }
  return bad("detail 이나 list 가 필요합니다");
}
