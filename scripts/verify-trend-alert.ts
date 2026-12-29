/** 추세선 알림 규칙 점검: npx tsx scripts/verify-trend-alert.ts (네트워크·Redis 를 쓰지 않는다) */
import assert from "node:assert/strict";
process.env.UPSTASH_REDIS_REST_URL ??= "https://example.invalid";
process.env.UPSTASH_REDIS_REST_TOKEN ??= "x";

async function main() {
  const { messages, pickHits } = await import("../lib/trend-alert");
  type Row = Parameters<typeof pickHits>[0][number];
  type Day = Parameters<typeof pickHits>[1][string][number];
  type State = Parameters<typeof pickHits>[2];
  const row = (s: string, o: { us?: boolean; turn?: number; hold?: boolean } = {}): Row =>
    [s, s, o.us ? "US" : "KOSPI", 10000, "2026-12-29", null, o.hold ? "mismatch" : null, 12000, 10000, "low", "", 15000, o.turn ?? 1, 0.1, 9, 4] as Row;
  const d = (n: number) => `2026-12-${String(n).padStart(2, "0")}`;
  /** 앞 종가, 저가, 종가 (선 = 10,000 이 기본) */
  const day = (n: number, before: number, low: number, close: number, o: { line?: number; up?: 0 | 1; final?: 0 | 1; open?: number } = {}): Day => [d(n), o.open ?? before, low, close, before, o.line ?? 10000, o.up ?? 1, o.final ?? 1];
  const A: State = { s: { X: "A" + d(1) }, sent: {} };
  const run = (days: Day[], state: State = A) => pickHits([row("X")], { X: days }, state);
  const n = (days: Day[], state: State = A) => run(days, state).hits.map((h) => h.day[0].slice(8)).join() || "-";

  assert.equal(n([day(2, 10300, 9980, 10250)]), "02", "저가가 닿고 종가는 회복");
  assert.equal(n([day(2, 10600, 10050, 10200)]), "-", "가까이만 가면 알리지 않음");
  assert.equal(n([day(2, 10300, 10000, 10100)]), "02", "딱 닿아도 알림");
  assert.equal(n([day(2, 10400, 9600, 9750, { open: 9700 })]), "02", "시가부터 아래");
  assert.equal(n([day(2, 10300, 9980, 10250), day(3, 10250, 10200, 10800), day(4, 10800, 9990, 10100)]), "02", "10% 안에서 오르내리면 한 번만");
  assert.equal(n([day(2, 10300, 9980, 10250), day(3, 10250, 10200, 11050), day(4, 11050, 9990, 10100)]), "02,04", "10% 넘게 올랐다 오면 다시");
  assert.equal(n([day(2, 10300, 10250, 10300, { line: 10400 }), day(3, 10300, 10250, 10300, { line: 10400 })]), "-", "선이 새로 그어져 위로 올라간 것은 닿은 것이 아님");
  assert.equal(n([day(2, 9000, 8900, 9000), day(3, 9000, 8900, 9500)], null), "-", "처음 볼 때 이미 아래");
  assert.equal(n([day(2, 10300, 10200, 10300), day(3, 10300, 9900, 10000, { final: 0 })], null), "-", "처음 보는 종목은 기억만");
  assert.equal(n([day(2, 9500, 9400, 11200), day(3, 11200, 9900, 10000)], { s: { X: "N" + d(1) }, sent: {} }), "03", "아래에 있다가 10% 위로 회복한 뒤부터 셈");
  const fall = run([day(2, 10300, 9980, 10250, { up: 0 })]);
  assert.ok(fall.hits.length === 0 && fall.falling.kr === 1, "내려가는 선은 수만");
  assert.equal(n([day(2, 10300, 9980, 10250), day(3, 10250, 10200, 10300), day(4, 10300, 10200, 10300)]), "02", "사흘 빠져도 그사이 닿은 날을 날짜와 함께");

  const again = run([day(2, 10300, 9980, 10250, { final: 0 })]);
  assert.equal(again.hits.length, 1);
  assert.equal(n([day(2, 10300, 9980, 10250, { final: 0 })], again.next), "-", "같은 날을 두 번 돌려도 한 번");
  assert.equal(n([day(2, 10300, 9980, 10250), day(3, 10250, 9900, 10100, { final: 0 })], again.next), "-", "확정된 뒤에도 다시 보내지 않음");
  const fix = run([day(2, 10300, 10020, 10250)], again.next);
  assert.ok(fix.undone.length === 1 && fix.hits.length === 0 && fix.next.s.X === "A" + d(2), "확정값에서 안 닿았으면 정정하고 다시 기다림");
  const none = run([day(2, 10300, 10020, 10250, { final: 0 })]);
  assert.equal(n([day(2, 10300, 9990, 10250)], none.next), "02", "확정값에서 닿은 것으로 바뀌면 그때 알림");
  assert.equal(none.next.s.X, "A" + d(1), "잠정값으로는 기억을 옮기지 않음");
  assert.deepEqual(pickHits([row("X", { hold: true })], { X: [day(2, 10300, 9000, 9000)] }, A).next.s, A!.s, "보류 종목은 기억만");
  assert.equal(n([day(20, 10300, 9980, 10250), day(21, 10250, 9900, 10100)]), "-", "오래 보류됐다 돌아오면 기억만 새로");
  // 분할 50:1: 값은 매번 같은 눈금으로 다시 계산해 오므로 기억에 가격이 없다
  assert.equal(n([[d(2), 206, 199.6, 205, 206, 200, 1, 1]]), "02", "분할 뒤의 눈금");

  const rows = [...Array.from({ length: 40 }, (_, i) => row(`종목${i}`, { turn: i })), row("US1", { us: true })];
  const days = Object.fromEntries(rows.map((r) => [r[0], [day(29, 10300, 9980, 10250, { final: 0 })]]));
  const r = pickHits(rows, days, { s: Object.fromEntries(rows.map((x) => [x[0], "A" + d(28)])), sent: {} });
  const meta = { krDate: d(29), usDate: d(29) } as Parameters<typeof messages>[0];
  const m = messages(meta, r).map((t) => t.text);
  assert.equal(m.length, 2);
  assert.ok(m[0].includes("■ 종목39\n") && !m[0].includes("■ 종목3\n") && m[0].includes("그 밖에 25개") && m.every((t) => t.length < 4000 && !/\bAI\b/i.test(t)), String(m[0].length));
  assert.ok(messages(meta, { ...fix, hits: [] })[0].text.includes("정정"));
  assert.deepEqual(messages(meta, { hits: [], undone: [], falling: { kr: 3, us: 0 } }), [], "없으면 보내지 않음");
  console.log(`${m[0].split("\n").slice(0, 8).join("\n")}\n...\n${m[1]}\n\n모두 통과`);
}
main();
