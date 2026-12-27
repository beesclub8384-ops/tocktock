/**
 * 관측소 두 층(압박·약점)과 "언제부터" 시험 (업그레이드 2A단계, 결정 로그 27장)
 *   실행: npx tsx scripts/test-observatory-layers.ts
 *
 * 운영 Redis 를 쓰지 않는다. 가짜 저장소에 지어낸 난수 자료를 넣고 화면이 쓰는 함수를 그대로 부른다.
 * 가짜 저장소·자료 만드는 부분은 scripts/test-observatory-reasons.ts 와 같다.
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

type S = "normal" | "caution" | "warning" | null;

async function main() {
  await new Promise<void>((r) => server.listen(0, r));
  process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.UPSTASH_REDIS_REST_TOKEN = "test";
  process.env.VERCEL_ENV = "production";
  const { loadSnapshots, loadHistory, loadFiring } = await import("../app/observatory/snapshots");
  const { sectionState, shortName } = await import("../app/observatory/summaries");
  const { OBSERVATORY_SECTIONS, allIndicatorKeys, worstStatus } = await import("../lib/observatory-catalog");
  const L = await import("../lib/observatory-layers");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { LayerRows } = await import("../app/observatory/layer-rows");
  const errors: string[] = [];
  console.error = (...a: unknown[]) => errors.push(a.map(String).join(" "));
  const keys = allIndicatorKeys();
  const put = (w: Record<string, Json>) => {
    store.clear();
    broken.clear();
    for (const [k, v] of Object.entries(w)) store.set(k, v);
  };

  // 0. findSince 를 손으로 만든 이력으로 확인
  const t = (ss: S[]) => L.findSince({ component: "x", labels: ss.map((_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`), statusAt: (i) => ss[i] });
  const n = "normal", c = "caution", w = "warning";
  const d = (x: number) => `2026-01-${String(x).padStart(2, "0")}`;
  assert.equal(t([c, n]), null);
  assert.equal(t([c, null]), null);
  assert.equal(t([]), null);
  assert.deepEqual(t([n, c, c]), { from: d(2), firedFrom: d(2), fromOpen: false, firedOpen: false, latest: d(3) });
  assert.deepEqual(t([n, c, w, w]), { from: d(3), firedFrom: d(2), fromOpen: false, firedOpen: false, latest: d(4) });
  assert.deepEqual(t([n, w, c]), { from: d(3), firedFrom: d(2), fromOpen: false, firedOpen: false, latest: d(3) });
  assert.deepEqual(t([w, n, w, c, w]), { from: d(5), firedFrom: d(3), fromOpen: false, firedOpen: false, latest: d(5) });
  assert.deepEqual(t([null, c, c]), { from: d(2), firedFrom: d(2), fromOpen: true, firedOpen: true, latest: d(3) });
  assert.deepEqual(t([null, c, w]), { from: d(3), firedFrom: d(2), fromOpen: false, firedOpen: true, latest: d(3) });
  assert.deepEqual(t([c, c]), { from: d(1), firedFrom: d(1), fromOpen: true, firedOpen: true, latest: d(2) });
  assert.deepEqual(t([c, w]), { from: d(2), firedFrom: d(1), fromOpen: false, firedOpen: true, latest: d(2) });
  assert.equal(L.sinceText(t([null, c, w])!, "warning"), "적어도 2026년 1월 2일 자료부터 주의 이상, 지금의 경보는 2026년 1월 3일 자료부터");
  console.log("0. 시작 시점 찾기: 손으로 만든 이력 통과");

  // 1. 모든 갈래에 층이 있고, 두 층 중 나쁜 쪽 = 기존 배지
  let sinceCount = 0;
  const layerSeen = new Set<string>();
  for (let k = 0; k < 120; k++) {
    put(world(k % 4 === 0 ? 0 : 1));
    const snaps = await loadSnapshots(undefined, { since: true });
    for (const key of keys)
      for (const comp of snaps[key]!.components!) {
        assert.ok(L.componentLayer(key, comp.id), `${key}/${comp.id} 에 층이 없음`);
        const on = comp.status === "caution" || comp.status === "warning";
        assert.equal(!!snaps[key]!.since?.[comp.id], on, `${key}/${comp.id} 시작 시점 유무`);
        if (on) sinceCount++;
      }
    for (const sec of OBSERVATORY_SECTIONS) {
      const ks = sec.indicators.map((i) => i.key);
      const states = L.LAYERS.map((l) => L.layerState(l, ks, snaps, shortName));
      assert.equal(worstStatus(states.map((s) => s.status)), sectionState(ks, snaps).status, `${sec.id}: 두 층 ≠ 배지`);
      states.forEach((s, i) => layerSeen.add(`${L.LAYERS[i]}/${s.kind}`));
      const html = renderToStaticMarkup(createElement(LayerRows, { keys: ks, snapshots: snaps }));
      assert.doesNotMatch(html, /NaN|undefined|null|\[object/, html);
    }
  }
  assert.deepEqual(errors, [], "시작 시점을 못 구한 갈래가 있음");
  console.log(`1. 난수 자료 120벌 × 6섹션: 두 층 중 나쁜 쪽 = 기존 배지, 켜진 갈래 ${sinceCount}개 모두 시작 시점 있음`);

  // 2. 다시 계산한 이력: 마지막 상태 = 지금 갈래 판정, 발동 수 = 기존 발동 비율 함수
  let tracks = 0;
  for (let k = 0; k < 6; k++) {
    put(world(k === 0 ? 0 : 1));
    const snaps = await loadSnapshots();
    for (const key of keys) {
      const hist = await loadHistory(key);
      assert.deepEqual(hist.map((h) => h.component), snaps[key]!.components!.map((x) => x.id), `${key} 갈래 이름`);
      const all = new Map(hist.map((h) => [h.component, h.labels.map((_, i) => h.statusAt(i))]));
      for (const comp of snaps[key]!.components!) assert.equal(all.get(comp.id)!.at(-1), comp.status, `${key}/${comp.id} 마지막 상태`);
      for (const f of await loadFiring(key)) {
        const cols = (f.components ?? hist.map((h) => h.component)).map((id) => all.get(id)!);
        const joined = cols[0].map((_, i) => worstStatus(cols.map((col) => col[i])));
        assert.equal(joined.filter((s) => s !== null).length, f.stats.evaluable, `${key} 판정 시점 수`);
        assert.equal(joined.filter((s) => s === "caution" || s === "warning").length, f.stats.firing, `${key} 발동 수`);
        tracks++;
      }
    }
  }
  console.log(`2. 이력 ${tracks}벌: 마지막 상태 = 지금 판정, 판정 시점 수·발동 수 = 기존 값`);

  // 3. 결측: 못 읽은 지표가 있는 층은 "정상" 이 아니다. 예금은 못 읽은 갈래의 층만 막힌다
  const calm = world(0);
  for (const storeKey of Object.keys(calm)) {
    if (storeKey === "observatory:cre-delinquency") continue; // 판정에 쓰지 않는 참고 자료
    for (const mode of ["오류", "키 없음", "엉뚱한 형식"]) {
      put(calm);
      if (mode === "오류") broken.add(storeKey);
      else if (mode === "키 없음") store.delete(storeKey);
      else store.set(storeKey, { oops: true });
      const snaps = await loadSnapshots(undefined, { since: true });
      const hit = keys.filter((k) => snaps[k]!.missing!.length > 0);
      assert.ok(hit.length > 0, storeKey);
      for (const k of hit) {
        const ks = OBSERVATORY_SECTIONS.find((s) => s.indicators.some((i) => i.key === k))!.indicators.map((i) => i.key);
        const st = L.LAYERS.map((l) => L.layerState(l, ks, snaps, shortName));
        assert.ok(st.some((s) => s.unknown.includes(k) && s.status !== "normal"), `${storeKey} ${mode}: ${k}`);
      }
    }
  }
  put(calm);
  store.delete("observatory:deposit-flight-weekly");
  const dep = await loadSnapshots(["deposit-flight"]);
  assert.equal(L.layerState("pressure", ["deposit-flight"], dep, shortName).label, "확인 불가");
  assert.equal(L.layerState("weakness", ["deposit-flight"], dep, shortName).label, "정상");
  assert.equal(L.layerState("pressure", ["ai-capex"], dep, shortName).label, "보는 지표 없음");
  put(calm);
  store.set("observatory:bigtech-capex", (calm["observatory:bigtech-capex"] as object[]).slice(-35));
  assert.equal(L.layerState("weakness", ["ai-capex"], await loadSnapshots(["ai-capex"]), shortName).label, "판정 보류");
  console.log("3. 결측·보류·지표 없음이 서로 다르게 표시됨");
  console.log(`   (나온 상태: ${[...layerSeen].sort().join(", ")})`);

  console.log("\n모두 통과");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.log("실패:", e.stack ?? e);
    process.exit(1);
  });
