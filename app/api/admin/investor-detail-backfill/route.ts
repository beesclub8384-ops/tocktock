/**
 * 임시 관리용 — 투자자 세부 동향 3년치를 Supabase(investor_detail_daily)에 한 번 채운다.
 * 다 채우면 이 파일은 삭제한다.
 *
 * - 한 번 부르면 약 260초 동안 종목을 처리하고, 다음 시작 위치를 Redis 에 남긴다.
 *   다시 부르면 이어서 진행한다. done=true 가 나올 때까지 반복해서 부른다.
 * - 종목 목록은 첫 실행 때의 추적 종목(stock-universe)을 고정해 쓴다.
 * - 동시 4종목, 각 호출 사이 60ms → KIS 한도(초당 20회) 안쪽.
 * - 실패한 종목은 failed 목록에 남긴다 (조용히 빠지지 않게).
 */
import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { redis } from "@/lib/redis";
import { getKisToken } from "@/lib/kis-client";
import { peekStockUniverse } from "@/lib/stock-universe";
import { requireDb } from "@/lib/ant-trend/supabase";
import {
  fetchInvestorDetailPage,
  kstTodayYmd,
  prevYmd,
  type InvestorDetailDay,
} from "@/lib/investor-detail";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const ACCESS_HASH = "016cd49b648db6edc6e9ea684d2e67d9f229c744a7b1663cecbe941908588ff4";
const CURSOR_KEY = "investor-detail:backfill-cursor";
const LOCK_KEY = "lock:investor-detail-backfill";
const FROM_ISO = "2023-12-01"; // 3년치 시작일
const WORKERS = 4;
const SLEEP_MS = 60;
const STOP_TAKING_MS = 240_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Cursor {
  symbols: string[];
  next: number;
  done: string[];
  failed: { code: string; error: string }[];
  rows: number;
  startedAt: string;
  updatedAt: string;
}

function toDbRow(code: string, d: InvestorDetailDay) {
  return {
    code,
    date: d.date,
    close: d.close,
    foreign_qty: d.foreignQty,
    foreign_amt: d.foreignAmt,
    trust_qty: d.trustQty,
    trust_amt: d.trustAmt,
    private_qty: d.privateQty,
    private_amt: d.privateAmt,
    pension_qty: d.pensionQty,
    pension_amt: d.pensionAmt,
    institution_qty: d.institutionQty,
    institution_amt: d.institutionAmt,
    individual_qty: d.individualQty,
    individual_amt: d.individualAmt,
  };
}

async function backfillOne(code: string, token: string): Promise<number> {
  const all = new Map<string, InvestorDetailDay>();
  let end = kstTodayYmd();
  for (let guard = 0; guard < 40; guard++) {
    const page = await fetchInvestorDetailPage(code, end, token);
    await sleep(SLEEP_MS);
    if (page.length === 0) break; // 상장 전까지 내려감
    for (const d of page) if (d.date >= FROM_ISO) all.set(d.date, d);
    const oldest = page[0].date; // fetchInvestorDetailPage 는 오름차순
    if (oldest < FROM_ISO) break;
    end = prevYmd(oldest.replace(/-/g, ""));
  }
  const rows = [...all.values()].map((d) => toDbRow(code, d));
  if (rows.length === 0) return 0;
  const { error } = await requireDb()
    .from("investor_detail_daily")
    .upsert(rows, { onConflict: "code,date" });
  if (error) throw new Error(`Supabase 저장 실패: ${error.message}`);
  return rows.length;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const k = url.searchParams.get("k") ?? "";
  if (createHash("sha256").update(k).digest("hex") !== ACCESS_HASH) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const locked = await redis.set(LOCK_KEY, "1", { ex: 330, nx: true });
  if (!locked) return NextResponse.json({ message: "이미 실행 중" });

  const t0 = Date.now();
  try {
    let cur = await redis.get<Cursor>(CURSOR_KEY);
    if (!cur) {
      const { symbols } = await peekStockUniverse();
      if (symbols.length === 0) throw new Error("추적 종목 목록이 비어 있음");
      cur = { symbols, next: 0, done: [], failed: [], rows: 0, startedAt: new Date().toISOString(), updatedAt: "" };
    }
    const c = cur;
    // ?retry=1 : 실패했던 종목만 목록 끝에 다시 붙여 재시도
    if (url.searchParams.get("retry") === "1" && c.failed.length > 0) {
      const again = c.failed.map((f) => f.code).filter((code) => !c.done.includes(code));
      c.failed = [];
      c.symbols = c.symbols.concat(again);
    }
    const token = await getKisToken();
    let thisRunRows = 0;
    let thisRunDone = 0;

    const worker = async () => {
      while (Date.now() - t0 < STOP_TAKING_MS && c.next < c.symbols.length) {
        const code = c.symbols[c.next++];
        try {
          let n: number;
          try {
            n = await backfillOne(code, token);
          } catch {
            await sleep(1000); // 한 번만 다시 시도
            n = await backfillOne(code, token);
          }
          c.done.push(code);
          c.rows += n;
          thisRunRows += n;
          thisRunDone++;
        } catch (e) {
          c.failed.push({ code, error: e instanceof Error ? e.message : String(e) });
        }
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, worker));

    c.updatedAt = new Date().toISOString();
    await redis.set(CURSOR_KEY, c, { ex: 30 * 24 * 3600 });

    return NextResponse.json({
      done: c.next >= c.symbols.length,
      progress: `${c.next}/${c.symbols.length}`,
      thisRun: { stocks: thisRunDone, rows: thisRunRows, seconds: Math.round((Date.now() - t0) / 1000) },
      total: { stocksDone: c.done.length, rows: c.rows, failed: c.failed.length },
      failedSample: c.failed.slice(0, 10),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  } finally {
    await redis.del(LOCK_KEY).catch(() => {});
  }
}
