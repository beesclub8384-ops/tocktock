/**
 * 관측소 1층 결론 시험 (업그레이드 2B단계)
 *   실행: npx tsx scripts/test-observatory-conclusion.ts
 * 운영 Redis 를 쓰지 않는다. 가짜 저장소·난수 자료는 scripts/test-observatory-reasons.ts 와 같다.
 */
import http from "node:http";
import assert from "node:assert/strict";

type Json = unknown;
const store = new Map<string, Json>();
const broken = new Set<string>();
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    // Upstash REST: 명령 하나면 ["get", key], 묶음이면 [["get", key], …] (자동 묶음 전송)
    const parsed = JSON.parse(body) as string[] | string[][];
    const answer = ([cmd, key]: string[]) => {
      if (broken.has(key)) return { error: "시험용 읽기 오류" };
      const v = cmd.toLowerCase() === "get" ? store.get(key) : undefined;
      return { result: v === undefined ? null : Buffer.from(JSON.stringify(v)).toString("base64") };
    };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(Array.isArray(parsed[0]) ? (parsed as string[][]).map(answer) : answer(parsed as string[])));
  });
});

let seed = 1;
const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
const END = Date.UTC(2026, 11, 23);
const day = (back: number) => new Date(END - back * 864e5).toISOString().slice(0, 10);
const quarter = (back: number) => {
  const i = 2026 * 4 + 2 - back;
  return `${Math.floor(i / 4)}Q${(i % 4) + 1}`;
};
const month = (back: number) => {
  const i = 2026 * 12 + 10 - back;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
};
const seq = <T,>(n: number, f: (back: number) => T): T[] => Array.from({ length: n }, (_, i) => f(n - 1 - i));
const businessDays = (n: number): string[] => {
  const out: string[] = [];
  for (let b = 0; out.length < n; b++) {
    const w = new Date(END - b * 864e5).getUTCDay();
    if (w !== 0 && w !== 6) out.unshift(day(b));
  }
  return out;
};

/** 난수 자료 한 벌. stress 가 크면 신호가 켜지기 쉽다 */
function world(stress: number) {
  const s = () => stress * rnd();
  const kick = (back: number, size: number) => (back < 3 ? size * s() : 0);
  const bd = businessDays(900);
  let y = 4;
  const w: Record<string, Json> = {
    "observatory:rrp": seq(60, (b) => ({ date: day(b), balanceBillions: 400 * rnd() + (stress ? 0 : 150) })),
    "observatory:reserves": seq(60, (b) => ({ date: day(b * 7), balanceBillions: stress ? 1800 + 1500 * rnd() : 3000 + 100 * rnd() })),
    "observatory:sofr-iorb": bd.slice(-60).map((date) => {
      const bp = stress ? Math.round(14 * gauss() * rnd()) : -5 - Math.round(3 * rnd());
      return { date, sofr: 4 + bp / 100, iorb: 4, spreadBp: bp };
    }),
    "observatory:srf": bd.slice(-60).map((date) => ({ date, usageBillions: stress && rnd() < 0.2 ? 3 * rnd() : 0.001 })),
    "observatory:discount-window": seq(60, (b) => ({ date: day(b * 7), balanceBillions: stress ? 70 * rnd() ** 3 + 1 : 5 + 0.1 * rnd() })),
    "observatory:unrealized-losses": {
      series: seq(60, (b) => ({ quarter: quarter(b), quarterEnd: "2026-09-30", afsBillions: -1, htmBillions: -1, ghostBillions: 2, equityBillions: 10, ratioPct: stress ? 28 * rnd() : 5 })),
      meta: null,
    },
    "observatory:fhlb": seq(60, (b) => ({ quarter: quarter(b), advancesBillions: 700, qoqChangePct: stress ? 45 * rnd() - 5 : 1 })),
    "observatory:deposit-flight-weekly": seq(60, (b) => ({ date: day(b * 7), smallBillions: 1, largeBillions: 2, smallSharePct: 33, weeklyChangePp: stress ? 0.4 - 1.4 * rnd() : 0.01 })),
    "observatory:deposit-flight-quarterly": seq(60, (b) => ({ quarter: quarter(b), domesticDepositsBillions: 1, insuredDepositsBillions: 1, uninsuredSharePct: stress ? 40 + 7 * rnd() : 40 })),
    "observatory:cre-delinquency": seq(60, (b) => ({ quarter: quarter(b), top100Pct: 1, otherPct: 1, allBanksPct: 1, gapPp: 0 })),
    "observatory:cre-concentration": {
      delinquency: seq(60, (b) => ({ quarter: quarter(b), investorNoncurrentPct: stress ? 3 * rnd() : 1, ownerOccupiedNoncurrentPct: 1, yoyChangePp: stress ? 1.4 * rnd() - 0.4 : 0 })),
      concentration: seq(60, (b) => ({ quarter: quarter(b), byBucket: { "Assets $1 Billion - $10 Billion": stress ? 26 + 11 * rnd() : 25 } })),
      buckets: ["Assets $1 Billion - $10 Billion"],
    },
    "observatory:basis-trade": seq(300, (b) => ({ date: day(b * 7 + 1), netShortContracts: 1, notionalBillions: 800 + 40 * gauss() - kick(b, 400), openInterest: 1, netShortPctOfOi: 30 })),
    "observatory:nbfi-loans": seq(400, (b) => ({ date: day(b * 7), loansBillions: 1000 * Math.exp((400 - b) * 0.002) + 20 * gauss() + kick(b, 400), totalLoansBillions: 14000 })),
    "observatory:scoos-hedge-fund": seq(62, (b) => ({ quarter: quarter(b), netPct: 10 * gauss() + kick(b, 40) })),
    "observatory:treasury-auctions": seq(400, (b) => ({ date: day(b * 9 + 1), cusip: `X${b}`, termYears: [2, 5, 10][b % 3], reopening: false, bidToCover: 2.5 + 0.1 * gauss() - kick(b, 1), dealerSharePct: 15 + 2 * gauss() + kick(b, 20) })),
    "observatory:rate-vol-dgs10": bd.map((date, i) => ({ date, yieldPct: (y += (0.05 + (i > 880 ? 0.15 * s() : 0)) * gauss()) })),
    "observatory:tic-foreign-holdings": seq(120, (b) => ({ month: month(b), totalBillions: 9000 + 100 * gauss() - kick(b, 1500) })),
    "observatory:gz-spread": seq(200, (b) => ({ month: month(b), spreadPct: 2 + 0.3 * gauss() + kick(b, 3) })),
    "observatory:business-chargeoffs": seq(100, (b) => ({ quarter: quarter(b), ratePct: 0.6 + 0.1 * gauss() + kick(b, 1.5) })),
    "observatory:dealer-treasury-positions": seq(300, (b) => ({ date: day(b * 7), netBillions: 400 + 10 * gauss() + kick(b, 150) })),
    "observatory:bigtech-capex": seq(60, (b) => ({ quarter: quarter(b), byCompany: {}, totalBillions: 100 * Math.exp((60 - b) * 0.03) + 5 * gauss() + kick(b, 300) })),
  };
  return w;
}


async function main() {
  await new Promise<void>((r) => server.listen(0, r));
  process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.UPSTASH_REDIS_REST_TOKEN = "test";
  process.env.VERCEL_ENV = "production";
  const { loadSnapshots } = await import("../app/observatory/snapshots");
  const { ConclusionBox, loadStatusLog } = await import("../app/observatory/conclusion");
  const { allIndicatorKeys } = await import("../lib/observatory-catalog");
  const C = await import("../lib/observatory-conclusion");
  const L = await import("../lib/observatory-layers");
  const { nextStatusLog, STATUS_LOG_KEY } = await import("../lib/observatory-status-log");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  console.error = () => {};
  const keys = allIndicatorKeys();
  const NOW = Date.parse("2026-12-28T15:00:00Z"); // 월요일 수집 뒤
  const put = (w: Record<string, Json>) => {
    store.clear();
    broken.clear();
    for (const [k, v] of Object.entries(w)) store.set(k, v);
  };
  const html = (s: Awaited<ReturnType<typeof loadSnapshots>>, log: Parameters<typeof C.recentChanges>[0], now = NOW) =>
    renderToStaticMarkup(createElement(ConclusionBox, { snapshots: s, log, now, runHadErrors: false })).replace(/<[^>]+>/g, " ");

  // 1. 켜진 갈래가 빠짐없이 한 번씩, 첫 문장 = 두 층 상태
  const seen = new Set<string>();
  const ids = new Set<string>();
  for (let n = 0; n < 150; n++) {
    put(world(n % 5 === 0 ? 0 : 1));
    const snaps = await loadSnapshots(undefined, { since: true });
    const c = C.buildConclusion(keys, snaps, null, NOW);
    const fired: string[] = [];
    for (const k of keys)
      for (const x of snaps[k]!.components!) {
        ids.add(`${k}/${x.id}`);
        if (x.status === "caution" || x.status === "warning") fired.push(`${k}/${x.id}:${x.status}`);
      }
    assert.deepEqual([...c.recent, ...c.long, ...c.unsure].map((i) => `${i.id}:${i.level}`).sort(), fired.sort());
    for (const h of c.headlines) {
      const st = L.layerState(h.layer, keys, snaps, (k) => k);
      assert.equal(h.status, st.status);
      assert.ok(h.text.includes(st.label), h.text);
      assert.equal(h.text.includes("적어도"), st.kind === "fired" && st.unknown.length > 0, h.text);
      seen.add(`${h.layer}/${h.status}`);
    }
    const t = html(snaps, null);
    assert.doesNotMatch(t, /NaN|undefined|null|Infinity|\[object/, t);
    assert.doesNotMatch(t, /\d+개 중|안전합니다/, t);
  }
  for (const id of ids) assert.ok(C.PLAIN[id], `${id} 쉬운 말 없음`);
  for (const id of Object.keys(C.PLAIN)) assert.ok(ids.has(id), `${id} 는 없는 갈래`);
  for (const p of Object.values(C.PLAIN)) for (const w of p.why) assert.match(w, /니다\)?\.$/);
  console.log(`1. 난수 자료 150벌: 켜진 갈래가 빠짐·중복 없이 나옴, 첫 문장 = 두 층 상태 (${[...seen].sort().join(", ")})`);

  // 2. 오래 켜진 것 나누기
  assert.equal(C.labelEnd("2026Q3"), Date.UTC(2026, 8, 30));
  assert.equal(C.labelEnd("2026-02"), Date.UTC(2026, 1, 28));
  assert.equal(C.labelEnd("2026-12-18"), Date.UTC(2026, 11, 18));
  const snap = (firedFrom: string) => ({
    rrp: { status: "warning" as const, components: [{ id: "balance", label: "", status: "warning" as const, missing: false, reason: "x" }], since: { balance: { from: firedFrom, firedFrom, fromOpen: false, firedOpen: false, latest: "2026-12-24" } } },
  });
  const split = (d: string) => C.buildConclusion(["rrp"], snap(d), null, NOW).long.length;
  assert.equal(split("2026-01-02"), 1);
  assert.equal(split("2026-06-27"), 1);
  assert.equal(split("2026-06-28"), 0);
  assert.equal(C.ageOf(null, NOW), "unsure");
  const si = (firedFrom: string, firedOpen: boolean) => ({ from: firedFrom, firedFrom, fromOpen: firedOpen, firedOpen, latest: "2026-12-24" });
  assert.equal(C.ageOf(si("2026-10-07", true), NOW), "unsure"); // 그 앞을 모르면 "최근" 이라고 하지 않는다
  assert.equal(C.ageOf(si("2026-10-07", false), NOW), "recent");
  assert.equal(C.ageOf(si("2025-10-07", true), NOW), "long");
  assert.equal(C.ageOf(si("2026-02-28", false), Date.parse("2026-08-31T00:00:00Z")), "recent");

  // 3. 최근 변화: 못 읽음 / 모으는 중 / 멈춤 / 변화 없음 / 변화 있음
  type S = "normal" | "caution" | "warning" | null;
  const obs = (s: S) => ({ srf: { status: s, components: [{ id: "usage", label: "", status: s, missing: false, reason: null }] } });
  const at = (iso: string) => Date.parse(iso);
  assert.equal(C.recentChanges(null, NOW).kind, "unreadable");
  let log = nextStatusLog(null, obs("caution"), "2026-12-28T13:03:46Z");
  let v = C.recentChanges(log, NOW);
  assert.equal(v.kind, "collecting");
  assert.match(v.text, /12월 28일 시작.*바뀐 판정은 없습니다/);
  assert.equal(C.recentChanges(log, at("2026-12-29T13:30:00Z")).kind, "collecting"); // 화요일 수집이 도는 중
  assert.equal(C.recentChanges(log, at("2026-12-29T14:31:00Z")).kind, "stalled"); // 화요일 수집이 안 옴
  log = nextStatusLog(log, obs("normal"), "2026-12-29T13:05:00Z");
  v = C.recentChanges(log, at("2026-12-29T15:00:00Z"));
  assert.deepEqual(v.changes.map((x) => [x.text, x.worse]), [["12월 29일 확인 — 담보를 맡기고 연준에서 돈을 빌리는 창구(SRF): 주의 → 정상", false]]);
  log = { ...log, checkedAt: "2027-01-08T13:05:00Z" };
  assert.equal(C.recentChanges(log, at("2027-01-10T12:00:00Z")).kind, "ready"); // 일요일 — 금요일 점검이 마지막
  assert.match(C.recentChanges(log, at("2027-01-10T12:00:00Z")).text, /바뀐 판정이 없습니다/);
  v = C.recentChanges(log, at("2027-01-12T00:00:00Z")); // 월요일 수집이 빠짐
  assert.equal(v.kind, "stalled");
  assert.doesNotMatch(v.text, /바뀐 판정이 없습니다/);
  assert.equal(C.kstDay("2026-12-28T16:00:00Z"), "12월 29일");

  // 3-1. 늦은 자료·못 읽은 자료가 있으면 "없다" 를 한정하고, 화면과 기록이 다르면 밝힌다
  assert.match(C.recentChanges(log, at("2027-01-10T12:00:00Z"), true).text, /^새 자료를 확인한 지표에서는 .*바뀐 판정이 없습니다/);
  put(world(0));
  const old = (store.get("observatory:srf") as { date: string }[]).slice(0, 30);
  store.set("observatory:srf", old);
  const late = await loadSnapshots(undefined, { since: true });
  const lateLog = { ...log, baselineAt: "2026-12-01T13:00:00Z", checkedAt: "2026-12-28T13:05:00Z", current: { "srf/usage": "warning" as const }, changes: [] };
  const lateText = html(late, lateLog);
  assert.match(lateText, /새 자료가 늦은 지표가 있습니다:\s+[^.]*SRF/);
  assert.match(lateText, /새 자료를 확인한 지표에서는 최근 7일 동안 바뀐 판정이 없습니다/);
  assert.match(lateText, /마지막 점검 뒤 달라진 판정: 담보를 맡기고 연준에서 돈을 빌리는 창구\(SRF\): 경보 → 정상/);

  // 4. 기록 읽기 실패·형식 다름 → null, 자료 읽기 실패 → "없다" 고 말하지 않는다
  put(world(0));
  assert.equal(await loadStatusLog(), null);
  store.set(STATUS_LOG_KEY, { oops: 1 });
  assert.equal(await loadStatusLog(), null);
  store.set(STATUS_LOG_KEY, { ...log, checkedAt: undefined });
  assert.equal(await loadStatusLog(), null, "점검 시각이 없는 기록");
  store.set(STATUS_LOG_KEY, log);
  assert.equal((await loadStatusLog())!.changes.length, log.changes.length);
  broken.add(STATUS_LOG_KEY);
  assert.equal(await loadStatusLog(), null);
  store.clear();
  broken.clear();
  const none = html(await loadSnapshots(undefined, { since: true }), null);
  assert.match(none, /지금 돈이 막혔는지는 자료를 다 읽지 못해 말할 수 없습니다\(압박: 확인 불가\)/);
  assert.match(none, /자료를 다 읽지 못한 지표: 역레포/);
  assert.doesNotMatch(none, /켜져 있지 않습니다|바뀐 판정이 없습니다/);
  console.log("2~4. 오래된 신호 나누기 · 최근 변화 5가지 상태 · 읽기 실패 통과");
  console.log("\n모두 통과");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.log("실패:", e.stack ?? e);
    process.exit(1);
  });
