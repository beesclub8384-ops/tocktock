/**
 * 관측소 판정 이유·결측 막기 시험 (업그레이드 1단계, 결정 로그 26장)
 *   실행: npx tsx scripts/test-observatory-reasons.ts
 *
 * 운영 Redis 를 쓰지 않는다. 이 스크립트가 띄우는 가짜 저장소에 지어낸 자료를 넣고, 화면이 쓰는 함수
 * (loadSnapshots · summarizeSection)를 그대로 불러 본다. 자료는 시험용 난수이고 실제 값이 아니다
 * ("실제 사례" 라고 적은 것만 2026-12-26 화면 값).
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
  const { port } = server.address() as { port: number };
  process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${port}`;
  process.env.UPSTASH_REDIS_REST_TOKEN = "test";
  process.env.VERCEL_ENV = "production"; // 덮개 키 없이 가짜 저장소를 바로 읽는다
  const C = await import("../lib/observatory-constants");
  const { loadSnapshots } = await import("../app/observatory/snapshots");
  const { summarizeSection, sectionState } = await import("../app/observatory/summaries");
  const { OBSERVATORY_SECTIONS, allIndicatorKeys, worstStatus } = await import("../lib/observatory-catalog");
  const { nextStatusLog } = await import("../lib/observatory-status-log");
  const R = await import("../lib/observatory-reasons");
  type Key = ReturnType<typeof allIndicatorKeys>[number];
  type S = "normal" | "caution" | "warning" | null;
  const realError = console.error;
  console.error = () => {}; // 일부러 낸 읽기 오류 로그는 숨긴다

  /** 판정 함수를 직접 부른 결과 — 화면에 나온 상태는 이것과 같아야 한다 */
  const direct = (w: Record<string, Json>): Record<Key, S> => {
    const g = <T,>(k: string) => w[`observatory:${k}`] as T[];
    const cre = w["observatory:cre-concentration"] as { delinquency: never[]; concentration: never[] };
    const auctions = C.withAuctionSurprises(g("treasury-auctions"));
    return {
      rrp: C.evaluateRrp(g("rrp")).status,
      reserves: C.evaluateReserves(g("reserves")).status,
      "sofr-iorb": C.evaluateSofrIorb(g("sofr-iorb")).status,
      srf: C.evaluateSrf(g("srf")).status,
      "discount-window": C.evaluateDiscountWindow(g("discount-window")).status,
      "unrealized-losses": C.evaluateUnrealizedLosses((w["observatory:unrealized-losses"] as { series: never[] }).series).status,
      fhlb: C.evaluateFhlb(g("fhlb")).status,
      "deposit-flight": C.evaluateDepositFlight(g("deposit-flight-weekly"), g("deposit-flight-quarterly")).status,
      cre: C.evaluateCre(cre.delinquency, g("cre-delinquency"), cre.concentration).status,
      "basis-trade": C.evaluateBasisTrade(C.withChanges(g("basis-trade"))).status,
      "nbfi-loans": C.evaluateNbfiLoans(C.withNbfiChanges(g("nbfi-loans"))).status,
      "scoos-hedge-fund": C.evaluateScoos(g("scoos-hedge-fund")).status,
      "auction-bid-to-cover": C.evaluateAuction(auctions, "btc").status,
      "auction-dealer-share": C.evaluateAuction(auctions, "pd").status,
      "rate-volatility": C.evaluateRateVol(C.withRateVol(g("rate-vol-dgs10"))).status,
      "foreign-holdings": C.evaluateTic(C.withTicChanges(g("tic-foreign-holdings"))).status,
      "dealer-treasury-positions": C.evaluateDealer(C.withDealerChanges(g("dealer-treasury-positions"))).status,
      "gz-spread": C.evaluateGz(g("gz-spread")).status,
      "business-chargeoffs": C.evaluateChargeOff(g("business-chargeoffs")).status,
      "ai-capex": C.evaluateCapex(C.withCapexChanges(g("bigtech-capex"))).status,
    };
  };
  const put = (w: Record<string, Json>) => {
    store.clear();
    broken.clear();
    for (const [k, v] of Object.entries(w)) store.set(k, v);
  };
  const BAD = /NaN|undefined|null|Infinity|\[object/;
  const keys = allIndicatorKeys();

  // 1. 자료가 온전하면 화면 상태 = 판정 함수, 이유는 켜졌을 때만, 갈래의 최악 = 최종
  const seen: Record<string, Set<string>> = {};
  const samples: Record<string, string> = {};
  for (let n = 0; n < 150; n++) {
    const w = world(n % 4 === 0 ? 0 : 1);
    put(w);
    const expect = direct(w);
    const snaps = await loadSnapshots();
    for (const k of keys) {
      const s = snaps[k]!;
      assert.equal(s.status, expect[k], `${k}: 화면 ${s.status} ≠ 판정 ${expect[k]}`);
      assert.deepEqual(s.missing, [], `${k}: 결측이 없는데 표시됨`);
      const fired = s.status === "caution" || s.status === "warning";
      assert.equal(s.reasons!.length > 0, fired, `${k}: 상태 ${s.status}, 이유 ${s.reasons!.length}개`);
      if (s.components!.length > 1) assert.equal(worstStatus(s.components!.map((c) => c.status)), s.status, k);
      for (const r of s.reasons!) assert.doesNotMatch(r.text, BAD, `${k}: ${r.text}`);
      (seen[k] ??= new Set()).add(String(s.status));
      if (fired) samples[`${k}/${s.status}`] ??= s.reasons![0].text;
    }
    for (const sec of OBSERVATORY_SECTIONS) {
      const ks = sec.indicators.map((i) => i.key);
      const sum = summarizeSection(sec.id, snaps)!;
      const worst = worstStatus(ks.map((k) => snaps[k]!.status));
      assert.equal(sum.status, worst, `${sec.id} 요약 색`);
      assert.equal(sectionState(ks, snaps).status, worst, `${sec.id} 배지 색`);
      assert.doesNotMatch(sum.text, BAD, sum.text);
      if (worst && worst !== "normal") assert.match(sum.text, new RegExp(`— ${worst === "warning" ? "경보" : "주의"}`));
    }
  }
  for (const k of keys) assert.ok(seen[k].has("warning") && seen[k].has("caution"), `${k}: 시험에서 주의·경보가 모두 나오지 않음 (${[...seen[k]]})`);
  console.log(`1. 온전한 자료 150벌 × 20지표: 화면 상태 = 판정 함수, 이유 불일치 0`);

  // 2. 읽기 오류 · 키 없음 · 빈 배열 · 엉뚱한 형식 → "정상" 이 하나도 나오지 않는다
  const affects: Record<string, Key[]> = {
    rrp: ["rrp"], reserves: ["reserves"], "sofr-iorb": ["sofr-iorb"], srf: ["srf"], "discount-window": ["discount-window"],
    "unrealized-losses": ["unrealized-losses"], fhlb: ["fhlb"], "deposit-flight-weekly": ["deposit-flight"],
    "deposit-flight-quarterly": ["deposit-flight"], "cre-concentration": ["cre"], "basis-trade": ["basis-trade"],
    "nbfi-loans": ["nbfi-loans"], "scoos-hedge-fund": ["scoos-hedge-fund"],
    "treasury-auctions": ["auction-bid-to-cover", "auction-dealer-share"], "rate-vol-dgs10": ["rate-volatility"],
    "tic-foreign-holdings": ["foreign-holdings"], "gz-spread": ["gz-spread"], "business-chargeoffs": ["business-chargeoffs"],
    "dealer-treasury-positions": ["dealer-treasury-positions"], "bigtech-capex": ["ai-capex"],
  };
  assert.deepEqual(new Set(Object.values(affects).flat()), new Set(keys));
  let cases = 0;
  const calm = world(0);
  const expectBlocked = async (what: string, hit: Key[]) => {
    const snaps = await loadSnapshots();
    for (const k of hit) {
      assert.notEqual(snaps[k]!.status, "normal", `${what}: ${k} 가 정상으로 나옴`);
      assert.ok(snaps[k]!.missing!.length > 0, `${what}: ${k} 에 확인 불가 표시가 없음`);
      const sec = OBSERVATORY_SECTIONS.find((s) => s.indicators.some((i) => i.key === k))!;
      const state = sectionState(sec.indicators.map((i) => i.key), snaps);
      assert.notEqual(state.status, "normal", `${what}: ${sec.id} 섹션 배지가 정상`);
      assert.doesNotMatch(summarizeSection(sec.id, snaps)!.text, /— 정상/, what);
    }
    cases++;
  };
  for (const [suffix, hit] of Object.entries(affects)) {
    const key = `observatory:${suffix}`;
    for (const mode of ["오류", "키 없음", "빈 배열", "엉뚱한 형식"]) {
      put(calm);
      if (mode === "오류") broken.add(key);
      else if (mode === "키 없음") store.delete(key);
      else store.set(key, mode === "빈 배열" ? [] : { oops: true });
      await expectBlocked(`${suffix} ${mode}`, hit);
    }
  }
  // 갈래 하나만 빠진 경우
  const last = (k: string) => structuredClone(calm[`observatory:${k}`]) as Record<string, never>[];
  const partial: [string, string, Key, (v: never) => unknown][] = [
    ["예금 주간 변화 null", "deposit-flight-weekly", "deposit-flight", () => { const a = last("deposit-flight-weekly"); (a.at(-1) as Record<string, unknown>).weeklyChangePp = null; return a; }],
    ["FHLB 증가율 null", "fhlb", "fhlb", () => { const a = last("fhlb"); (a.at(-1) as Record<string, unknown>).qoqChangePct = null; return a; }],
    ["CRE 1년 변화 null", "cre-concentration", "cre", () => { const v = structuredClone(calm["observatory:cre-concentration"]) as { delinquency: Record<string, unknown>[] }; v.delinquency.at(-1)!.yoyChangePp = null; return v; }],
    ["CRE 구간 이름 바뀜", "cre-concentration", "cre", () => { const v = structuredClone(calm["observatory:cre-concentration"]) as { concentration: Record<string, unknown>[] }; v.concentration.at(-1)!.byBucket = { "다른 이름": 35 }; return v; }],
    ["CRE 부실채권만 비어 있음", "cre-concentration", "cre", () => ({ ...(calm["observatory:cre-concentration"] as object), delinquency: [] })],
    ["무보험 비중 null", "deposit-flight-quarterly", "deposit-flight", () => { const a = last("deposit-flight-quarterly"); (a.at(-1) as Record<string, unknown>).uninsuredSharePct = null; return a; }],
    ["최근 입찰의 딜러 비중 null", "treasury-auctions", "auction-dealer-share", () => { const a = last("treasury-auctions"); (a.at(-1) as Record<string, unknown>).dealerSharePct = null; return a; }],
    ["해외 보유 1년 전 값 없음", "tic-foreign-holdings", "foreign-holdings", () => { const a = last("tic-foreign-holdings"); a.splice(a.length - 13, 1); return a; }],
    ["마지막 줄이 깨짐", "rrp", "rrp", () => [...last("rrp"), null]],
    ["CRE 집중도만 비어 있음", "cre-concentration", "cre", () => ({ ...(calm["observatory:cre-concentration"] as object), concentration: [] })],
  ];
  for (const [what, k, hit, f] of partial) {
    put(calm);
    store.set(`observatory:${k}`, f(undefined as never));
    await expectBlocked(what, [hit]);
  }
  console.log(`2. 결측 ${cases}가지(20개 저장 키 × 4 + 갈래 누락 ${partial.length}): "정상" 0건, 섹션 "정상" 0건`);

  // 2-1. 상세 API 도 같은 상태를 낸다 — 온전하면 카드와 같고, 못 읽으면 "normal" 이 없다
  const api = async (k: Key) => {
    const { GET } = (await import(`../app/api/observatory/${k}/route`)) as { GET: () => Promise<Response> };
    return (await (await GET()).json()) as { status?: S };
  };
  const collectorFetch = globalThis.fetch;
  globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) =>
    String(u).startsWith("http://127.0.0.1") ? collectorFetch(u, o) : Promise.reject(new Error("시험 중 외부 접속 막음"))) as typeof fetch;
  put(world(1));
  const cards = await loadSnapshots();
  for (const k of keys) assert.equal((await api(k)).status, cards[k]!.status, `API ${k} ≠ 카드`);
  const notNormal = async (what: string, hit: Key[]) => {
    for (const k of hit) assert.notEqual((await api(k)).status, "normal", `API ${k}: ${what} 인데 normal`);
  };
  for (const [suffix, hit] of Object.entries(affects)) {
    put(calm);
    store.delete(`observatory:${suffix}`);
    await notNormal("키 없음", hit);
  }
  for (const [what, k, hit, f] of partial) {
    put(calm);
    store.set(`observatory:${k}`, f(undefined as never));
    await notNormal(what, [hit]);
  }
  // 마지막 숫자가 비면 0 으로 읽혀 경보가 되거나 정상이 되지 않는다
  for (const [suffix, field, k] of [
    ["rrp", "balanceBillions", "rrp"], ["reserves", "balanceBillions", "reserves"], ["sofr-iorb", "spreadBp", "sofr-iorb"],
    ["srf", "usageBillions", "srf"], ["discount-window", "balanceBillions", "discount-window"],
  ] as [string, string, Key][]) {
    put(calm);
    const a = last(suffix);
    (a.at(-1) as Record<string, unknown>)[field] = null;
    store.set(`observatory:${suffix}`, a);
    assert.equal((await api(k)).status, null, `API ${k} 마지막 숫자 null`);
    assert.equal((await loadSnapshots([k]))[k]!.status, null, `카드 ${k} 마지막 숫자 null`);
  }
  console.log("2-1. 상세 API 20개: 카드와 같고, 결측에서 normal 0건");

  // 3. 확인 못 한 갈래가 있어도 이미 켜진 신호는 지우지 않는다
  put(calm);
  const dq = last("deposit-flight-quarterly");
  (dq.at(-1) as Record<string, unknown>).uninsuredSharePct = 43.17;
  store.set("observatory:deposit-flight-quarterly", dq);
  broken.add("observatory:deposit-flight-weekly");
  const kept = (await loadSnapshots(["deposit-flight"]))["deposit-flight"]!;
  assert.equal(kept.status, "caution");
  assert.equal(kept.missing!.length, 1);
  console.log("3. 주간 예금을 못 읽어도 무보험 비중 주의는 그대로");

  // 4. 실제 사례 (2026-12-26 화면 값) — 기획서의 틀린 말 5건
  put(calm);
  store.set("observatory:srf", [["2026-12-11", 0.001], ["2026-12-14", 0.002], ["2026-12-15", 0], ["2026-12-16", 0.001], ["2026-12-17", 0.001], ["2026-12-18", 1.002], ["2026-12-21", 0.002], ["2026-12-22", 0.002], ["2026-12-23", 0.001], ["2026-12-24", 0]].map(([date, usageBillions]) => ({ date, usageBillions })));
  store.set("observatory:rrp", [{ date: "2026-12-23", balanceBillions: 1.415 }, { date: "2026-12-24", balanceBillions: 0.85 }]);
  store.set("observatory:deposit-flight-weekly", [{ date: "2026-12-09", smallBillions: 5764.807, largeBillions: 12684.908, smallSharePct: 31.246, weeklyChangePp: 0.006162 }]);
  store.set("observatory:deposit-flight-quarterly", [{ quarter: "2026Q3", domesticDepositsBillions: 1, insuredDepositsBillions: 1, uninsuredSharePct: 43.174773953679754 }]);
  store.set("observatory:unrealized-losses", { series: [{ quarter: "2026Q3", quarterEnd: "2026-09-30", ratioPct: 18.924233600029755 }], meta: null });
  store.set("observatory:cre-concentration", {
    delinquency: [{ quarter: "2026Q3", investorNoncurrentPct: 1.2855443563243685, ownerOccupiedNoncurrentPct: 0.92, yoyChangePp: -0.35692083671851926 }],
    concentration: [{ quarter: "2026Q3", byBucket: { "Assets $1 Billion - $10 Billion": 34.789143169698725 } }],
    buckets: [],
  });
  // 국채 베이시스: 12-16 에 평소와 다른 보고일이 끼어 4주·8주 변화를 못 구한 상태
  const bt = seq(300, (b) => ({ date: new Date(Date.UTC(2026, 11, 8) - b * 7 * 864e5).toISOString().slice(0, 10), netShortContracts: 1, notionalBillions: 850, openInterest: 1, netShortPctOfOi: 31 }));
  store.set("observatory:basis-trade", [...bt, ...["2026-12-14", "2026-12-16", "2026-12-21"].map((date) => ({ ...bt[0], date }))]);
  const now = await loadSnapshots(undefined, { firing: "fired" });
  assert.equal(now.srf!.status, "caution");
  assert.match(now.srf!.reasons![0].text, /2026년 12월 18일 10\.02억 달러.*10억 달러 이상|10억 달러 이상.*2026년 12월 18일 10\.02억 달러/);
  assert.equal(now["deposit-flight"]!.status, "caution");
  assert.equal(now.cre!.status, "warning");
  assert.match(now.cre!.value!.main, /집중 34\.8%/);
  const banks = summarizeSection("banks", now)!;
  assert.doesNotMatch(banks.text, /빠지는 중|위험 구간|번지는/);
  assert.match(banks.text, /예금 이동은 잠잠, 무보험 예금 비중은 43\.2%\(주의\), 상업용 부동산은 부실채권 정상 · 지역은행 쏠림 34\.8%\(경보\) — 경보\(상업용 부동산\)/);
  assert.equal(now["basis-trade"]!.status, null);
  assert.ok(now["basis-trade"]!.pendingReason);
  assert.match(sectionState(["basis-trade", "nbfi-loans", "scoos-hedge-fund"], now).label, /보류 1개/);
  console.log("4. 실제 사례 통과");

  // 5. 판정 기록: 첫 실행은 기준선, 바뀔 때만 추가, 확인 불가는 변화 아님
  const obs = (status: S, missing = false) => ({ x: { status: missing ? null : status, components: [{ id: "a", label: "A", status: missing ? null : status, missing, reason: null }] } });
  let log = nextStatusLog(null, obs("normal"), "t0");
  assert.equal(log.changes.length, 0);
  log = nextStatusLog(log, obs("normal"), "t1");
  assert.equal(log.changes.length, 0);
  assert.equal(log.checkedAt, "t1");
  log = nextStatusLog(log, obs(null, true), "t2");
  assert.equal(log.changes.length, 0, "확인 불가가 변화로 기록됨");
  log = nextStatusLog(log, obs("caution"), "t3");
  assert.deepEqual(log.changes.map((c) => [c.at, c.component, c.from, c.to]), [["t3", "a", "normal", "caution"], ["t3", "overall", "normal", "caution"]]);
  log = nextStatusLog(log, obs(null), "t4");
  assert.equal(log.changes.length, 4, "판정 보류는 변화로 남아야 함");
  assert.equal(log.baselineAt, "t0");
  console.log("5. 판정 기록 통과");

  // 6. 표기: 기준을 살짝 넘은 값이 기준과 같아 보이지 않는다
  assert.equal(R.eokDollars(1.002), "10.02억 달러");
  assert.equal(R.eokDollars(0.85), "8.5억 달러");
  assert.equal(R.eokDollars(2800), "2.8조 달러");
  assert.equal(R.eokDollars(0), "0달러");
  assert.equal(R.eokDollars(0.001), "100만 달러");
  assert.equal(R.eokDollars(-90.12), "−901.2억 달러");


  // 7. 기준에 아슬아슬하게 걸친 값 — 문장 안의 두 수가 같아 보이면 안 된다 (독립 검증 지적)
  put(calm);
  const edge = async (k: string, v: Json, key: Key) => {
    store.set(`observatory:${k}`, v);
    const t = (await loadSnapshots([key]))[key]!.reasons![0].text;
    const [a, b] = [...t.matchAll(/(−?[\d,.]+)(?:조 달러|억 달러|%p|%)/g)].map((x) => x[0]);
    assert.notEqual(a, b, t);
  };
  await edge("rrp", [{ date: "2026-12-24", balanceBillions: 9.9996 }], "rrp");
  await edge("reserves", [{ date: "2026-12-23", balanceBillions: 2299.8 }], "reserves");
  await edge("discount-window", [{ date: "2026-12-23", balanceBillions: 50.0004 }], "discount-window");
  await edge("unrealized-losses", { series: [{ quarter: "2026Q3", quarterEnd: "2026-09-30", ratioPct: 20.003 }], meta: null }, "unrealized-losses");
  assert.equal(R.percentNear(42.96, [43, 45]), "42.96%");
  assert.equal(R.percentNear(43.17, [43, 45]), "43.2%");

  // 8. 수준으로 판정하는 지표는 늘고 있어도 틀리지 않는 말을 쓴다. 자주 켜지는 신호는 켜진 갈래만
  store.set("observatory:rrp", seq(30, (b) => ({ date: day(b), balanceBillions: 90 - b * 2 })));
  assert.doesNotMatch(summarizeSection("plumbing", await loadSnapshots())!.text, /얇아지는/);
  put(calm);
  store.set("observatory:deposit-flight-weekly", [...(calm["observatory:deposit-flight-weekly"] as object[]).slice(0, -1), { date: day(0), smallBillions: 1, largeBillions: 2, smallSharePct: 33, weeklyChangePp: -0.5 }]);
  store.set("observatory:deposit-flight-quarterly", seq(60, (b) => ({ quarter: quarter(b), domesticDepositsBillions: 1, insuredDepositsBillions: 1, uninsuredSharePct: b === 0 || b > 30 ? 42 : 44 })));
  assert.deepEqual((await loadSnapshots(["deposit-flight"], { firing: "fired" }))["deposit-flight"]!.frequent, []);
  assert.equal((await loadSnapshots(["deposit-flight"], { firing: "all" }))["deposit-flight"]!.frequent!.length, 1);
  put(calm);
  store.set("observatory:deposit-flight-quarterly", [{ quarter: "2026Q3", domesticDepositsBillions: 1, insuredDepositsBillions: 1, uninsuredSharePct: 42.96 }]);
  assert.match((await loadSnapshots(["deposit-flight"]))["deposit-flight"]!.value!.main, /42\.96%/);
  put(calm);
  store.set("observatory:bigtech-capex", (calm["observatory:bigtech-capex"] as object[]).filter((_, i, a) => i !== a.length - 5));
  assert.match(summarizeSection("new-nodes", await loadSnapshots())!.text, /전년 대비 계산 불가 — 일부 확인 불가/);
  console.log("7~8. 경계값 표기·수준 표현·갈래별 발동 비율 통과");

  console.error = realError;
  if (process.argv.includes("--show")) {
    console.log("\n[지금 값으로 만든 문장]");
    for (const s of OBSERVATORY_SECTIONS.slice(0, 3)) console.log(`- ${s.shortName}: ${summarizeSection(s.id, now)!.text}`);
    for (const k of keys) for (const r of now[k]!.reasons!) console.log(`- ${k}: ${r.text}`);
    console.log("\n[난수 시험에서 나온 이유 예시 — 실제 값 아님]");
    for (const [k, v] of Object.entries(samples).sort()) console.log(`- ${k}: ${v}`);
  }
  console.log("\n모두 통과");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.log("실패:", e.message ?? e);
    process.exit(1);
  });
