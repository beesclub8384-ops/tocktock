/**
 * 개미 동향 작업 묶음 — cron 라우트에서 부른다.
 *
 * collectAll : 행동 숫자(KIS·FreeSIS) + 댓글(유튜브·종토방) 수집
 * classifyAndSummarize : 댓글 분류 → 날짜별 판정 → 주간 검사 표본 준비
 *
 * 각 단계는 따로 try/catch 한다. 한 단계가 실패해도 나머지는 돌고,
 * 실패는 결과(detail)와 ant_sources.last_status 에 남긴다 (조용히 실패하지 않게).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchKisMarketInvestorDaily } from "@/lib/kis-client";
import {
  fetchCreditBalanceData,
  fetchDataGoKrMarketFunds,
  fetchFreeSISMarketFunds,
  fetchFreeSISRecentData,
} from "@/lib/fetch-credit-balance";
import { requireDb } from "./supabase";
import {
  MAX_COMMENTS_PER_CHANNEL,
  recentVideos,
  resolveChannel,
  videoComments,
} from "./youtube";
import { fetchBoardPosts, sampleRank } from "./naver-board";
import { fetchNaver } from "../rotation";
import { AI_PAUSED, classifyComments, judgeStockVideos, MODEL, type ClassifyInput } from "./classify";
import { cleanText } from "./text";
import { behaviorFor, confirmedThrough, kstDate, moodFor, quadrantFor, weekStart } from "./summary-core";
import {
  REVIEW_SAMPLE_SIZE,
  type Sentiment,
  type MarketDailyRow,
  type SummaryRow,
} from "./types";

type Detail = Record<string, unknown>;

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function kstNow(): { date: string; hhmm: number } {
  const t = new Date(Date.now() + 9 * 3600 * 1000);
  return {
    date: t.toISOString().slice(0, 10),
    hhmm: t.getUTCHours() * 100 + t.getUTCMinutes(),
  };
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** supabase 기본 1000행 제한을 넘겨 읽는다 */
async function selectAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await build(from, from + page - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < page) break;
  }
  return out;
}

/** 개인+외국인+기관+기타 순매수 합이 이보다 크게 어긋나면 그날 값은 쓰지 않는다 (억원) */
const SUM_CHECK_LIMIT_EOK = 100;

/* ───────────────────────── 1. 행동 숫자 ───────────────────────── */

async function collectMarket(db: SupabaseClient, detail: Detail): Promise<void> {
  const now = kstNow();
  const ymd = now.date.replace(/-/g, "");
  const [kospi, kosdaq] = await Promise.all([
    fetchKisMarketInvestorDaily("kospi", ymd),
    fetchKisMarketInvestorDaily("kosdaq", ymd),
  ]);
  // 한쪽 시장만 비어 있으면 300일치 그 시장 값이 null 로 덮이므로 저장하지 않는다
  if (!kospi.rows.length || !kosdaq.rows.length) {
    throw new Error(`KIS 시장별 투자자 데이터가 비어 있음 (코스피 ${kospi.rows.length}줄, 코스닥 ${kosdaq.rows.length}줄)`);
  }
  // CLAUDE.md 교차검증 규칙: 원본값과 가공값을 함께 남긴다
  detail.marketRaw = { kospi: kospi.raw, kosdaq: kosdaq.raw };
  detail.marketProcessedSample = {
    kospi: kospi.rows.slice(-2),
    kosdaq: kosdaq.rows.slice(-2),
  };

  const byDate = new Map<string, MarketDailyRow>();
  const blank = (date: string): MarketDailyRow => ({
    date,
    kospi_close: null,
    kospi_chg_pct: null,
    kosdaq_close: null,
    kosdaq_chg_pct: null,
    kospi_indiv_net_eok: null,
    kosdaq_indiv_net_eok: null,
    kospi_foreign_net_eok: null,
    kospi_inst_net_eok: null,
    kosdaq_foreign_net_eok: null,
    kosdaq_inst_net_eok: null,
  });
  for (const r of kospi.rows) {
    const row = byDate.get(r.date) ?? blank(r.date);
    row.kospi_close = r.indexClose;
    row.kospi_chg_pct = r.indexChgPct;
    row.kospi_indiv_net_eok = r.individualEok;
    row.kospi_foreign_net_eok = r.foreignEok;
    row.kospi_inst_net_eok = r.institutionEok;
    byDate.set(r.date, row);
  }
  for (const r of kosdaq.rows) {
    const row = byDate.get(r.date) ?? blank(r.date);
    row.kosdaq_close = r.indexClose;
    row.kosdaq_chg_pct = r.indexChgPct;
    row.kosdaq_indiv_net_eok = r.individualEok;
    row.kosdaq_foreign_net_eok = r.foreignEok;
    row.kosdaq_inst_net_eok = r.institutionEok;
    byDate.set(r.date, row);
  }
  // 15:40 KST 전에는 오늘 값을 쓰지 않는다 (장중 값을 종가처럼 쓰지 않기 위해)
  if (now.hhmm < 1540) byDate.delete(now.date);

  // 투자자 순매수 합은 0 근처여야 한다. 크게 벗어나면 단위나 컬럼이 틀린 것.
  // (지금까지 319거래일의 최대 오차는 1억원)
  const checked = [...kospi.rows, ...kosdaq.rows];
  const sums = checked.map((r) => r.sumCheckEok).filter((v): v is number => v != null);
  detail.marketSumCheckMaxAbsEok = sums.length ? Math.max(...sums.map(Math.abs)) : null;
  const bad = new Set(
    checked.filter((r) => r.sumCheckEok == null || Math.abs(r.sumCheckEok) > SUM_CHECK_LIMIT_EOK).map((r) => r.date),
  );
  // 두 시장 중 한쪽에만 있는 날도 온전하지 않다
  for (const r of byDate.values()) {
    if (r.kospi_indiv_net_eok == null || r.kosdaq_indiv_net_eok == null) bad.add(r.date);
  }
  const badDates = [...bad].filter((d) => byDate.has(d)).sort();
  if (badDates.length) {
    const { data: kept, error: kErr } = await db
      .from("ant_market_daily")
      .select("date")
      .in("date", badDates)
      .not("kospi_indiv_net_eok", "is", null)
      .not("kosdaq_indiv_net_eok", "is", null);
    if (kErr) throw new Error(kErr.message);
    const keep = new Set((kept ?? []).map((r) => r.date as string));
    for (const d of badDates) {
      // 이미 온전한 값이 있으면 지키고, 없으면 개인 값을 비운 줄을 남긴다.
      // (줄을 아예 안 남기면 휴장으로 보여 5일 합이 그날을 건너뛴다)
      if (keep.has(d)) byDate.delete(d);
      else Object.assign(byDate.get(d)!, { kospi_indiv_net_eok: null, kosdaq_indiv_net_eok: null });
    }
  }

  const rows = [...byDate.values()].map((r) => ({ ...r, updated_at: new Date().toISOString() }));
  if (rows.length === 0) throw new Error("저장할 수 있는 KIS 시장별 투자자 줄이 없음");
  const { error } = await db.from("ant_market_daily").upsert(rows, { onConflict: "date" });
  if (error) throw new Error(error.message);
  detail.marketDays = rows.length;
  if (badDates.length) throw new Error(`값이 비었거나 합이 맞지 않아 쓰지 않은 날: ${badDates.join(", ")}`);
}

async function collectFunds(db: SupabaseClient, detail: Detail): Promise<void> {
  // FreeSIS 는 가끔 느리다 → 한 번 더 시도. 예탁금과 신용은 따로 실패할 수 있게 나눈다.
  const retry = async <T,>(f: () => Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch {
      await new Promise((r) => setTimeout(r, 3000));
      return f();
    }
  };
  const notEmpty = <T,>(xs: T[]): T[] => {
    if (!xs.length) throw new Error("빈 응답");
    return xs;
  };
  const [fundsRes, creditRes] = await Promise.allSettled([
    retry(() => fetchFreeSISMarketFunds(20).then(notEmpty)),
    // 이 함수는 HTTP 오류에도 빈 배열만 돌려준다 → 빈 배열을 실패로 봐야 예비 출처로 넘어간다
    retry(() => fetchFreeSISRecentData(20, 40000).then(notEmpty)),
  ]);
  let funds = fundsRes.status === "fulfilled" ? fundsRes.value : [];
  let credit = creditRes.status === "fulfilled" ? creditRes.value : [];
  const partial: string[] = [];
  detail.fundsSource = "freesis";
  detail.creditSource = "freesis";

  // FreeSIS 에 못 닿으면(2026-11-29 Vercel 에서 fetch failed) 공공데이터포털로 대신 받는다.
  // 공공데이터는 FreeSIS 보다 하루쯤 늦게 올라온다.
  if (fundsRes.status === "rejected") {
    detail.freesisFundsError = errMsg(fundsRes.reason);
    try {
      const alt = await fetchDataGoKrMarketFunds(30);
      detail.dataGoKrFundsKeys = alt.rawKeys;
      detail.dataGoKrFundsRawSample = alt.rawSample; // 원본값 (단위 확인용)
      funds = notEmpty(alt.items).map((x) => ({
        date: x.date,
        depositEok: x.depositEok,
        unpaidEok: x.unpaidEok as number,
        forcedSaleEok: x.forcedSaleEok as number,
        forcedRatioPct: x.forcedRatioPct as number,
      }));
      detail.fundsSource = "data.go.kr";
    } catch (e) {
      partial.push(`예탁금(FreeSIS·공공데이터 둘 다): ${errMsg(e)}`);
    }
  }
  if (creditRes.status === "rejected") {
    detail.freesisCreditError = errMsg(creditRes.reason);
    try {
      const begin = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
      credit = notEmpty(await fetchCreditBalanceData({ beginBasDt: begin, numOfRows: 100 }));
      detail.creditSource = "data.go.kr";
    } catch (e) {
      partial.push(`신용융자(FreeSIS·공공데이터 둘 다): ${errMsg(e)}`);
    }
  }
  // ⚠ 칸 묶음이 다른 행을 한 번에 upsert 하면, 빠진 칸이 null 로 덮일 수 있다.
  //   그래서 "칸 모양이 같은 행끼리" 따로 보낸다. 보낸 칸만 갱신되고 나머지 칸은 그대로 남는다.
  const now = new Date().toISOString();
  const groups = new Map<string, Record<string, unknown>[]>();
  const push = (row: Record<string, unknown>) => {
    const k = Object.keys(row).sort().join(",");
    groups.set(k, [...(groups.get(k) ?? []), { ...row, updated_at: now }]);
  };
  for (const f of funds) {
    const row: Record<string, unknown> = { date: f.date, deposit_eok: f.depositEok, source: detail.fundsSource };
    // 원자료 빈칸이 0으로 바뀌어 온다. 미수금이 0원일 수는 없으므로 0이면 셋 다 "모름"으로 둔다
    if (f.unpaidEok) {
      row.unpaid_eok = f.unpaidEok;
      // 비중은 있는데 금액만 0이면 금액이 빈칸이었던 것
      if (f.forcedSaleEok != null && !(f.forcedSaleEok === 0 && f.forcedRatioPct >= 0.1)) row.forced_sale_eok = f.forcedSaleEok;
      if (f.forcedRatioPct != null) row.forced_ratio_pct = f.forcedRatioPct;
    }
    push(row);
  }
  for (const c of credit) {
    if (!c.totalLoan || !c.kospiLoan || !c.kosdaqLoan) continue; // 빈칸이 0으로 온 줄은 쓰지 않는다
    push({
      date: c.date,
      credit_total_eok: c.totalLoan,
      credit_kospi_eok: c.kospiLoan,
      credit_kosdaq_eok: c.kosdaqLoan,
    });
  }
  let total = 0;
  for (const rows of groups.values()) {
    const { error } = await db.from("ant_funds_daily").upsert(rows, { onConflict: "date" });
    if (error) throw new Error(error.message);
    total += rows.length;
  }
  detail.fundsRows = total;
  detail.fundsLatestDeposit = funds.at(-1) ?? null;
  detail.creditLatest = credit.at(-1) ?? null;
  if (partial.length) throw new Error(partial.join(" / "));
  if (total === 0) throw new Error("예탁금·신용 데이터가 비어 있음");
}

/* ───────────────────────── 2. 댓글 ───────────────────────── */

interface SourceRow {
  id: string;
  kind: "youtube" | "naver_board";
  name: string;
  query: string | null;
  channel_id: string | null;
  uploads_playlist_id: string | null;
  stock_only: boolean;
}

async function markSource(
  db: SupabaseClient,
  id: string,
  status: "ok" | "error",
  count: number,
  error?: string,
  extra?: Record<string, unknown>,
): Promise<void> {
  const { error: upErr } = await db
    .from("ant_sources")
    .update({
      last_run_at: new Date().toISOString(),
      last_status: status,
      last_error: error ?? null,
      last_count: count,
      ...(extra ?? {}),
    })
    .eq("id", id);
  if (upErr) console.warn(`[ant-trend] 출처 상태 저장 실패 ${id}: ${upErr.message}`);
}

/** note: 실패는 아니지만 알아야 할 것 (영상 일부 실패, 쉬는 중 등) */
interface CollectResult {
  inserted: number;
  note?: string;
  extra?: Detail;
}

async function collectYoutube(db: SupabaseClient, src: SourceRow, deadlineMs: number): Promise<CollectResult> {
  let playlist = src.uploads_playlist_id;
  if (!src.channel_id || !playlist) {
    const ch = await resolveChannel(src.query ?? src.name);
    playlist = ch.uploadsPlaylistId;
    const { error } = await db
      .from("ant_sources")
      .update({
        channel_id: ch.channelId,
        uploads_playlist_id: ch.uploadsPlaylistId,
        resolved_title: ch.title,
      })
      .eq("id", src.id);
    if (error) throw new Error(error.message);
  }

  const vids = await recentVideos(playlist!);
  if (vids.length) {
    const { error } = await db.from("ant_videos").upsert(
      vids.map((v) => ({
        video_id: v.videoId,
        source_id: src.id,
        title: v.title,
        description: v.description,
        published_at: v.publishedAt,
      })),
      { onConflict: "video_id", ignoreDuplicates: true },
    );
    if (error) throw new Error(error.message);
  }

  // "주식 영상만" 채널: 아직 판정 안 된 영상을 판정
  // AI 멈춤 중이면 판정을 건너뛴다 → 판정 안 된 영상은 댓글을 모으지 않는다
  if (src.stock_only && vids.length && !AI_PAUSED) {
    const { data: pending, error: pErr } = await db
      .from("ant_videos")
      .select("video_id,title,description")
      .eq("source_id", src.id)
      .is("is_stock_related", null)
      .in("video_id", vids.map((v) => v.videoId));
    if (pErr) throw new Error(pErr.message);
    if (pending?.length) {
      const verdict = await judgeStockVideos(
        pending.map((p) => ({ id: p.video_id, title: p.title, description: p.description ?? "" })),
      );
      for (const [vid, ok] of verdict) {
        await db
          .from("ant_videos")
          .update({ is_stock_related: ok, relevance_checked_at: new Date().toISOString() })
          .eq("video_id", vid);
      }
    }
  }

  if (src.stock_only && AI_PAUSED) return { inserted: 0, note: "주식 영상 고르기를 쉬고 있어 댓글을 모으지 않음" };

  let targets = vids.map((v) => v.videoId);
  if (src.stock_only && targets.length) {
    const { data: ok, error } = await db
      .from("ant_videos")
      .select("video_id")
      .in("video_id", targets)
      .eq("is_stock_related", true);
    if (error) throw new Error(error.message);
    targets = (ok ?? []).map((r) => r.video_id);
  }
  if (targets.length === 0) return { inserted: 0, note: "최근 3일 새 영상 없음" };

  const perVideo = Math.max(10, Math.ceil(MAX_COMMENTS_PER_CHANNEL / targets.length));
  let budget = MAX_COMMENTS_PER_CHANNEL;
  let inserted = 0;
  const failed: string[] = [];
  for (const vid of targets) {
    if (budget <= 0) break;
    if (Date.now() > deadlineMs) {
      failed.push(`${vid}: 시간 부족으로 건너뜀`);
      continue;
    }
    try {
      // 영상 하나가 실패해도 나머지 영상은 계속 모은다
      const comments = await videoComments(vid, Math.min(perVideo, budget));
      budget -= comments.length;
      if (comments.length) {
        const { error, count } = await db.from("ant_comments").upsert(
          comments.map((c) => ({
            id: c.id,
            source_id: src.id,
            video_id: vid,
            text: c.text,
            published_at: c.publishedAt,
            kst_date: c.kstDate,
            like_count: c.likeCount,
          })),
          { onConflict: "id", ignoreDuplicates: true, count: "exact" },
        );
        if (error) throw new Error(error.message);
        inserted += count ?? 0;
      }
      await db
        .from("ant_videos")
        .update({ comments_fetched_at: new Date().toISOString() })
        .eq("video_id", vid);
    } catch (e) {
      failed.push(`${vid}: ${errMsg(e)}`);
    }
  }
  if (failed.length === targets.length) throw new Error(failed.join(" / "));
  return { inserted, note: failed.length ? `영상 ${targets.length}개 중 ${failed.length}개 실패 (${failed.join(" / ")})` : undefined };
}

async function collectNaver(db: SupabaseClient, src: SourceRow, deadlineMs: number): Promise<CollectResult> {
  const r = await fetchBoardPosts(src.query ?? "", new Date(Date.now() - 24 * 3600 * 1000), deadlineMs);
  const extra: Detail = { total24h: r.total, saved: r.posts.length, complete: r.complete, oldest: r.oldest };
  const note = r.complete ? undefined : `24시간을 다 못 봄 (${r.oldest ?? "?"} 부터 ${r.total}개)`;
  const posts = r.posts;
  if (!posts.length) return { inserted: 0, note, extra };
  const { error, count } = await db.from("ant_comments").upsert(
    posts.map((p) => ({
      id: p.id,
      source_id: src.id,
      text: p.text,
      published_at: p.publishedAt,
      kst_date: p.kstDate,
      like_count: p.likeCount,
    })),
    { onConflict: "id", ignoreDuplicates: true, count: "exact" },
  );
  if (error) throw new Error(error.message);
  return { inserted: count ?? 0, note, extra };
}

/** 실행 제한 300초 중 240초까지만 새로 받는다 (나머지는 저장·기록용). 유튜브는 종토방 몫을 남기고 170초까지 */
const COLLECT_BUDGET_MS = 240_000;
const YOUTUBE_BUDGET_MS = 170_000;

export async function collectAll(): Promise<{ ok: boolean; detail: Detail }> {
  const startedMs = Date.now();
  const db = requireDb();
  const detail: Detail = {};
  const errors: string[] = [];

  try {
    await collectMarket(db, detail);
  } catch (e) {
    errors.push(`market: ${errMsg(e)}`);
  }
  try {
    await collectFunds(db, detail);
  } catch (e) {
    errors.push(`funds: ${errMsg(e)}`);
  }

  const { data: sources, error } = await db
    .from("ant_sources")
    .select("id,kind,name,query,channel_id,uploads_playlist_id,stock_only")
    .eq("active", true)
    // 유튜브 먼저, 종토방은 글이 적은 종목부터 (큰 종목이 시간을 다 써서 작은 종목이 빠지지 않게)
    .order("kind", { ascending: false })
    .order("last_count")
    .order("id");
  if (error) errors.push(`sources: ${error.message}`);

  const counts: Record<string, number | string> = {};
  const notes: Record<string, string> = {};
  const boards: Record<string, Detail> = {};
  let boardsLeft = (sources ?? []).filter((s) => s.kind === "naver_board").length;
  for (const src of (sources ?? []) as SourceRow[]) {
    try {
      const r = src.kind === "youtube" ? await collectYoutube(db, src, startedMs + YOUTUBE_BUDGET_MS)
        : await collectNaver(db, src, Date.now() + (startedMs + COLLECT_BUDGET_MS - Date.now()) / boardsLeft--);
      counts[src.id] = r.inserted;
      if (r.note) notes[src.id] = r.note;
      if (r.extra) boards[src.id] = r.extra;
      await markSource(db, src.id, "ok", r.inserted, r.note);
    } catch (e) {
      counts[src.id] = `error: ${errMsg(e)}`;
      errors.push(`${src.id}: ${errMsg(e)}`);
      await markSource(db, src.id, "error", 0, errMsg(e));
    }
  }
  detail.newComments = counts;
  detail.notes = notes;
  detail.boards = boards; // 24시간 글 수와 어디까지 봤는지
  detail.errors = errors;
  return { ok: errors.length === 0, detail };
}

/* ───────────────────────── 3. 분류 ───────────────────────── */

const CLASSIFY_BATCH = 80;
const CLASSIFY_CONCURRENCY = 3;
const CLASSIFY_MAX_PER_RUN = 1200;

/** 날짜별 종가 표 (참고 가격용) */
type CloseSeries = { name: string; unit: string; points: { date: string; close: number }[] };

function lastCloseOnOrBefore(points: { date: string; close: number }[], date: string) {
  let hit: { date: string; close: number } | null = null;
  for (const p of points) if (p.date <= date && (!hit || p.date > hit.date)) hit = p;
  return hit;
}

/**
 * 댓글이 말하는 가격("10만 간다")이 지금보다 높은지 낮은지 AI가 알 수 있게
 * 코스피·코스닥(ant_market_daily)과 종토방 종목(네이버 일별 시세) 종가를 모은다.
 * 못 받은 종목은 errors 에 남긴다 — 가격 없이 분류되면 조용히 틀리기 때문.
 */
async function loadReferencePrices(db: ReturnType<typeof requireDb>, fromDate: string) {
  const series: CloseSeries[] = [];
  const errors: string[] = [];
  const { data: mk, error: mkErr } = await db
    .from("ant_market_daily")
    .select("date,kospi_close,kosdaq_close")
    .gte("date", addDays(fromDate, -10))
    .order("date");
  if (mkErr) errors.push(`지수: ${mkErr.message}`);
  const rowsMk = (mk ?? []) as { date: string; kospi_close: number | null; kosdaq_close: number | null }[];
  series.push({ name: "코스피", unit: "", points: rowsMk.filter((r) => r.kospi_close != null).map((r) => ({ date: r.date, close: r.kospi_close! })) });
  series.push({ name: "코스닥", unit: "", points: rowsMk.filter((r) => r.kosdaq_close != null).map((r) => ({ date: r.date, close: r.kosdaq_close! })) });

  const { data: boards, error: bErr } = await db.from("ant_sources").select("name,query").eq("kind", "naver_board");
  if (bErr) errors.push(`종목 목록: ${bErr.message}`);
  const today = kstNow().date;
  for (const b of (boards ?? []) as { name: string; query: string }[]) {
    try {
      const pts = await fetchNaver(b.query, addDays(fromDate, -10), today);
      series.push({ name: b.name.replace(/^종토방\s*/, ""), unit: "원", points: pts });
    } catch (e) {
      errors.push(`${b.name}: ${errMsg(e)}`);
    }
  }
  for (const s of series) if (!s.points.length) errors.push(`${s.name}: 가격 없음`);
  return { series, errors };
}

function priceNoteFor(series: CloseSeries[], dates: string[]): string {
  const lines: string[] = [];
  for (const d of [...new Set(dates)].sort()) {
    const parts = series
      .map((s) => {
        const p = lastCloseOnOrBefore(s.points, d);
        return p ? `${s.name} ${Math.round(p.close).toLocaleString("ko-KR")}${s.unit}(${p.date})` : null;
      })
      .filter(Boolean);
    if (parts.length) lines.push(`${d} 댓글: ${parts.join(", ")}`);
  }
  return lines.join("\n");
}

export async function classifyPending(
  deadlineMs: number,
): Promise<{ classified: number; failedBatches: string[]; priceErrors: string[]; paused?: boolean }> {
  if (AI_PAUSED) return { classified: 0, failedBatches: [], priceErrors: [], paused: true };
  const db = requireDb();
  // 최신 날짜부터, 판정에 쓰는 최근 SUMMARY_DAYS 일만 나눈다.
  // 오래된 것부터 하면 멈춰 있던 동안 쌓인 2만여 개 때문에 오늘 댓글까지 닿지 못하고,
  // 10일이 지난 댓글은 나눠도 판정에 들어가지 않는다 (2026-12-27 점검).
  const from = addDays(kstNow().date, -(SUMMARY_DAYS - 1));
  const pending = await selectAll<{ id: string; kst_date: string }>((a, b) =>
    db
      .from("ant_comments")
      .select("id,text,kst_date,source_id,video_id,ant_sources(name),ant_videos(title)")
      .is("sentiment", null)
      .gte("kst_date", from)
      .order("id")
      .range(a, b),
  );
  // 하루치를 다 못 나누고 끊겨도 한 출처에 쏠리지 않게 날짜 안에서는 고르게 섞는다
  const rows = pending
    .sort((x, y) => y.kst_date.localeCompare(x.kst_date) || sampleRank(x.id) - sampleRank(y.id))
    .slice(0, CLASSIFY_MAX_PER_RUN);

  type Row = {
    id: string;
    text: string;
    kst_date: string;
    ant_sources: { name: string } | { name: string }[] | null;
    ant_videos: { title: string } | { title: string }[] | null;
  };
  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);
  const inputs: ClassifyInput[] = (rows as unknown as Row[]).map((r) => {
    const src = one(r.ant_sources)?.name ?? "";
    const vt = one(r.ant_videos)?.title;
    return { id: r.id, text: r.text, date: r.kst_date, context: vt ? `${src}: ${cleanText(vt, 60)}` : src };
  });

  const firstDate = inputs.reduce((m, x) => (x.date && x.date < m ? x.date : m), kstNow().date);
  const prices = inputs.length ? await loadReferencePrices(db, firstDate) : { series: [], errors: [] };

  const batches: ClassifyInput[][] = [];
  for (let i = 0; i < inputs.length; i += CLASSIFY_BATCH) batches.push(inputs.slice(i, i + CLASSIFY_BATCH));

  let classified = 0;
  const failed: string[] = [];
  let next = 0;
  async function worker() {
    while (next < batches.length && Date.now() < deadlineMs) {
      const b = batches[next++];
      try {
        const results = await classifyComments(b, priceNoteFor(prices.series, b.map((x) => x.date ?? "")));
        const now = new Date().toISOString();
        // 같은 분류끼리 묶어 한 번에 갱신
        const groups = new Map<string, string[]>();
        for (const r of results) {
          const k = `${r.sentiment}|${r.profanity}`;
          groups.set(k, [...(groups.get(k) ?? []), r.id]);
        }
        for (const [k, ids] of groups) {
          const [sentiment, prof] = k.split("|");
          const { error: upErr } = await db
            .from("ant_comments")
            .update({
              sentiment,
              has_profanity: prof === "true",
              classified_at: now,
              classifier_model: MODEL,
            })
            .in("id", ids);
          if (upErr) throw new Error(upErr.message);
        }
        classified += results.length;
      } catch (e) {
        failed.push(errMsg(e));
      }
    }
  }
  await Promise.all(Array.from({ length: CLASSIFY_CONCURRENCY }, worker));
  return { classified, failedBatches: failed, priceErrors: prices.errors };
}

/* ───────────────────────── 4. 날짜별 판정 ───────────────────────── */

const SUMMARY_DAYS = 10;
const SAMPLES_PER_CATEGORY = 3;

export async function summarizeRecent(): Promise<number> {
  const db = requireDb();
  const today = kstNow().date;
  const from = addDays(today, -(SUMMARY_DAYS - 1));

  const { data: market, error: mErr } = await db
    .from("ant_market_daily")
    .select("date,kospi_indiv_net_eok,kosdaq_indiv_net_eok,updated_at")
    .gte("date", addDays(from, -20))
    .order("date");
  if (mErr) throw new Error(mErr.message);
  const confirmed = confirmedThrough((market ?? []).map((m) => m.updated_at as string));

  type C = {
    kst_date: string;
    text: string;
    sentiment: Sentiment;
    has_profanity: boolean | null;
    like_count: number | null;
    ant_sources: { name: string } | { name: string }[] | null;
  };
  const comments = await selectAll<C>((a, b) =>
    db
      .from("ant_comments")
      .select("kst_date,text,sentiment,has_profanity,like_count,ant_sources(name)")
      .gte("kst_date", from)
      .not("sentiment", "is", null)
      .order("kst_date")
      .order("id") // 같은 날이 1,000개를 넘어도 쪽 사이에 빠지거나 겹치지 않게
      .range(a, b),
  );

  const byDate = new Map<string, C[]>();
  for (const c of comments) byDate.set(c.kst_date, [...(byDate.get(c.kst_date) ?? []), c]);

  const rows: (SummaryRow & { computed_at: string })[] = [];
  for (let d = from; d <= today; d = addDays(d, 1)) {
    const all = byDate.get(d) ?? [];
    const list = all.filter((c) => c.sentiment !== "exclude"); // 빼기는 판정·표본에서 제외
    const counts: Partial<Record<Sentiment, number>> = {};
    for (const c of all) counts[c.sentiment] = (counts[c.sentiment] ?? 0) + 1;

    const samples: SummaryRow["samples"] = {};
    for (const cat of ["positive", "negative"] as Sentiment[]) {
      if (!counts[cat]) continue;
      samples[cat] = list
        // 대표 댓글은 화면에 그대로 나오므로 욕설·링크·전화번호가 든 글은 뺀다
        .filter((c) => c.sentiment === cat && !c.has_profanity && !/https?:|www\.|\.(com|kr|me)\b|01\d[-\s.]?\d{3,4}[-\s.]?\d{4}/i.test(c.text))
        .sort((x, y) => (y.like_count ?? 0) - (x.like_count ?? 0))
        .slice(0, SAMPLES_PER_CATEGORY)
        .map((c) => {
          const s = Array.isArray(c.ant_sources) ? c.ant_sources[0] : c.ant_sources;
          return { text: c.text, source: s?.name ?? "" };
        });
    }

    const beh = behaviorFor(d, market ?? [], confirmed);
    const mood = moodFor(counts);
    rows.push({
      date: d,
      behavior_side: beh.side,
      mood_side: mood.side,
      quadrant: quadrantFor(beh.side, mood.side),
      indiv_net_5d_eok: beh.sumEok,
      trading_days_used: beh.daysUsed,
      total_comments: list.length,
      bright_count: mood.bright,
      dark_count: mood.dark,
      profanity_count: list.filter((c) => c.has_profanity).length,
      category_counts: counts,
      samples,
      computed_at: new Date().toISOString(),
    });
  }
  const { error } = await db.from("ant_daily_summary").upsert(rows, { onConflict: "date" });
  if (error) throw new Error(error.message);
  return rows.length;
}

/* ───────────────────────── 5. 주간 사람 검사 표본 ───────────────────────── */

export async function ensureWeeklyReviewSample(): Promise<number> {
  const db = requireDb();
  const today = kstNow().date;
  const ws = weekStart(today);
  const { count, error: cErr } = await db
    .from("ant_reviews")
    .select("comment_id", { count: "exact", head: true })
    .eq("week_start", ws);
  if (cErr) throw new Error(cErr.message);
  const need = REVIEW_SAMPLE_SIZE - (count ?? 0);
  if (need <= 0) return 0;

  const { data: reviewed, error: rErr } = await db.from("ant_reviews").select("comment_id").gte("week_start", addDays(ws, -28));
  if (rErr) throw new Error(rErr.message);
  const done = new Set((reviewed ?? []).map((r) => r.comment_id));

  const cands = await selectAll<{ id: string; sentiment: string }>((a, b) =>
    db
      .from("ant_comments")
      .select("id,sentiment")
      .gte("kst_date", addDays(today, -7))
      .not("sentiment", "is", null)
      .order("id")
      .range(a, b),
  );

  const pool = cands.filter((c) => !done.has(c.id));
  // 무작위로 섞는다 (Fisher–Yates)
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const pick = pool.slice(0, need);
  if (!pick.length) return 0;
  const { error: insErr } = await db.from("ant_reviews").insert(
    pick.map((p) => ({ comment_id: p.id, week_start: ws, ai_category: p.sentiment })),
  );
  if (insErr) throw new Error(insErr.message);
  return pick.length;
}

export { kstDate };
