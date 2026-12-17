/**
 * 내일 방향 예측 0단계 보충 — 금융위원회_주식시세정보(getStockPriceInfo_V3) 점검 (읽기 전용)
 *
 * 사용: node --max-old-space-size=8192 scripts/predict/check-public-price.mjs
 *   (먼저 scripts/predict/download-public-price.mjs 로 data/public-price/daily/ 를 채워 둘 것)
 * 결과: docs/predict/00b_check-result.json
 *
 * 부르는 것(조회만): 공공데이터포털 API 몇 건(가장 이른/늦은 기준일자, 상장폐지 종목 확인), Yahoo Finance
 * 읽는 것: data/public-price/daily/*.json.gz, data/krx-history/krx-daily-all.json, docs/predict/00_check-result.json
 * 무작위: mulberry32, 시드 SEED
 */
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";
import YahooFinance from "yahoo-finance2";

const SEED = 20261217;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..", "..");
const DIR = path.join(REPO, "data", "public-price", "daily");
const OUT = path.join(REPO, "docs", "predict", "00b_check-result.json");
const API = "https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V3/getStockPriceInfo_V3";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (d) => d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6, 8);
const kst = (o = 0) => new Date(Date.now() + 9 * 3600000 + o * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rand = mulberry32(SEED);
function sample(arr, n) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); }
function loadEnv(n) {
  for (const f of [".env.local", ".env.vercel.local"]) {
    try { const m = fs.readFileSync(path.join(REPO, f), "utf8").match(new RegExp("^" + n + "=(.*)$", "m")); if (m) return m[1].trim().replace(/^["']|["']$/g, "").replace(/\r/g, ""); } catch {}
  }
  return null;
}
const KEY = loadEnv("DATA_GO_KR_API_KEY");
async function api(params) {
  const r = await fetch(API + "?" + new URLSearchParams({ ...params, resultType: "json" }) + "&serviceKey=" + encodeURIComponent(KEY));
  const j = await r.json();
  if (j.response?.header?.resultCode !== "00") throw new Error("API 오류 " + JSON.stringify(j).slice(0, 200));
  return { total: Number(j.response.body.totalCount), items: [].concat(j.response.body.items?.item ?? []) };
}
const R = { seed: SEED, generatedAt: new Date().toISOString(), api: API.replace("https://", "") };

// ───────── (가) 가장 이른 기준일자 / (바) 가장 최근 기준일자 ─────────
{
  const all = await api({ numOfRows: 1, pageNo: 1 });
  const oldest = await api({ numOfRows: 1, pageNo: all.total });
  const before = await api({ endBasDt: "20200102", numOfRows: 1, pageNo: 1 }); // 2020-01-02 보다 앞선 자료 수
  R.earliest = { totalRows: all.total, oldestBasDt: oldest.items[0]?.basDt, rowsBefore20200102: before.total };
  R.latest = { latestBasDt: all.items[0]?.basDt, todayKST: kst(0), checkedAtKST: new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace("T", " ") };
  console.log("[가/바] 가장 이른 " + R.earliest.oldestBasDt + ", 가장 늦은 " + R.latest.latestBasDt + ", 오늘 " + R.latest.todayKST);
}

// ───────── 내려받은 자료 읽기 ─────────
const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith(".json.gz")).sort() : [];
const info = new Map(); // code → {name, market, isin}
const series = new Map(); // code → [[basDt, clpr, vs, fltRt, mkp, hipr, lopr, trqu, trPrc, lstgStCnt, mrktTotAmt]]
const perDate = [];
let dupRows = 0;
const fieldSet = new Set();
let sampleItem = null;
for (const f of files) {
  const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DIR, f))).toString("utf8"));
  const seen = new Set();
  const mk = {};
  for (const it of j.items) {
    if (!sampleItem) sampleItem = it;
    Object.keys(it).forEach((k) => fieldSet.add(k));
    if (seen.has(it.srtnCd)) { dupRows++; continue; }
    seen.add(it.srtnCd);
    mk[it.mrktCtg] = (mk[it.mrktCtg] ?? 0) + 1;
    info.set(it.srtnCd, { name: it.itmsNm, market: it.mrktCtg, isin: it.isinCd });
    if (!series.has(it.srtnCd)) series.set(it.srtnCd, []);
    series.get(it.srtnCd).push([it.basDt, +it.clpr, +it.vs, +it.fltRt, +it.mkp, +it.hipr, +it.lopr, +it.trqu, +it.trPrc, +it.lstgStCnt, +it.mrktTotAmt]);
  }
  perDate.push({ date: j.basDt, rows: j.items.length, ...mk });
}
for (const s of series.values()) s.sort((a, b) => a[0].localeCompare(b[0]));
const dates = perDate.map((d) => d.date);
const dIdx = new Map(dates.map((d, i) => [d, i]));
const lastDate = dates.at(-1);
console.log("[읽기] " + files.length + "일, " + series.size + "종목");

// ───────── (나) 항목·단위: 공식 설명 + 실제 값으로 검산 ─────────
{
  const guide = {
    basDt: "기준일자", srtnCd: "단축코드(6자리)", isinCd: "ISIN 코드", itmsNm: "종목명", mrktCtg: "시장 구분(KOSPI/KOSDAQ/KONEX)",
    clpr: "종가 — 정규시장 매매시간 종료까지 형성되는 최종가격", vs: "대비 — 전일 대비 등락", fltRt: "등락률 — 전일 대비 등락에 따른 비율",
    mkp: "시가 — 정규시장 매매시간 개시 후 최초가격", hipr: "고가", lopr: "저가", trqu: "거래량 — 체결수량 누적 합계",
    trPrc: "거래대금 — 거래건별 체결가격×체결수량 누적 합계", lstgStCnt: "상장주식수", mrktTotAmt: "시가총액 — 종가×상장주식수",
  };
  // 검산: 시가총액 = 종가×상장주식수, 등락률 = 대비/(종가-대비)×100, 거래대금 ÷ (거래량×종가)
  let n = 0, capOk = 0, fltOk = 0, vsPrevOk = 0, vsPrevN = 0;
  const tvRatio = [];
  for (const [code, s] of series) {
    for (let i = 0; i < s.length; i++) {
      const [d, c, vs, flt, , , , q, tp, sh, cap] = s[i];
      n++;
      if (Math.abs(c * sh - cap) <= 1) capOk++;
      const base = c - vs;
      if (base > 0 && Math.abs((vs / base) * 100 - flt) < 0.006) fltOk++;
      if (i > 0 && dIdx.get(d) - dIdx.get(s[i - 1][0]) === 1) { vsPrevN++; if (base === s[i - 1][1]) vsPrevOk++; }
      if (q > 0 && c > 0 && (n % 50 === 0)) tvRatio.push(tp / (q * c));
    }
  }
  tvRatio.sort((a, b) => a - b);
  R.fields = {
    keysInResponse: [...fieldSet], officialGuide: guide, sampleItem,
    checks: {
      rows: n,
      marketCapEqualsCloseTimesShares: capOk,
      fltRtEqualsVsOverBase: fltOk,
      nextDayBaseEqualsPrevClose: { comparable: vsPrevN, equal: vsPrevOk, different: vsPrevN - vsPrevOk },
      tradingValueOverVolTimesClose_median: +tvRatio[Math.floor(tvRatio.length / 2)].toFixed(4),
      tradingValueOverVolTimesClose_p05_p95: [+tvRatio[Math.floor(tvRatio.length * 0.05)].toFixed(4), +tvRatio[Math.floor(tvRatio.length * 0.95)].toFixed(4)],
    },
  };
}

// ───────── (다) 상장폐지 종목 포함 + 연도별 첫 거래일 종목 수 ─────────
{
  const endedEarly = [];
  for (const [code, s] of series) {
    const gap = dates.length - 1 - dIdx.get(s.at(-1)[0]);
    if (gap >= 60) endedEarly.push({ code, ...info.get(code), first: s[0][0], last: s.at(-1)[0], rows: s.length });
  }
  const named = [
    ["071460", "위니아"], ["117930", "한진해운(2017 폐지 — 이 자료 기간 밖)"], ["012510", "더존비즈온"], ["082640", "동양생명"],
    ["057050", "현대홈쇼핑"], ["006380", "카프로"], ["138490", "코오롱ENP"], ["031440", "신세계푸드"],
  ].map(([code, label]) => { const s = series.get(code); return { code, label, inData: !!s, first: s?.[0][0] ?? null, last: s?.at(-1)[0] ?? null, rows: s?.length ?? 0, stillTradingOnLastDate: s ? s.at(-1)[0] === lastDate : false }; });
  const byYear = {};
  for (const d of dates) { const y = d.slice(0, 4); if (!byYear[y]) byYear[y] = perDate[dIdx.get(d)]; }
  R.delisting = { endedBefore60TradingDays: endedEarly.length, examples: sample(endedEarly, 20).sort((a, b) => a.last.localeCompare(b.last)), named, firstTradingDayOfYear: byYear };
  console.log("[다] 60거래일 이상 전에 끝난 종목 " + endedEarly.length);
}

// ───────── (라) 병합·감자·분할 날의 등락률 ─────────
const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
async function yahoo(code, market, from, to) {
  const sym = code + (market === "KOSDAQ" ? ".KQ" : ".KS");
  for (let a = 0; a < 3; a++) {
    try {
      const c = await yf.chart(sym, { period1: iso(from), period2: iso(to), interval: "1d" });
      const m = new Map();
      for (const q of c.quotes) if (q.close != null) m.set(new Date(new Date(q.date).getTime() + 9 * 3600000).toISOString().slice(0, 10).replace(/-/g, ""), q);
      return { sym, map: m };
    } catch (e) { if (a === 2) return { sym, error: String(e.message ?? e).slice(0, 150) }; await sleep(1500); }
  }
}
function plusDays(d, n) { const t = new Date(iso(d) + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10).replace(/-/g, ""); }
{
  const prev = JSON.parse(fs.readFileSync(path.join(REPO, "docs", "predict", "00_check-result.json"), "utf8"));
  const ev = prev.bigMoves.yahooCheck.rows.slice(0, prev.bigMoves.over31Count).map((r) => ({ code: r.code, name: r.name, date: r.date, src: "0단계 31% 초과", naverPrev: r.prevClose, naverClose: r.close, naverPct: r.filePct, yahooPct0: r.yahooPct }));
  // 태영건설·유일에너테크: 이 자료에서 "전날 종가 ≠ 오늘 기준가(종가-대비)" 인 날 = 기준가가 바뀐 날(권리락·감자 등)
  for (const code of ["009410", "340930"]) {
    const s = series.get(code) ?? [];
    for (let i = 1; i < s.length; i++) if (s[i][1] - s[i][2] !== s[i - 1][1]) ev.push({ code, name: info.get(code)?.name, date: s[i][0], src: "야후와 어긋난 종목의 기준가 변경일" });
  }
  const rows = [];
  for (const e of ev) {
    const s = series.get(e.code);
    const i = s ? s.findIndex((r) => r[0] === e.date) : -1;
    if (i < 0) { rows.push({ ...e, inPublic: false, note: s ? "그날 행 없음(거래정지 등)" : "종목 없음" }); continue; }
    const [d, c, vs, flt] = s[i];
    const p = s[i - 1];
    const priceRatioPct = p ? +((c / p[1] - 1) * 100).toFixed(2) : null;
    const shareRatio = p && p[9] > 0 ? +(s[i][9] / p[9]).toFixed(4) : null; // 상장주식수 변화(오늘/전날)
    rows.push({ ...e, inPublic: true, prevRowDate: p?.[0] ?? null, prevRowClose: p?.[1] ?? null, close: c, vs, base: c - vs, fltRt: flt, priceRatioPct, baseReset: p ? c - vs !== p[1] : null, fltWithinLimit: Math.abs(flt) <= 30.5, shareRatio, prevOverBase: p ? +(p[1] / (c - vs)).toFixed(4) : null });
  }
  // 이어 붙인 등락률 vs 야후 종가 비율 (이벤트 앞뒤 ±10거래일)
  const chain = [];
  const targets = [...new Map(rows.filter((r) => r.inPublic).map((r) => [r.code + r.date, r])).values()].slice(0, 60);
  for (const r of targets) {
    const s = series.get(r.code);
    const i = s.findIndex((x) => x[0] === r.date);
    const a = Math.max(0, i - 10), b = Math.min(s.length - 1, i + 10);
    let prod = 1;
    for (let k = a + 1; k <= b; k++) prod *= 1 + s[k][3] / 100;
    const y = await yahoo(r.code, info.get(r.code)?.market, s[a][0], plusDays(s[b][0], 2));
    const ya = y.map?.get(s[a][0]), yb = y.map?.get(s[b][0]);
    chain.push({ shareRatio: r.shareRatio, prevOverBase: r.prevOverBase, code: r.code, name: r.name, event: r.date, from: s[a][0], to: s[b][0], chainedFltRtPct: +((prod - 1) * 100).toFixed(2), rawPricePct: +((s[b][1] / s[a][1] - 1) * 100).toFixed(2), yahooClosePct: ya && yb ? +((yb.close / ya.close - 1) * 100).toFixed(2) : null, yahooAdjClosePct: ya?.adjclose && yb?.adjclose ? +((yb.adjclose / ya.adjclose - 1) * 100).toFixed(2) : null, yahooError: y.error ?? null });
    await sleep(300);
  }
  // 이어 붙인 등락률이 야후(분할·병합 조정 종가)와 2%p 안으로 맞는가
  const agree = (c) => c.yahooClosePct != null && Math.abs(c.chainedFltRtPct - c.yahooClosePct) <= 2;
  const withShares = chain.filter((c) => c.shareRatio != null && Math.abs(c.shareRatio - 1) > 0.01);
  const noShares = chain.filter((c) => c.shareRatio != null && Math.abs(c.shareRatio - 1) <= 0.01);
  const chainSummary = {
    compared: chain.filter((c) => c.yahooClosePct != null).length,
    chainAgreesYahoo: chain.filter(agree).length,
    rawAgreesYahoo: chain.filter((c) => c.yahooClosePct != null && Math.abs(c.rawPricePct - c.yahooClosePct) <= 2).length,
    eventDayShareCountChanged: { n: withShares.length, compared: withShares.filter((c) => c.yahooClosePct != null).length, chainAgrees: withShares.filter(agree).length },
    eventDayShareCountSame: { n: noShares.length, compared: noShares.filter((c) => c.yahooClosePct != null).length, chainAgrees: noShares.filter(agree).length, rawAgrees: noShares.filter((c) => c.yahooClosePct != null && Math.abs(c.rawPricePct - c.yahooClosePct) <= 2).length },
  };
  // 전체 자료에서 등락률이 ±30.5% 를 넘는 행, 기준가가 바뀐 날
  const over = [];
  let baseResetDays = 0, baseResetBigPrice = 0, baseResetWithShareChange = 0;
  for (const [code, s] of series) {
    const endedEarly = s.at(-1)[0] !== lastDate;
    for (let i = 1; i < s.length; i++) {
      if (Math.abs(s[i][3]) > 30.5) {
        const fromEnd = s.length - 1 - i;
        const kind = endedEarly && fromEnd < 10 ? "상장폐지 직전(정리매매 추정 — 가격제한 없음)" : i < 3 ? "상장 직후 1~2일" : "그 밖";
        over.push({ code, name: info.get(code).name, date: s[i][0], fltRt: s[i][3], close: s[i][1], prevClose: s[i - 1][1], kind });
      }
      if (s[i][1] - s[i][2] !== s[i - 1][1]) {
        baseResetDays++;
        if (Math.abs(s[i][1] / s[i - 1][1] - 1) > 0.31) baseResetBigPrice++;
        if (s[i - 1][9] > 0 && Math.abs(s[i][9] / s[i - 1][9] - 1) > 0.01) baseResetWithShareChange++;
      }
    }
  }
  const overKinds = over.reduce((a, o) => ((a[o.kind] = (a[o.kind] ?? 0) + 1), a), {});
  R.corporateActions = { events: rows, chainCheck: chain, chainSummary, rowsWithFltRtOver30_5: over.length, overKinds, overOther: over.filter((o) => o.kind === "그 밖").slice(0, 40), overExamples: over.slice(0, 20), baseResetDays, baseResetWithPriceJumpOver31: baseResetBigPrice, baseResetWithShareChange };
  console.log("[라] 이벤트 " + rows.length + "건, 등락률 30.5% 초과 행 " + over.length + ", 기준가 바뀐 날 " + baseResetDays);
}

// ───────── (마) 거래대금: 215MB 파일 어림값 vs 이 자료 ─────────
{
  const prev = JSON.parse(fs.readFileSync(path.join(REPO, "docs", "predict", "00_check-result.json"), "utf8"));
  const naver = JSON.parse(fs.readFileSync(path.join(REPO, "data", "krx-history", "krx-daily-all.json"), "utf8"));
  const nmap = new Map(naver.stocks.map((s) => [s.code, new Map(s.daily.map((d) => [d.date, d]))]));
  const rows = [];
  for (const p of prev.yahoo.rows) {
    const nd = nmap.get(p.code)?.get(p.date);
    const pr = series.get(p.code)?.find((r) => r[0] === p.date);
    rows.push({ code: p.code, name: p.name, date: p.date, naverTV: nd?.tradingValue ?? null, publicTV: pr?.[8] ?? null, ratio: nd && pr && pr[8] > 0 ? +(nd.tradingValue / pr[8]).toFixed(4) : null, naverVol: nd?.volume ?? null, publicVol: pr?.[7] ?? null, naverClose: nd?.close ?? null, publicClose: pr?.[1] ?? null });
  }
  const r = rows.filter((x) => x.ratio != null).map((x) => x.ratio).sort((a, b) => a - b);
  const within = (t) => r.filter((x) => Math.abs(x - 1) <= t).length;
  R.tradingValue = { pairs: rows.length, compared: r.length, medianRatio: r[Math.floor(r.length / 2)], p05: r[Math.floor(r.length * 0.05)], p95: r[Math.floor(r.length * 0.95)], within1pct: within(0.01), within5pct: within(0.05), over5pct: r.length - within(0.05), volumeEqual: rows.filter((x) => x.naverVol != null && x.naverVol === x.publicVol).length, closeEqual: rows.filter((x) => x.naverClose != null && x.naverClose === x.publicClose).length, rows };
  console.log("[마] 비교 " + r.length + "건, 어림값/실제 중앙값 " + R.tradingValue.medianRatio);
}

// ───────── (바) 반영 지연 ─────────
{
  const l = R.latest.latestBasDt, t = R.latest.todayKST;
  let wd = 0;
  for (let d = plusDays(l, 1); d <= t; d = plusDays(d, 1)) { const w = new Date(iso(d) + "T00:00:00Z").getUTCDay(); if (w !== 0 && w !== 6) wd++; }
  R.latest.weekdaysBehind = wd;
  R.latest.officialNote = "공식 안내: 기준일자로부터 영업일 하루 뒤 오후 1시 이후 갱신(금요일 자료는 다음 월요일)";
}

// ───────── (사) 보통주가 아닌 것 가려내기 ─────────
{
  const last = [...series.entries()].filter(([, s]) => s.at(-1)[0] === lastDate).map(([code]) => ({ code, ...info.get(code) }));
  const cat = {
    total: last.length,
    byMarket: last.reduce((a, x) => ((a[x.market] = (a[x.market] ?? 0) + 1), a), {}),
    codeNotEndingIn0: last.filter((x) => !/0$/.test(x.code)).length,
    preferredByName: last.filter((x) => /우[A-C]?$|우\(전환\)$|[0-9]우B?$/.test(x.name)).length,
    foreignIsin: last.filter((x) => !/^KR/.test(x.isin)).length,
    spac: last.filter((x) => /스팩/.test(x.name)).length,
    reit: last.filter((x) => /리츠|REIT/i.test(x.name)).length,
    etfLikeNames: last.filter((x) => /^(KODEX|TIGER|ACE|RISE|SOL|PLUS|KBSTAR|HANARO|ARIRANG)\s/.test(x.name)).length,
    infra: last.filter((x) => /인프라/.test(x.name)).length,
    examplesNot0: last.filter((x) => !/0$/.test(x.code)).slice(0, 10).map((x) => x.code + " " + x.name),
    examplesForeign: last.filter((x) => !/^KR/.test(x.isin)).slice(0, 5).map((x) => x.code + " " + x.name + " " + x.isin),
    examplesSpac: last.filter((x) => /스팩/.test(x.name)).slice(0, 3).map((x) => x.code + " " + x.name),
    examplesReit: last.filter((x) => /리츠|REIT/i.test(x.name)).slice(0, 3).map((x) => x.code + " " + x.name),
  };
  const common = last.filter((x) => x.market !== "KONEX" && /0$/.test(x.code) && /^KR/.test(x.isin) && !/스팩|리츠|REIT|인프라/i.test(x.name));
  cat.commonAfterFilter = common.length;
  R.nonCommon = cat;
}

// ───────── 내려받은 자료 점검 ─────────
{
  const y = await yahoo("005930", "KOSPI", dates[0], plusDays(lastDate, 2)); // 삼성전자(기간 중 거래정지 없음) 거래일을 기준 달력으로 (야후 ^KS11 은 "No data found" 로 실패)
  const ksDates = y.map ? [...y.map.keys()].filter((d) => d >= dates[0] && d <= lastDate).sort() : [];
  const have = new Set(dates);
  const ks = new Set(ksDates);
  const counts = perDate.map((d) => d.rows).sort((a, b) => a - b);
  R.download = {
    files: files.length, firstDate: dates[0], lastDate, codes: series.size, duplicateRows: dupRows,
    rowsPerDate: { min: counts[0], median: counts[Math.floor(counts.length / 2)], max: counts.at(-1) },
    lowDays: perDate.filter((d) => d.rows < counts[Math.floor(counts.length / 2)] * 0.9).map((d) => ({ date: d.date, rows: d.rows })),
    yahooCalendarDays_005930: ksDates.length, missingVsYahoo: ksDates.filter((d) => !have.has(d)), extraVsYahoo: dates.filter((d) => !ks.has(d)),
    yahooCalendarError: y.error ?? null,
    perDate,
  };
  console.log("[받은 자료] " + files.length + "일, 야후 코스피 거래일 " + ksDates.length + ", 빠진 날 " + R.download.missingVsYahoo.length + ", 남는 날 " + R.download.extraVsYahoo.length);
}

// ───────── 무작위 20종목 × 20일 야후 대조 ─────────
{
  const eligible = [...series.entries()].filter(([code, s]) => s.length >= 40 && /0$/.test(code) && /^KR/.test(info.get(code).isin) && info.get(code).market !== "KONEX" && !/스팩|리츠/.test(info.get(code).name));
  const picked = sample(eligible, 20);
  const rows = [], mism = [];
  for (const [code, s] of picked) {
    const days = sample(s, 20).sort((a, b) => a[0].localeCompare(b[0]));
    const y = await yahoo(code, info.get(code).market, days[0][0], plusDays(days.at(-1)[0], 2));
    // 고른 날 이후 기준가가 바뀐 날(분할·병합·증자 등)이 있는지 — 야후가 과거 가격을 고쳤을 가능성
    const resetAfter = (d) => { const out = []; for (let i = 1; i < s.length; i++) if (s[i][0] > d && s[i][1] - s[i][2] !== s[i - 1][1]) out.push(s[i][0]); return out; };
    for (const r of days) {
      const q = y.map?.get(r[0]);
      const row = { code, name: info.get(code).name, date: r[0], close: r[1], yahooClose: q?.close ?? null, diffPct: q?.close ? +((r[1] / q.close - 1) * 100).toFixed(3) : null, yahooError: y.error ?? null };
      if (row.diffPct != null && Math.abs(row.diffPct) > 0.5) { row.baseResetAfter = resetAfter(r[0]); mism.push(row); }
      rows.push(row);
    }
    await sleep(400);
  }
  R.yahoo = { mismatchesWithLaterBaseReset: mism.filter((m) => m.baseResetAfter?.length > 0).length, picked: picked.map(([c]) => c + " " + info.get(c).name), compared: rows.filter((r) => r.diffPct != null).length, missing: rows.filter((r) => r.diffPct == null).length, over05: mism.length, mismatches: mism, rows };
  console.log("[야후] " + R.yahoo.compared + "건 중 0.5% 초과 " + mism.length + ", 야후 없음 " + R.yahoo.missing);
}

fs.writeFileSync(OUT, JSON.stringify(R, null, 1));
console.log("[저장] " + path.relative(REPO, OUT));
