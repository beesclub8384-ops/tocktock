/** 추세선 알림 규칙 점검: npx tsx scripts/verify-trend-alert.ts (네트워크·Redis 를 쓰지 않는다) */
import assert from "node:assert/strict";
process.env.UPSTASH_REDIS_REST_URL ??= "https://example.invalid";
process.env.UPSTASH_REDIS_REST_TOKEN ??= "x";

async function main() {
  const { messages, pickHits } = await import("../lib/trend-alert");
  type List = Parameters<typeof pickHits>[0];
  type Row = List["rows"][number];
  const row = (s: string, price: number, o: { lower?: number; low?: number | null; slope?: number; us?: boolean; date?: string; turn?: number } = {}): Row =>
    [s, s, o.us ? "US" : "KOSPI", price, o.date ?? "2026-12-24", null, null, o.lower ?? 100, o.low === undefined ? 70 : o.low, "in", "", 120, o.turn ?? 1, o.slope ?? 0.1, 9, 4] as Row;
  const list = (...rows: Row[]) => ({ meta: { v: 2, updatedAt: "2026-12-24T09:00:00Z", krDate: "2026-12-24", usDate: "2026-12-24" }, rows }) as unknown as List;
  const run = (prices: number[], o: Parameters<typeof row>[2] = {}) => {
    let state = {};
    return prices.map((p) => {
      const r = pickHits(list(row("A", p, o)), state);
      state = r.next;
      return r.hits.map((h) => h.line).join() || "-";
    });
  };
  assert.deepEqual(run([120, 110, 104, 103, 106, 104]), ["-", "-", "lower", "-", "-", "-"], "가까워지면 한 번만");
  assert.deepEqual(run([120, 104, 111, 104]), ["-", "lower", "-", "lower"], "10% 넘게 올랐다 오면 다시");
  assert.deepEqual(run([120, 90]), ["-", "lower"], "하루에 뚫고 내려가도 알림");
  assert.deepEqual(run([90, 92]), ["-", "-"], "처음부터 한참 아래면 알리지 않음");
  assert.deepEqual(run([90, 98, 104, 111, 104]), ["-", "-", "-", "-", "lower"], "아래에서 올라오는 것은 알리지 않음");
  assert.deepEqual(run([120, 104, 80, 73, 71]), ["-", "lower", "-", "low", "-"], "하단선 뒤에 저점선도 따로");
  assert.deepEqual(run([120, 72]), ["-", "low"], "두 선에 함께 걸리면 저점선으로 한 번");
  assert.deepEqual(run([104]), ["lower"], "처음 보는데 선 근처면 알림");
  assert.deepEqual(run([120, 104], { slope: -0.1 }), ["-", "-"], "내려가는 선은 알리지 않음");
  assert.equal(pickHits(list(row("A", 104, { slope: -0.1 })), { A: "AA120" }).falling.kr, 1);
  assert.deepEqual(run([120, 104], { low: null }), ["-", "lower"], "저점선이 없어도 됨");
  const stale = pickHits(list(row("A", 104, { date: "2026-12-20" })), { A: "AA120" });
  assert.ok(stale.hits.length === 0 && stale.next.A === "AA120", "앞선 날 값은 판단하지 않고 기억만 남김");
  const jump = pickHits(list(row("A", 120, { lower: 170, low: null })), { A: "A-120" });
  assert.ok(jump.hits.length === 0 && jump.next.A === "N-120", "선만 크게 올라가 한참 아래가 된 것은 알리지 않음");
  assert.equal(pickHits(list(row("A", 120, { lower: 116, low: null })), { A: "A-121" }).hits[0].moved, true, "선이 바뀌어 가까워지면 표시");
  assert.equal(pickHits(list(row("A", 120, { lower: 116, low: null })), { A: "A-130" }).hits[0].moved, false);
  const many = list(...Array.from({ length: 40 }, (_, i) => row(`종목${i}`, 104, { turn: i })), row("US1", 71, { us: true }));
  const r = pickHits(many, {});
  const m = messages(many, r.hits, r.falling).map((t) => t.text);
  assert.equal(m.length, 2);
  assert.ok(m[0].includes("종목39 ") && !m[0].includes("종목3 ") && m[0].includes("그 밖에 25개") && m.every((t) => t.length < 4000));
  assert.deepEqual(messages(many, [], r.falling), [], "없으면 보내지 않음");
  console.log(`${m[0].split("\n").slice(0, 5).join("\n")}\n...\n${m[1]}\n\n모두 통과`);
}
main();
