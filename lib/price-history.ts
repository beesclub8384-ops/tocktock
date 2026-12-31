/**
 * 전 종목 일별 시세 보관소 (서버 전용)
 *
 *  - 시세: Supabase 비공개 보관함 price-history 에 하루 한 파일 {시장}/{연도}/{날짜}.csv.gz
 *  - 장부: 표 price_days 에 하루 한 줄(종목 수, 종가 지문, 검사 결과). 빠진 날은 장부로 찾는다.
 *  - 가격은 그날 실제로 거래된 값 그대로다(액면분할로 과거를 고치지 않는다).
 *  - 원자료는 재배포 제한이 있으니 화면에 그대로 내보내지 말 것.
 */
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { requireDb } from "@/lib/ant-trend/supabase";

export type PriceMarket = "KR" | "US";
export interface PriceDay {
  market: PriceMarket;
  date: string;
  status: "ok" | "holiday";
  rows: number;
  close_hash: string | null;
  path: string | null;
  info: Record<string, unknown>;
}

const BUCKET = "price-history";
/** 공공데이터포털 주식시세정보가 제공하는 가장 이른 날 */
const KR_START = "2020-01-02";
const KR_API = "https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V3/getStockPriceInfo_V3";
const KR_PAGE = 5000;
const KR_HEAD = "code,name,market,open,high,low,close,volume,value,base,shares";
const DAY = 86_400_000;

const pathOf = (market: PriceMarket, date: string) => `${market}/${date.slice(0, 4)}/${date}.csv.gz`;
const kstToday = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const daysAgo = (date: string) => Math.round((Date.parse(kstToday()) - Date.parse(date)) / DAY);

export async function listPriceDays(market: PriceMarket, since = "1900-01-01"): Promise<PriceDay[]> {
  const out: PriceDay[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await requireDb()
      .from("price_days")
      .select("market,date,status,rows,close_hash,path,info,updated_at")
      .eq("market", market)
      .gte("date", since)
      .order("date")
      .range(from, from + 999);
    if (error) throw new Error(`장부 읽기 실패: ${error.message}`);
    out.push(...((data ?? []) as PriceDay[]));
    if ((data ?? []).length < 1000) return out;
  }
}

async function saveLedger(day: PriceDay) {
  const { error } = await requireDb()
    .from("price_days")
    .upsert({ ...day, updated_at: new Date().toISOString() }, { onConflict: "market,date" });
  if (error) throw new Error(`장부 저장 실패: ${error.message}`);
}

/** 파일을 먼저 올리고 장부는 마지막에 적는다. 중간에 끊기면 장부에 없으니 다음 실행이 다시 받는다 */
export async function savePriceDay(market: PriceMarket, date: string, csv: string, closeHash: string, rows: number, info: Record<string, unknown>) {
  const path = pathOf(market, date);
  const body = gzipSync(Buffer.from(csv, "utf-8"));
  for (let k = 0; ; k++) {
    const { error } = await requireDb().storage.from(BUCKET).upload(path, body, { contentType: "application/gzip", upsert: true, cacheControl: "0" });
    if (!error) break;
    if (k >= 3) throw new Error(`${date} 보관함 저장 실패: ${error.name} ${error.message}`);
    await new Promise((r) => setTimeout(r, 1000 * 2 ** k));
  }
  await saveLedger({ market, date, status: "ok", rows, close_hash: closeHash, path, info });
}

export async function readPriceDay(market: PriceMarket, date: string): Promise<string | null> {
  const { data, error } = await requireDb().storage.from(BUCKET).download(pathOf(market, date));
  if (error || !data) return null;
  return gunzipSync(Buffer.from(await data.arrayBuffer())).toString("utf-8");
}

/** 종목:종가 를 코드 순으로 이어 만든 지문. 다른 곳에 있는 같은 날 자료와 통째로 같은지 비교할 때 쓴다 */
export const closeHashOf = (pairs: [string, string][]) =>
  createHash("sha256")
    .update(pairs.map(([c, p]) => `${c}:${p}`).sort().join("\n"))
    .digest("hex");

export interface HistoryRow {
  symbol: string;
  first: string;
  last: string;
  rows: number;
  confirmed: number;
  single: number;
  differ: number;
  bytes: number;
  info: Record<string, unknown>;
}

export async function listHistory(market: PriceMarket): Promise<(HistoryRow & { path: string })[]> {
  const out: (HistoryRow & { path: string })[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await requireDb().from("price_symbols").select("symbol,first,last,rows,confirmed,single,differ,bytes,path,info").eq("market", market).order("symbol").range(from, from + 999);
    if (error) throw new Error(`과거 장부 읽기 실패: ${error.message}`);
    out.push(...((data ?? []) as (HistoryRow & { path: string })[]));
    if ((data ?? []).length < 1000) return out;
  }
}

/** 종목별 과거 파일(xz 로 눌러 담은 csv)을 올리고 장부에 적는다. 파일이 먼저, 장부가 나중 */
export async function saveHistory(market: PriceMarket, files: Record<string, string>, rows: HistoryRow[]) {
  const path = (s: string) => `${market}_history/${s}.csv.xz`;
  await uploadAll(rows.map((r) => ({ symbol: r.symbol, bytes: r.bytes, path: path(r.symbol) })), files);
  const { error } = await requireDb()
    .from("price_symbols")
    .upsert(rows.map((r) => ({ ...r, market, path: path(r.symbol), updated_at: new Date().toISOString() })), { onConflict: "market,symbol" });
  if (error) throw new Error(`과거 장부 저장 실패: ${error.message}`);
}

async function uploadAll(list: { symbol: string; bytes: number; path: string }[], files: Record<string, string>) {
  const todo = [...list];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let r = todo.pop(); r; r = todo.pop()) {
        const body = Buffer.from(files[r.symbol], "base64");
        if (body.length !== r.bytes) throw new Error(`${r.symbol} 파일 크기가 다름`);
        for (let k = 0; ; k++) {
          const { error } = await requireDb().storage.from(BUCKET).upload(r.path, body, { contentType: "application/x-xz", upsert: true, cacheControl: "0" });
          if (!error) break;
          if (k >= 3) throw new Error(`${r.symbol} 보관함 저장 실패: ${error.name} ${error.message}`);
          await new Promise((f) => setTimeout(f, 1000 * 2 ** k));
        }
      }
    })
  );
}

export interface SeriesRow {
  symbol: string;
  first: string;
  last: string;
  rows: number;
  sure: number;
  approx: number;
  unusable: number;
  bytes: number;
  info: Record<string, unknown>;
}

export async function listSeries(market: PriceMarket): Promise<(SeriesRow & { path: string })[]> {
  const out: (SeriesRow & { path: string })[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await requireDb().from("price_series").select("symbol,first,last,rows,sure,approx,unusable,bytes,path,info").eq("market", market).order("symbol").range(from, from + 999);
    if (error) throw new Error(`이어 붙인 장부 읽기 실패: ${error.message}`);
    out.push(...((data ?? []) as (SeriesRow & { path: string })[]));
    if ((data ?? []).length < 1000) return out;
  }
}

/** 이어 붙인 종가. 원본 파일과 다른 폴더에 둔다 */
export async function saveSeries(market: PriceMarket, files: Record<string, string>, rows: SeriesRow[]) {
  const path = (s: string) => `${market}_series/${s}.csv.xz`;
  await uploadAll(rows.map((r) => ({ symbol: r.symbol, bytes: r.bytes, path: path(r.symbol) })), files);
  await saveSeriesLedger(market, rows);
}

async function saveSeriesLedger(market: PriceMarket, rows: SeriesRow[]) {
  const path = (s: string) => `${market}_series/${s}.csv.xz`;
  const { error } = await requireDb()
    .from("price_series")
    .upsert(rows.map((r) => ({ ...r, market, path: path(r.symbol), updated_at: new Date().toISOString() })), { onConflict: "market,symbol" });
  if (error) throw new Error(`이어 붙인 장부 저장 실패: ${error.message}`);
}

export async function readSeries(market: PriceMarket, symbol: string): Promise<string | null> {
  const { data, error } = await requireDb().storage.from(BUCKET).download(`${market}_series/${symbol}.csv.xz`);
  return error || !data ? null : Buffer.from(await data.arrayBuffer()).toString("base64");
}

/** 차트용 보정 일봉(scripts/price-history/bars.py). 파일 안의 형식 설명도 거기 있다 */
export async function saveBars(market: PriceMarket, files: Record<string, string>) {
  const todo = Object.keys(files);
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let s = todo.pop(); s; s = todo.pop()) await uploadGz(`${market}_bars/${s}.json.gz`, files[s]);
    })
  );
}

/** 추세선 계산이 읽는 묶음과 목차 */
export const saveBarsBase = (name: string, file: string) => uploadGz(`bars/${name}.json.gz`, file);

async function uploadGz(path: string, base64: string) {
  const body = Buffer.from(base64, "base64");
  JSON.parse(gunzipSync(body).toString("utf-8")); // 깨진 파일은 저장하지 않는다
  for (let k = 0; ; k++) {
    const { error } = await requireDb().storage.from(BUCKET).upload(path, body, { contentType: "application/gzip", upsert: true, cacheControl: "0" });
    if (!error) return;
    if (k >= 3) throw new Error(`${path} 보관함 저장 실패: ${error.name} ${error.message}`);
    await new Promise((f) => setTimeout(f, 1000 * 2 ** k));
  }
}

/** 지금 쓰는 묶음이 아닌 옛 묶음을 치운다 (목차를 바꾼 뒤에 부른다. 바로 앞 것은 읽는 중일 수 있어 하루 남긴다) */
export async function cleanBarsBase(market: PriceMarket, keep: string[]) {
  const { data } = await requireDb().storage.from(BUCKET).list("bars", { limit: 1000 });
  const old = (data ?? []).filter((f) => f.name.startsWith(`base_${market}_`) && !keep.includes(f.name.replace(".json.gz", "")) && Date.now() - Date.parse(f.created_at ?? "") > DAY);
  if (old.length > 0) await requireDb().storage.from(BUCKET).remove(old.map((f) => `bars/${f.name}`));
}

export async function readBars(market: PriceMarket, symbol: string): Promise<Buffer | null> {
  const { data, error } = await requireDb().storage.from(BUCKET).download(`${market}_bars/${symbol}.json.gz`);
  return error || !data ? null : Buffer.from(await data.arrayBuffer());
}

export async function readBarsBase(name: string): Promise<string | null> {
  const { data, error } = await requireDb().storage.from(BUCKET).download(`bars/${name}.json.gz`);
  // 없는 파일(아직 만든 적 없음)만 null. 다른 오류를 "없음"으로 여기면 계산이 조용히 다른 자료로 바뀐다
  if (error && !/not.?found/i.test(error.message) && (error as { status?: number }).status !== 404) throw new Error(`${name} 읽기 실패: ${error.message}`);
  return !data ? null : Buffer.from(await data.arrayBuffer()).toString("base64");
}

export async function readHistory(market: PriceMarket, symbol: string): Promise<string | null> {
  const { data, error } = await requireDb().storage.from(BUCKET).download(`${market}_history/${symbol}.csv.xz`);
  return error || !data ? null : Buffer.from(await data.arrayBuffer()).toString("base64");
}

// ── 보관함으로 바로 주고받기 ──────────────────────────────────────────
// 큰 파일이 Vercel 을 지나가면 무료 전송량(월 10GB)을 다 쓴다(2026-12-30 에 넘었다).
// 여기서는 몇 시간만 쓸 수 있는 주소만 내주고, 파일은 GitHub 작업과 보관함이 직접 주고받는다.

export type FileKind = "day" | "history" | "series" | "bars" | "base";
const LINK_SECONDS = 6 * 3600;

export function filePath(market: PriceMarket, kind: FileKind, name: string): string {
  if (kind === "day") return pathOf(market, name);
  if (kind === "base") return `bars/${name}.json.gz`;
  return kind === "bars" ? `${market}_bars/${name}.json.gz` : `${market}_${kind}/${name}.csv.xz`;
}

/** 읽기 주소. 없는 파일은 빠진다 */
export async function readLinks(market: PriceMarket, kind: FileKind, names: string[]): Promise<Record<string, string>> {
  const paths = names.map((n) => filePath(market, kind, n));
  const { data, error } = await requireDb().storage.from(BUCKET).createSignedUrls(paths, LINK_SECONDS);
  if (error) throw new Error(`읽기 주소 만들기 실패: ${error.message}`);
  const by = new Map(data.map((d) => [d.path, d.signedUrl]));
  return Object.fromEntries(names.flatMap((n, i) => (by.get(paths[i]) ? [[n, by.get(paths[i])!]] : [])));
}

/** 저장 주소. 정해진 파일 하나에만 쓸 수 있다 */
export async function writeLinks(market: PriceMarket, kind: FileKind, names: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await eachOf(names, async (n) => {
    const { data, error } = await requireDb().storage.from(BUCKET).createSignedUploadUrl(filePath(market, kind, n), { upsert: true });
    if (error) throw new Error(`${n} 저장 주소 만들기 실패: ${error.message}`);
    out[n] = data.signedUrl;
  });
  return out;
}

async function eachOf<T>(list: T[], f: (x: T) => Promise<void>) {
  const todo = [...list];
  await Promise.all(Array.from({ length: 10 }, async () => {
    for (let x = todo.pop(); x !== undefined; x = todo.pop()) await f(x);
  }));
}

/** 파일은 이미 바로 올라와 있다. 보관함의 크기가 장부와 같은지 본 뒤에 장부를 적는다 */
export async function saveSeriesRows(market: PriceMarket, rows: SeriesRow[]) {
  await eachOf(rows, async (r) => {
    const { data, error } = await requireDb().storage.from(BUCKET).info(filePath(market, "series", r.symbol));
    if (error || data.size !== r.bytes) throw new Error(`${r.symbol} 보관함 파일이 장부와 다름`);
  });
  await saveSeriesLedger(market, rows);
}

// ── 한국: 금융위원회_주식시세정보(한국거래소 제공) ──────────────────────────

type KrItem = Record<"srtnCd" | "itmsNm" | "mrktCtg" | "clpr" | "vs" | "mkp" | "hipr" | "lopr" | "trqu" | "trPrc" | "lstgStCnt", string>;

async function krPage(date: string, pageNo: number): Promise<{ total: number; items: KrItem[] }> {
  const key = process.env.DATA_GO_KR_API_KEY;
  if (!key) throw new Error("DATA_GO_KR_API_KEY 없음");
  let why = "";
  for (let k = 0; k < 3; k++) {
    if (k > 0) await new Promise((r) => setTimeout(r, 1500 * k));
    try {
      const q = new URLSearchParams({ serviceKey: key, resultType: "json", basDt: date.replaceAll("-", ""), numOfRows: String(KR_PAGE), pageNo: String(pageNo) });
      const res = await fetch(`${KR_API}?${q}`, { cache: "no-store", signal: AbortSignal.timeout(40_000) });
      const text = await res.text();
      if (!text.trimStart().startsWith("{")) {
        // 키 만료·한도 초과는 JSON 이 아닌 형식으로 온다
        why = `공공데이터포털 오류 응답 ${res.status} 코드 ${/<returnReasonCode>(\d+)/.exec(text)?.[1] ?? "?"} (30·31 = 키 문제, 22 = 하루 한도)`;
        continue;
      }
      const j = JSON.parse(text);
      if (j.response?.header?.resultCode !== "00") {
        why = `결과 코드 ${j.response?.header?.resultCode ?? res.status}`;
        continue;
      }
      const item = j.response.body?.items?.item ?? [];
      const total = Number(j.response.body?.totalCount);
      if (!Number.isInteger(total)) {
        why = "전체 건수가 없음";
        continue;
      }
      return { total, items: Array.isArray(item) ? item : [item] };
    } catch (e) {
      // 주소에 키가 들어 있으니 오류 문구 대신 종류만 남긴다
      why = e instanceof Error ? e.name : "알 수 없는 오류";
    }
  }
  throw new Error(`${date} 받기 실패: ${why}`);
}

async function collectKrDay(date: string, openDays: Set<string>, near: number): Promise<"ok" | "holiday" | "waiting"> {
  const first = await krPage(date, 1);
  const items = first.items;
  for (let p = 2; (p - 1) * KR_PAGE < first.total; p++) items.push(...(await krPage(date, p)).items);
  if (first.total === 0) {
    // 0건은 휴장이 아니라 아직 올라오지 않았거나 그쪽 고장일 수 있다. 장이 열린 날이면 휴장으로 적지 않는다
    if (daysAgo(date) < 8 || openDays.size < 1600 || openDays.has(date)) return "waiting";
    await saveLedger({ market: "KR", date, status: "holiday", rows: 0, close_hash: null, path: null, info: {} });
    return "holiday";
  }
  if (items.length !== first.total) throw new Error(`${date} 건수가 다름: 전체 ${first.total}, 받은 것 ${items.length}`);
  // 한 시장만 먼저 올라온 상태를 완성본으로 저장하지 않는다
  const by = (m: string) => items.filter((x) => x.mrktCtg === m).length;
  if (by("KOSPI") < 800 || by("KOSDAQ") < 1200 || items.length < near * 0.98) return "waiting";
  const codes = new Set(items.map((x) => x.srtnCd));
  if (codes.size !== items.length) throw new Error(`${date} 같은 종목이 두 번 있음`);
  let untraded = 0;
  const badShape: string[] = [];
  const lines = items
    .sort((a, b) => (a.srtnCd < b.srtnCd ? -1 : 1))
    .map((x) => {
      const [o, h, l, c, v] = [x.mkp, x.hipr, x.lopr, x.clpr, x.trqu].map(Number);
      if (!(c > 0)) throw new Error(`${date} ${x.srtnCd} 종가가 이상함`);
      if (v === 0 || o === 0) untraded++;
      else if (l > Math.min(o, c) || h < Math.max(o, c)) badShape.push(x.srtnCd);
      return [x.srtnCd, x.itmsNm.replaceAll(",", " "), x.mrktCtg, x.mkp, x.hipr, x.lopr, x.clpr, x.trqu, x.trPrc, String(c - Number(x.vs)), x.lstgStCnt].join(",");
    });
  await savePriceDay("KR", date, `${KR_HEAD}\n${lines.join("\n")}\n`, closeHashOf(items.map((x) => [x.srtnCd, x.clpr])), items.length, {
    source: "금융위원회_주식시세정보(한국거래소)",
    untraded,
    badShape,
  });
  return "ok";
}

/** 투자자 수급 수집(한국투자증권)이 따로 받아 둔 종가와 비교한다. 하루 늦게 채워져서 나중 실행이 확인한다 */
async function crossCheckKr(day: PriceDay, nextOpen: string): Promise<{ checked: number; diff: string[] } | null> {
  const { data: got, error } = await requireDb().from("investor_detail_daily").select("code,close,collected_at").eq("date", day.date).limit(1000);
  if (error) throw new Error(`대조 자료 읽기 실패: ${error.message}`);
  if (!got || got.length < 500) return null;
  // 다음 장이 열리기 전(휴일)에 받은 증권사 값은 시간외 거래가 섞인 임시 값이라 대조하지 않는다 (2026-12-24 에서 확인)
  const data = got.filter((r) => new Date(Date.parse(r.collected_at) + 9 * 3600_000).toISOString().slice(0, 10) >= nextOpen);
  if (data.length < 100) return { checked: 0, diff: [] };
  const csv = await readPriceDay("KR", day.date);
  if (!csv) throw new Error(`${day.date} 장부에는 있는데 파일이 없음`);
  const mine = new Map(csv.trimEnd().split("\n").slice(1).map((l) => l.split(",")).map((r) => [r[0], Number(r[6])]));
  const diff = data.filter((r) => mine.get(r.code) !== r.close).map((r) => `${r.code} 거래소 ${mine.get(r.code) ?? "없음"} 증권사 ${r.close}`);
  return { checked: data.length, diff };
}

/** 장부에 없는 평일을 찾아 받는다. budgetMs 가 지나면 멈추고 남은 날 수를 알려 준다 */
export async function collectKr(budgetMs: number, openDays: Set<string>) {
  const t0 = Date.now();
  const have = await listPriceDays("KR");
  const known = new Set(have.map((d) => d.date));
  const saved = have.filter((d) => d.status === "ok");
  // 그날 바로 앞에 저장된 날(열흘 안)의 종목 수. 없으면 0 (비교하지 않음)
  const near = (date: string) => {
    const p = saved.filter((d) => d.date < date).at(-1);
    return p && Date.parse(date) - Date.parse(p.date) <= 10 * DAY ? p.rows : 0;
  };
  const todo: string[] = [];
  const last = Date.parse(kstToday()) - DAY;
  for (let t = Date.parse(KR_START); t <= last; t += DAY) {
    const d = new Date(t);
    const s = d.toISOString().slice(0, 10);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !known.has(s)) todo.push(s);
  }
  todo.reverse(); // 최근 날부터
  // 최근 날의 증권사 대조를 먼저 한다 (과거를 채우느라 밀리지 않게)
  const checks: { date: string; checked: number; diff: number }[] = [];
  const crossCheck = async () => {
    const since = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);
    const recent = (await listPriceDays("KR", since)).filter((x) => x.status === "ok");
    for (const [i, d] of recent.entries()) {
      const before = d.info.kis as { diff: string[] } | undefined;
      const nextOpen = recent[i + 1]?.date;
      if (!nextOpen || (before && before.diff.length <= 5)) continue; // 많이 달랐던 날은 다시 대조한다
      if (Date.now() - t0 > budgetMs) break;
      const kis = await crossCheckKr(d, nextOpen);
      if (!kis) continue;
      await saveLedger({ ...d, info: { ...d.info, kis } });
      checks.push({ date: d.date, checked: kis.checked, diff: kis.diff.length });
    }
  };
  await crossCheck();
  const count = { ok: 0, holiday: 0 };
  const waiting: string[] = [];
  const errors: string[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < todo.length && Date.now() - t0 < budgetMs && errors.length < 10) {
        const date = todo[next++];
        try {
          const r = await collectKrDay(date, openDays, near(date));
          if (r === "waiting") waiting.push(date);
          else count[r]++;
        } catch (e) {
          errors.push(e instanceof Error ? e.message : String(e));
        }
      }
    })
  );
  if (next >= todo.length) await crossCheck();
  return { ...count, waiting: waiting.sort(), errors, remaining: todo.length - next, checks };
}
