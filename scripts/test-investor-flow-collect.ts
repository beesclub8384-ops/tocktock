/** 투자자 동향 수집 시험 (가짜 KIS·저장소, 가짜 시계). 실행: npx tsx scripts/test-investor-flow-collect.ts */
import assert from "node:assert/strict";
import { mergeArchive, needsBackfill, type ArchiveBlob, type ArchiveEntry } from "../lib/investor-flow-archive";
import { detailRowToArchive, runInvestorFlowCollect } from "../lib/investor-flow-collect";

const day = (date: string, v = 1): ArchiveEntry => ({
  date, close: 100, foreignShares: v, institutionShares: v, individualShares: v,
  foreignValue: v, institutionValue: v, individualValue: v,
});
const codes = Array.from({ length: 500 }, (_, i) => String(i).padStart(6, "0"));

/** 가짜 시계: 잠든 작업을 시간 순서대로 깨운다 */
function clock(t: number) {
  const q: { at: number; go: () => void }[] = [];
  let running = true;
  const pump = async () => {
    while (running) {
      await new Promise((r) => setImmediate(r));
      if (q.length === 0) continue;
      q.sort((a, b) => a.at - b.at);
      const x = q.shift()!;
      t = Math.max(t, x.at);
      x.go();
    }
  };
  void pump();
  return { now: () => t, sleep: (ms: number) => new Promise<void>((r) => q.push({ at: t + ms, go: r })), stop: () => { running = false; } };
}

async function run(opts: { kisMs: number; dayNo?: number; fail?: Set<string>; dbFail?: boolean; readFail?: string; store?: Map<string, ArchiveBlob> }) {
  const c = clock((20000 + (opts.dayNo ?? 0)) * 86_400_000);
  const store = opts.store ?? new Map<string, ArchiveBlob>();
  const status = await runInvestorFlowCollect(codes, {
    now: c.now, sleep: c.sleep,
    fetchTrend: async (code) => {
      await c.sleep(opts.kisMs);
      if (opts.fail?.has(code)) throw new Error("KIS 오류");
      return [day("2026-11-13", 9), day("2026-12-24", 9)];
    },
    readArchive: async (code) => {
      if (opts.readFail === code) throw new Error("Redis 오류");
      return store.get(code) ?? null;
    },
    saveArchive: async (b) => { store.set(b.symbol, b); },
    loadBackfill: async () => {
      if (opts.dbFail) throw new Error("DB 오류");
      return [day("2026-03-19", 5), day("2026-11-12", 5)];
    },
  });
  c.stop();
  return { status, store };
}

async function main() {
  // 1. 합치기 우선순위: 새 응답 > 저장분 > 보충분
  const m = mergeArchive([day("2026-01-02", 1), day("2026-01-03", 1)], [day("2026-01-03", 2)], [day("2026-01-01", 3), day("2026-01-02", 3)]);
  assert.deepEqual(m.entries.map((e) => [e.date, e.foreignShares]), [["2026-01-01", 3], ["2026-01-02", 1], ["2026-01-03", 2]]);
  assert.deepEqual([m.added, m.updated, m.backfilled], [0, 1, 1]);

  // 2. 채울지 판단
  const blob = (e: ArchiveEntry[], b?: string): ArchiveBlob => ({ symbol: "000000", entries: e, updatedAt: "", backfilledAt: b });
  assert.equal(needsBackfill(null, [day("2026-12-24")]), true);
  assert.equal(needsBackfill(blob([day("2026-12-23")]), [day("2026-11-13")]), true);
  assert.equal(needsBackfill(blob([day("2026-12-23")], "x"), [day("2026-11-13"), day("2026-12-24")]), false);
  assert.equal(needsBackfill(blob([day("2026-09-01")], "x"), [day("2026-11-13")]), true);

  // 3. 단위: 백만원 → 원
  const r = detailRowToArchive({ date: "2026-03-19", close: 6100, foreign_qty: -205801, foreign_amt: -1245, institution_qty: 0, institution_amt: 0, individual_qty: 0, individual_amt: 0 });
  assert.equal(r.foreignValue, -1_245_000_000);

  // 4. 보통 속도: 500종목 전부, 빈 날도 채움
  const a = await run({ kisMs: 700 });
  assert.equal(a.status.successCount, 500);
  assert.equal(a.status.skippedByTime, 0);
  assert.equal(a.status.backfilledRowsTotal, 1000);
  assert.ok(a.status.durationMs < 250_000);
  assert.deepEqual(a.store.get("000499")!.entries.map((e) => e.date), ["2026-03-19", "2026-11-12", "2026-11-13", "2026-12-24"]);

  // 5. 두 번째 실행에서는 다시 채우지 않고 과거도 그대로
  const a2 = await run({ kisMs: 100, store: a.store });
  assert.equal(a2.status.backfilledRowsTotal, 0);
  assert.equal(a2.store.get("000499")!.entries.length, 4);

  // 6. 아주 느린 날: 300초 전에 스스로 끝내고 못 한 수를 남기며, 다음 날은 다른 종목부터
  const s1 = await run({ kisMs: 5000 });
  assert.ok(s1.status.skippedByTime > 0 && s1.status.durationMs < 290_000);
  assert.equal(s1.status.successCount + s1.status.skippedByTime, 500);
  const s2 = await run({ kisMs: 5000, dayNo: 1 });
  assert.notDeepEqual([...s1.store.keys()].sort(), [...s2.store.keys()].sort());

  // 7. KIS 실패·DB 실패·저장분 읽기 실패
  const f = await run({ kisMs: 100, fail: new Set(["000003"]) });
  assert.deepEqual([f.status.successCount, f.status.failureCount], [499, 1]);
  const d = await run({ kisMs: 100, dbFail: true });
  assert.equal(d.status.backfillFailureCount, 500);
  assert.equal(d.store.get("000001")!.entries.length, 2);
  assert.equal(d.store.get("000001")!.backfilledAt, undefined);
  const old = new Map([["000007", blob([day("2026-03-19")], "x")]]);
  const rf = await run({ kisMs: 100, readFail: "000007", store: old });
  assert.equal(rf.store.get("000007")!.entries.length, 1); // 읽지 못하면 덮어쓰지 않는다
  assert.equal(rf.status.failureCount, 1);

  console.log("모두 통과");
}
void main();
