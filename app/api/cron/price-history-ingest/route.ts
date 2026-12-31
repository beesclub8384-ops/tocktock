import { NextResponse } from "next/server";
import { rejectReason } from "@/lib/github-oidc";
import { IS_PRODUCTION_REDIS } from "@/lib/redis";
import { cleanBarsBase, closeHashOf, collectKr, listHistory, listPriceDays, listSeries, readHistory, readPriceDay, readBars, readBarsBase, readSeries, readLinks, writeLinks, saveSeriesRows, saveBars, saveBarsBase, saveHistory, savePriceDay, saveSeries, type FileKind, type HistoryRow, type SeriesRow } from "@/lib/price-history";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * 전 종목 일별 시세 창구 — GitHub Actions 의 price-history.yml 만 부를 수 있다(lib/github-oidc.ts).
 *  { op: "kr", openDays }            한국: 서버가 공식 자료에서 빠진 날을 직접 받는다
 *  { op: "days", market }            장부
 *  { op: "get", market, date }       저장된 하루치
 *  { op: "put", date, csv, info }    미국 하루치 저장
 *  { op: "histlist", market }        종목별 과거 장부
 *  { op: "histget", market, symbol } 종목별 과거 파일(base64)
 *  { op: "hist", market, files, rows } 종목별 과거 저장
 *  { op: "serieslist" | "seriesget" | "series" }  이어 붙인 종가 (위와 같은 방식)
 *  { op: "bars", market, files }     차트용 보정 일봉 저장, { op: "barsget", market, symbol } 읽기
 *  { op: "barsbase", market, name, file } 추세선 계산용 묶음과 목차 저장, { op: "barsbaseget", market, name } 읽기
 *  { op: "links", market, kind, names }   읽기 주소(최대 500개). 파일은 GitHub 작업이 보관함에서 직접 받는다
 *  { op: "uploads", market, kind, names } 저장 주소(최대 200개)
 *  { op: "seriesrows", market, rows }     직접 올린 뒤 장부만 적기
 * ⚠ 큰 파일을 본문에 싣지 말 것: 이 창구를 지나는 양이 모두 Vercel 전송량(무료 월 10GB)으로 잡힌다.
 */
const REPO = "beesclub8384-ops/tocktock";
const CALLER = {
  audience: "tocktock-price-history",
  repository: REPO,
  repositoryId: "1159956316",
  workflowRef: `${REPO}/.github/workflows/price-history.yml@refs/heads/master`,
  ref: "refs/heads/master",
};
const US_HEAD = "symbol,open,high,low,close,volume,split,check";
const US_MIN_ROWS = 4500;
const isSymbol = (m: string, v: unknown): v is string => typeof v === "string" && (m === "KR" ? /^[0-9A-Z]{6}$/ : /^[A-Z]+(-[A-Z]+)?$/).test(v);
const isBase = (m: string, v: unknown): v is string => typeof v === "string" && new RegExp(`^(index_${m}|base_${m}_\\d{1,20}_\\d{1,3})$`).test(v);
const okName = (m: string, kind: unknown, v: unknown) => (kind === "day" ? isDay(v) : kind === "base" ? isBase(m, v) : isSymbol(m, v));
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(request: Request) {
  if (!IS_PRODUCTION_REDIS) return bad("운영에서만 받습니다", 403);
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return bad("인증이 필요합니다", 401);
  const reason = await rejectReason(token, CALLER).catch((e: unknown) => `확인 실패: ${e instanceof Error ? e.name : "?"}`);
  if (reason) {
    console.error("price-history ingest 거절:", reason);
    return bad("인증에 실패했습니다", 401);
  }
  const body = await request.json().catch(() => null);
  try {
    if (body?.op === "kr") {
      if (!Array.isArray(body.openDays) || !body.openDays.every(isDay)) return bad("한국 거래일 목록이 필요합니다");
      return NextResponse.json(await collectKr(140_000, new Set(body.openDays)));
    }
    if ((body?.op === "links" || body?.op === "uploads") && (body.market === "KR" || body.market === "US")) {
      const read = body.op === "links";
      const kinds = read ? ["day", "history", "series", "bars", "base"] : ["series", "bars", "base"];
      if (!kinds.includes(body.kind) || !Array.isArray(body.names) || body.names.length === 0 || body.names.length > (read ? 500 : 200)) return bad("파일 목록이 이상합니다");
      if (!body.names.every((n: unknown) => okName(body.market, body.kind, n))) return bad("파일 이름이 이상합니다");
      return NextResponse.json({ links: await (read ? readLinks : writeLinks)(body.market, body.kind as FileKind, body.names) });
    }
    if (body?.op === "seriesrows" && (body.market === "KR" || body.market === "US") && Array.isArray(body.rows)) {
      const rows = body.rows as SeriesRow[];
      const wrong = rows.find((r) => !isSymbol(body.market, r.symbol) || !isDay(r.first) || !isDay(r.last) || r.sure + r.approx + r.unusable !== r.rows);
      if (rows.length === 0 || rows.length > 200 || wrong) return bad(`장부가 이상합니다: ${wrong?.symbol ?? rows.length}`);
      await saveSeriesRows(body.market, rows);
      return NextResponse.json({ ok: true, saved: rows.length });
    }
    if (body?.op === "days" && (body.market === "KR" || body.market === "US")) return NextResponse.json({ days: await listPriceDays(body.market) });
    if (body?.op === "get" && (body.market === "KR" || body.market === "US") && isDay(body.date)) {
      return NextResponse.json({ csv: await readPriceDay(body.market, body.date) });
    }
    if (typeof body?.op === "string" && body.op.startsWith("series") && (body.market === "KR" || body.market === "US")) {
      if (body.op === "serieslist") return NextResponse.json({ rows: await listSeries(body.market) });
      if (body.op === "seriesget" && isSymbol(body.market, body.symbol)) return NextResponse.json({ file: await readSeries(body.market, body.symbol) });
      if (body.op === "series" && Array.isArray(body.rows) && body.files) {
        const rows = body.rows as SeriesRow[];
        const wrong = rows.find((r) => !isSymbol(body.market, r.symbol) || typeof body.files[r.symbol] !== "string" || !isDay(r.first) || !isDay(r.last) || r.sure + r.approx + r.unusable !== r.rows);
        if (rows.length === 0 || rows.length > 200 || wrong) return bad(`장부가 이상합니다: ${wrong?.symbol ?? rows.length}`);
        await saveSeries(body.market, body.files, rows);
        return NextResponse.json({ ok: true, saved: rows.length });
      }
    }
    if (typeof body?.op === "string" && body.op.startsWith("hist") && (body.market === "KR" || body.market === "US")) {
      if (body.op === "histlist") return NextResponse.json({ rows: await listHistory(body.market) });
      if (body.op === "histget" && isSymbol(body.market, body.symbol)) return NextResponse.json({ file: await readHistory(body.market, body.symbol) });
      if (body.op === "hist" && Array.isArray(body.rows) && body.files) {
        const rows = body.rows as HistoryRow[];
        const wrong = rows.find((r) => !isSymbol(body.market, r.symbol) || typeof body.files[r.symbol] !== "string" || !isDay(r.first) || !isDay(r.last) || r.confirmed + r.single + r.differ !== r.rows);
        if (rows.length === 0 || rows.length > 100 || wrong) return bad(`과거 장부가 이상합니다: ${wrong?.symbol ?? rows.length}`);
        await saveHistory(body.market, body.files, rows);
        return NextResponse.json({ ok: true, saved: rows.length });
      }
    }
    if (typeof body?.op === "string" && body.op.startsWith("bars") && (body.market === "KR" || body.market === "US")) {
      if (body.op === "barsget" && isSymbol(body.market, body.symbol)) return NextResponse.json({ file: (await readBars(body.market, body.symbol))?.toString("base64") ?? null });
      if (body.op === "barsbaseget" && isBase(body.market, body.name)) return NextResponse.json({ file: await readBarsBase(body.name) });
      if (body.op === "bars" && body.files && typeof body.files === "object") {
        const names = Object.keys(body.files);
        if (names.length === 0 || names.length > 200 || names.some((n) => !isSymbol(body.market, n) || typeof body.files[n] !== "string")) return bad("일봉 묶음이 이상합니다");
        await saveBars(body.market, body.files);
        return NextResponse.json({ ok: true, saved: names.length });
      }
      if (body.op === "barsbase" && isBase(body.market, body.name) && typeof body.file === "string") {
        await saveBarsBase(body.name, body.file);
        if (body.name.startsWith("index_") && Array.isArray(body.keep)) await cleanBarsBase(body.market, body.keep);
        return NextResponse.json({ ok: true });
      }
    }
    if (body?.op === "put" && isDay(body.date) && typeof body.csv === "string") {
      const lines = body.csv.trimEnd().split("\n");
      if (lines.shift() !== US_HEAD) return bad("열 이름이 다릅니다");
      const rows = lines.map((l: string) => l.split(","));
      const wrong = rows.find((r: string[]) => r.length !== 8 || !/^[A-Z]+(-[A-Z]+)?$/.test(r[0]) || !(Number(r[4]) > 0));
      if (wrong) return bad(`값이 이상합니다: ${wrong.join(",").slice(0, 100)}`);
      if (new Set(rows.map((r: string[]) => r[0])).size !== rows.length) return bad("같은 종목이 두 번 있습니다");
      const old = (await listPriceDays("US", body.date)).find((d) => d.date === body.date);
      if (rows.length < Math.max(US_MIN_ROWS, old?.rows ?? 0)) return bad(`종목이 ${rows.length}개뿐이라 저장하지 않았습니다`, 409);
      await savePriceDay("US", body.date, body.csv, closeHashOf(rows.map((r: string[]) => [r[0], r[4]])), rows.length, body.info ?? {});
      return NextResponse.json({ ok: true, rows: rows.length });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : "알 수 없는 오류";
    console.error("price-history:", msg);
    return bad(msg, 500);
  }
  return bad("요청 형식이 다릅니다");
}
