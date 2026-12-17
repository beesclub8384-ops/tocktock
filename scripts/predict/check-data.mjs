/**
 * 내일 방향 예측 0단계 — 데이터 점검 (읽기 전용)
 *
 * 사용: node --max-old-space-size=8192 scripts/predict/check-data.mjs
 * 결과: docs/predict/00_check-result.json (+ 화면 요약)
 *
 * 읽는 것: data/krx-history/krx-daily-all.json (수정 안 함)
 * 부르는 것(조회만):
 *   - 네이버 m.stock.naver.com marketValue (현재 상장 종목 목록 — 215MB 파일을 만든 수집기와 같은 출처)
 *   - 네이버 siseJson (상장폐지 확인용, 몇 종목만)
 *   - Yahoo Finance (yahoo-finance2, 대조용)
 * 무작위 추출: mulberry32, 시드 SEED (아래 상수)
 *
 * 단위: 파일의 가격 = 원, volume = 주, tradingValue = 원(종가 × 거래량 근사, 수집기 주석 참고)
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import YahooFinance from "yahoo-finance2";

const SEED = 20261217;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..", "..");
const SRC = path.join(REPO, "data", "krx-history", "krx-daily-all.json");
const OUT = path.join(REPO, "docs", "predict", "00_check-result.json");
const H = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
function sample(arr, n) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}
const iso = (d) => d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6, 8);
const dow = (d) => new Date(iso(d) + "T00:00:00Z").getUTCDay();

const R = { seed: SEED, generatedAt: new Date().toISOString(), source: path.relative(REPO, SRC) };

// ───────── 0. 파일 읽기 ─────────
const t0 = Date.now();
const raw = JSON.parse(fs.readFileSync(SRC, "utf8"));
const stocks = raw.stocks;
console.log("[읽기] " + stocks.length + "종목, " + ((Date.now() - t0) / 1000).toFixed(1) + "초");

// ───────── 기본 정보 ─────────
{
  const allDates = new Set();
  let rows = 0, vol0 = 0, price0 = 0, dupStocks = 0, dupRows = 0, unsorted = 0;
  const fieldSet = new Set();
  const markets = {};
  for (const s of stocks) {
    markets[s.market] = (markets[s.market] ?? 0) + 1;
    const seen = new Set();
    let prev = "";
    let hadDup = false;
    for (const d of s.daily) {
      rows++;
      Object.keys(d).forEach((k) => fieldSet.add(k));
      allDates.add(d.date);
      if (seen.has(d.date)) { dupRows++; hadDup = true; }
      seen.add(d.date);
      if (d.date <= prev) unsorted++;
      prev = d.date;
      if (!d.volume) vol0++;
      if (!d.close || !d.open || !d.high || !d.low) price0++;
    }
    if (hadDup) dupStocks++;
  }
  const dates = [...allDates].sort();
  const weekend = dates.filter((d) => dow(d) === 0 || dow(d) === 6);
  // 공휴일 후보: 해당 날짜에 거래한 종목 수가 전체 중앙값의 절반 미만인 날
  const cnt = new Map();
  for (const s of stocks) for (const d of s.daily) cnt.set(d.date, (cnt.get(d.date) ?? 0) + 1);
  const counts = [...cnt.values()].sort((a, b) => a - b);
  const med = counts[Math.floor(counts.length / 2)];
  const thinDays = dates.filter((d) => cnt.get(d) < med / 2).map((d) => ({ date: d, stocks: cnt.get(d) }));
  // 알려진 공휴일 (한국거래소 휴장일 일부 — 날짜가 섞였는지 표본 확인)
  const knownHolidays = ["20230501", "20230505", "20230606", "20230815", "20230928", "20230929", "20231003", "20231009", "20231225", "20231229",
    "20240101", "20240209", "20240212", "20240301", "20240410", "20240501", "20240506", "20240515", "20240606", "20240815", "20240916", "20240917", "20240918", "20241003", "20241009", "20241225", "20241231",
    "20250101", "20250127", "20250128", "20250129", "20250130", "20250303", "20250501", "20250505", "20250506", "20250603", "20250606", "20250815", "20251003", "20251006", "20251007", "20251008", "20251009", "20251225", "20251231",
    "20260101", "20260216", "20260217", "20260218", "20260302"];
  const holidayHits = knownHolidays.filter((d) => allDates.has(d));
  const nameOf = (re) => stocks.filter((s) => re.test(s.name)).map((s) => s.code + " " + s.name);
  R.basic = {
    generated: raw.generated, description: raw.description, dateRangeMeta: raw.dateRange, complete: raw.complete,
    firstDate: dates[0], lastDate: dates.at(-1), tradingDays: dates.length, stockCount: stocks.length, markets,
    fields: [...fieldSet], rows, duplicateRows: dupRows, stocksWithDuplicates: dupStocks, unsortedRows: unsorted,
    volumeZeroRows: vol0, volumeZeroPct: +((vol0 / rows) * 100).toFixed(3), priceZeroRows: price0,
    weekendDates: weekend, thinDays, knownHolidayDatesPresent: holidayHits,
    etfLike: nameOf(/ETF|ETN|KODEX|TIGER|KBSTAR|ARIRANG|HANARO|KOSEF/).slice(0, 20),
    preferredLike: nameOf(/우[A-C]?$|우\(전환\)$/).slice(0, 20),
    spacLike: nameOf(/스팩|SPAC/i).slice(0, 20),
    reitLike: nameOf(/리츠|REIT/i).slice(0, 20),
    preferredByCode: stocks.filter((s) => !/0$/.test(s.code)).map((s) => s.code + " " + s.name).slice(0, 20),
  };
  R._dates = dates;
  console.log("[기본] " + dates[0] + "~" + dates.at(-1) + " " + dates.length + "거래일, 중복 " + dupRows + ", 거래량0 " + vol0);
}
const dates = R._dates; delete R._dates;
const dateIdx = new Map(dates.map((d, i) => [d, i]));
const lastDate = dates.at(-1);

// ───────── (1) 상장폐지 종목 ─────────
{
  const early = [];
  for (const s of stocks) {
    if (!s.daily.length) { early.push({ code: s.code, name: s.name, first: null, last: null, gap: null }); continue; }
    const last = s.daily.at(-1).date;
    const gap = dates.length - 1 - dateIdx.get(last);
    if (gap >= 60) early.push({ code: s.code, name: s.name, first: s.daily[0].date, last, gapTradingDays: gap });
  }
  const emptyStocks = stocks.filter((s) => !s.daily.length).length;
  // 현재 목록: 수집기와 같은 출처(네이버 marketValue)
  const ETF_BRAND_RE = /^(KODEX|TIGER|KBSTAR|ACE|ARIRANG|HANARO|SOL|KOSEF|KINDEX|TIMEFOLIO|PLUS|FOCUS|WOORI|BNK|RISE|KIWOOM|KoAct|WON|HK|1Q|TIME|DAISHIN\d+|UNICORN|TRUSTON|VITA|에셋플러스|마이다스|더제이|파워|마이티|히어로)\s/;
  const isRegular = (n) => !(/ETF|ETN/i.test(n) || ETF_BRAND_RE.test(n) || n.includes("리츠") || /REIT/i.test(n) || /스팩/.test(n) || /채권|선물|인버스|레버리지/.test(n) || /^(맥쿼리|KB발해)인프라/.test(n) || /우[A-C]?$/.test(n));
  const current = [];
  for (const mkt of ["KOSPI", "KOSDAQ"]) {
    let page = 1, total = Infinity;
    while ((page - 1) * 100 < total) {
      const r = await fetch("https://m.stock.naver.com/api/stocks/marketValue/" + mkt + "?page=" + page + "&pageSize=100", { headers: H });
      const j = await r.json();
      total = j.totalCount;
      for (const s of j.stocks ?? []) current.push({ code: s.itemCode, name: s.stockName, market: mkt, endType: s.stockEndType });
      page++;
      await sleep(150);
    }
  }
  const currentRegular = current.filter((s) => isRegular(s.name));
  const currentStockType = current.filter((s) => s.endType === "stock");
  const curSet = new Set(currentRegular.map((s) => s.code));
  const fileSet = new Set(stocks.map((s) => s.code));
  const onlyFile = stocks.filter((s) => !curSet.has(s.code)).map((s) => ({ code: s.code, name: s.name, last: s.daily.at(-1)?.date ?? null }));
  const onlyCurrent = currentRegular.filter((s) => !fileSet.has(s.code));
  // 실제 상장폐지 회사: 네이버 siseJson 으로 마지막 거래일을 직접 확인
  const delistCandidates = [
    { code: "117930", name: "한진해운" },
    { code: "000300", name: "대유플러스" },
    { code: "071460", name: "위니아" },
    { code: "044340", name: "위니아딤채(위니아)" },
    { code: "065950", name: "웰크론" },
    { code: "015590", name: "큐로" },
  ];
  const delisted = [];
  for (const c of delistCandidates) {
    const r = await fetch("https://api.finance.naver.com/siseJson.naver?symbol=" + c.code + "&requestType=1&startTime=20100101&endTime=20261231&timeframe=day", { headers: H });
    const t = (await r.text()).trim();
    const rows = t.split("\n").map((l) => l.match(/"(\d{8})"/)?.[1]).filter(Boolean);
    const lastTrade = rows.at(-1) ?? null;
    delisted.push({ ...c, naverLastTradeDate: lastTrade, naverRows: rows.length, inCurrentList: current.some((s) => s.code === c.code), inFile: fileSet.has(c.code) });
    await sleep(200);
  }
  R.delisting = {
    stocksEndingEarly60: early.length, earlyExamples: early.slice(0, 20), emptyStocks,
    currentListAll: current.length, currentRegularCount: currentRegular.length, currentStockTypeCount: currentStockType.length,
    onlyInFileCount: onlyFile.length, onlyInFileExamples: onlyFile.slice(0, 30), onlyInCurrentCount: onlyCurrent.length, onlyInCurrentExamples: onlyCurrent.slice(0, 10),
    delistedChecks: delisted,
  };
  console.log("[1] 60거래일 이상 일찍 끝난 종목 " + early.length + ", 파일에만 있는 코드 " + onlyFile.length + ", 현재 보통주(필터) " + currentRegular.length);
}

// ───────── (2) 하루 ±30% 초과 ─────────
const bigMoves = [];
{
  const byYear = {};
  for (const s of stocks) {
    for (let i = 1; i < s.daily.length; i++) {
      const p = s.daily[i - 1], d = s.daily[i];
      if (!p.close || !d.close) continue;
      const chg = d.close / p.close - 1;
      if (Math.abs(chg) > 0.3) {
        const y = d.date.slice(0, 4) + (d.date < "20150615" ? "(2015-06-15 이전)" : "");
        byYear[y] = (byYear[y] ?? 0) + 1;
        const calGap = (new Date(iso(d.date)) - new Date(iso(p.date))) / 86400000;
        const tdGap = dateIdx.get(d.date) - dateIdx.get(p.date);
        bigMoves.push({ code: s.code, name: s.name, market: s.market, prevDate: p.date, date: d.date, prevClose: p.close, close: d.close, pct: +(chg * 100).toFixed(2), volume: d.volume, prevVolume: p.volume, calendarGap: calGap, tradingDayGap: tdGap });
      }
    }
  }
  bigMoves.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  R.bigMoves = { total: bigMoves.length, byYear, top20: bigMoves.slice(0, 20), all: bigMoves };
  console.log("[2] ±30% 초과 " + bigMoves.length + "건");
}

// ───────── (3) 월별 전 종목 거래대금 합계 ─────────
{
  const m = {};
  for (const s of stocks) for (const d of s.daily) {
    const k = d.date.slice(0, 6);
    m[k] ??= { tradingValue: 0, volume: 0, days: new Set() };
    m[k].tradingValue += d.tradingValue; // 원
    m[k].volume += d.volume;
    m[k].days.add(d.date);
  }
  R.monthly = Object.keys(m).sort().map((k) => ({
    month: k, tradingDays: m[k].days.size,
    totalTradingValue_억원: Math.round(m[k].tradingValue / 1e8),
    dailyAvgTradingValue_억원: Math.round(m[k].tradingValue / 1e8 / m[k].days.size),
    dailyAvgVolume_만주: Math.round(m[k].volume / 1e4 / m[k].days.size),
  }));
}

// ───────── (6) Yahoo 대조 + 큰 등락 상위 20건 대조 ─────────
const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
async function yahooDaily(code, market, from, to) {
  const sym = code + (market === "KOSDAQ" ? ".KQ" : ".KS");
  for (let a = 0; a < 3; a++) {
    try {
      const c = await yf.chart(sym, { period1: iso(from), period2: iso(to), interval: "1d" });
      const map = new Map();
      for (const q of c.quotes) {
        if (q.close == null) continue;
        // 야후 날짜는 UTC 자정(또는 한국 장 시작 시각) → KST 날짜로 변환
        const kst = new Date(new Date(q.date).getTime() + 9 * 3600000).toISOString().slice(0, 10).replace(/-/g, "");
        map.set(kst, q);
      }
      return { sym, map };
    } catch (e) {
      if (a === 2) return { sym, error: String(e.message ?? e).slice(0, 200) };
      await sleep(1500);
    }
  }
}
{
  const threeYearsAgo = String(Number(lastDate.slice(0, 4)) - 3) + lastDate.slice(4);
  const eligible = stocks.filter((s) => s.daily.length >= 40);
  const picked = sample(eligible, 20);
  const rows = [];
  const mismatches = [];
  const volumeRatio = { before: [], after: [] }; // 파일 거래량 / 야후 거래량, 2025-03-04 넥스트레이드 개장 전후
  for (const s of picked) {
    const cand = s.daily.filter((d) => d.date >= threeYearsAgo);
    const days = sample(cand, 20).sort((a, b) => a.date.localeCompare(b.date));
    const y = await yahooDaily(s.code, s.market, days[0].date, nextDay(days.at(-1).date));
    for (const d of days) {
      const q = y.map?.get(d.date);
      const row = { code: s.code, name: s.name, market: s.market, date: d.date, fileClose: d.close, yahooClose: q?.close ?? null, fileVolume: d.volume, yahooVolume: q?.volume ?? null, yahooError: y.error ?? null };
      if (q?.close) {
        row.diffPct = +((d.close / q.close - 1) * 100).toFixed(3);
        if (Math.abs(row.diffPct) > 0.5) mismatches.push(row);
        if (q.volume > 0 && d.volume > 0) (d.date >= "20250304" ? volumeRatio.after : volumeRatio.before).push(d.volume / q.volume);
      } else row.diffPct = null;
      rows.push(row);
    }
    await sleep(400);
  }
  const med = (a) => { const b = a.slice().sort((x, y) => x - y); return b.length ? +b[Math.floor(b.length / 2)].toFixed(4) : null; };
  R.yahoo = {
    pickedStocks: picked.map((s) => s.code + " " + s.name),
    compared: rows.filter((r) => r.diffPct != null).length, missingInYahoo: rows.filter((r) => r.diffPct == null).length,
    over05pct: mismatches.length, mismatches, rows,
    volumeRatioMedian: { before_20250304: med(volumeRatio.before), after_20250304: med(volumeRatio.after), nBefore: volumeRatio.before.length, nAfter: volumeRatio.after.length },
  };
  console.log("[6] 야후 대조 " + R.yahoo.compared + "건 중 0.5% 초과 " + mismatches.length + "건, 야후 없음 " + R.yahoo.missingInYahoo);
}
function nextDay(d) {
  const t = new Date(iso(d) + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + 2);
  return t.toISOString().slice(0, 10).replace(/-/g, "");
}

// ───────── (2) 보강: ±30% 초과 전체 분류 + 무작위 40건 야후 대조 ─────────
{
  const byCode = new Map(stocks.map((s) => [s.code, s]));
  const classify = (b) => {
    const s = byCode.get(b.code);
    const i = s.daily.findIndex((d) => d.date === b.date);
    const next = s.daily[i + 1];
    if (Math.abs(b.pct) <= 31) return "상·하한가(가격 단위 반올림으로 30%를 조금 넘김)";
    if (b.prevVolume === 0) return "전날 거래 없음(거래정지 중 가격) → 재개일 급변";
    if (next && next.close && Math.abs(next.close / b.prevClose - 1) < 0.1) return "하루만 튐(다음 날 원래 수준으로 복귀)";
    return "그 밖(실제 급변 또는 조정 미반영)";
  };
  const cls = {};
  for (const b of bigMoves) { b.kind = classify(b); cls[b.kind] = (cls[b.kind] ?? 0) + 1; }
  R.bigMoves.byKind = cls;
  // 31% 초과(제한폭으로 설명 안 되는 것)는 전부, 상·하한가 묶음은 무작위 20건을 야후와 대조
  const beyond = bigMoves.filter((b) => Math.abs(b.pct) > 31);
  const limitPick = sample(bigMoves.filter((b) => Math.abs(b.pct) <= 31), 20);
  R.bigMoves.over31Count = beyond.length;
  const yr = {};
  for (const b of beyond) { const y = b.date.slice(0, 4); yr[y] = (yr[y] ?? 0) + 1; }
  R.bigMoves.over31ByYear = yr;
  const pick = [...beyond, ...limitPick];
  const res = [];
  for (const b of pick) {
    const y = await yahooDaily(b.code, b.market, b.prevDate, nextDay(b.date));
    const qp = y.map?.get(b.prevDate), qd = y.map?.get(b.date);
    const yahooPct = qp?.close && qd?.close ? +((qd.close / qp.close - 1) * 100).toFixed(2) : null;
    res.push({ code: b.code, name: b.name, prevDate: b.prevDate, date: b.date, prevClose: b.prevClose, close: b.close, kind: b.kind, filePct: b.pct, yahooPrevClose: qp?.close ?? null, yahooClose: qd?.close ?? null, yahooPct, yahooAgrees: yahooPct == null ? null : Math.abs(yahooPct - b.pct) < 2, yahooError: y.error ?? null });
    await sleep(400);
  }
  const summ = (rows) => ({ n: rows.length, yahooAgrees: rows.filter((r) => r.yahooAgrees === true).length, yahooDisagrees: rows.filter((r) => r.yahooAgrees === false).length, yahooMissing: rows.filter((r) => r.yahooAgrees == null).length });
  R.bigMoves.yahooCheck = { over31: summ(res.slice(0, beyond.length)), limitSample20: summ(res.slice(beyond.length)), rows: res };
  console.log("[2+] 분류 " + JSON.stringify(cls) + " / 31% 초과 야후 대조 " + JSON.stringify(R.bigMoves.yahooCheck.over31) + " / 상하한가 표본 " + JSON.stringify(R.bigMoves.yahooCheck.limitSample20));
}

// ───────── (3) 보강: KIS 업종지수 거래대금(Redis market-tradevalue:history, 한국거래소 정규장 기준)과 비율 ─────────
{
  const env = {};
  try {
    for (const l of fs.readFileSync(path.join(REPO, ".env.local"), "utf8").split("\n")) {
      const m = l.match(/^([A-Z_]+)=(.*)$/);
      if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "").replace(/\r/g, "");
    }
  } catch {}
  try {
    // 읽기 전용 GET
    const r = await fetch(env.UPSTASH_REDIS_REST_URL, { method: "POST", headers: { Authorization: "Bearer " + env.UPSTASH_REDIS_REST_TOKEN }, body: JSON.stringify(["GET", "market-tradevalue:history"]) });
    const j = await r.json();
    const hist = typeof j.result === "string" ? JSON.parse(j.result) : j.result; // [{date:"YYYY-MM-DD", kospi, kosdaq, total}] 원
    const fileDaily = new Map();
    for (const s of stocks) for (const d of s.daily) fileDaily.set(d.date, (fileDaily.get(d.date) ?? 0) + d.tradingValue);
    const pairs = (hist ?? []).map((h) => ({ date: h.date.replace(/-/g, ""), kis: h.total })).filter((p) => fileDaily.has(p.date) && p.kis > 0)
      .map((p) => ({ ...p, file: fileDaily.get(p.date), ratio: fileDaily.get(p.date) / p.kis }));
    const byMonth = {};
    for (const p of pairs) { const k = p.date.slice(0, 6); (byMonth[k] ??= []).push(p.ratio); }
    const med = (a) => { const b = a.slice().sort((x, y) => x - y); return +b[Math.floor(b.length / 2)].toFixed(3); };
    R.tradeValueVsKis = {
      note: "비율 = 파일 전 종목 거래대금 합(종가×거래량, 원) ÷ KIS 코스피+코스닥 지수 거래대금(원, Redis market-tradevalue:history)",
      days: pairs.length, firstDate: pairs[0]?.date, lastDate: pairs.at(-1)?.date,
      medianBefore20250304: med(pairs.filter((p) => p.date < "20250304").map((p) => p.ratio)),
      medianAfter20250304: med(pairs.filter((p) => p.date >= "20250304").map((p) => p.ratio)),
      monthlyMedianRatio: Object.fromEntries(Object.entries(byMonth).map(([k, v]) => [k, med(v)])),
    };
    console.log("[3+] 파일/KIS 거래대금 비율 중앙값: 2025-03-04 전 " + R.tradeValueVsKis.medianBefore20250304 + ", 후 " + R.tradeValueVsKis.medianAfter20250304);
  } catch (e) {
    R.tradeValueVsKis = { error: String(e.message ?? e) };
  }
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(R, null, 1));
console.log("[저장] " + path.relative(REPO, OUT));
