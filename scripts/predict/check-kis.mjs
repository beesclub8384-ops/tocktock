/**
 * 내일 방향 예측 0단계 — KIS API 로 확인하는 점검 (조회 API만, 읽기 전용)
 *
 * 사용: node scripts/predict/check-kis.mjs
 * 결과: docs/predict/00_kis-result.json
 *
 * - 시세·조회 API만 부른다(주문·계좌 API 없음).
 * - 토큰은 메모리에서만 쓴다. Redis(futures-trading:kis-token)나 파일에 저장하지 않는다
 *   (운영 서버가 쓰는 실전 토큰 캐시를 덮어쓰지 않기 위해).
 * - 키: tocktock/.env.local 의 KIS_APP_KEY/SECRET(실전) → 안 되면 ../tocktock-trader/.env 의
 *   KIS_PAPER_APP_KEY/SECRET(모의). 둘 다 안 되면 "확인 못함" 으로 기록하고 끝낸다.
 * - 확인 항목: (3) J vs UN 비교, (4) tocktock-trader:daily:* 와 지금 값 비교, (5) 투자자매매동향 과거 한계
 * - 금액 단위: 기간별시세 acml_tr_pbmn 은 응답에서 종가×거래량과 비교해 판정, 투자자매매동향 *_tr_pbmn 은 백만원(docs/investor-detail-test-result.md)
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..", "..");
const OUT = path.join(REPO, "docs", "predict", "00_kis-result.json");
const LIVE = "https://openapi.koreainvestment.com:9443";
const PAPER = "https://openapivts.koreainvestment.com:29443";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readEnv(file) {
  const out = {};
  try {
    for (const l of fs.readFileSync(file, "utf8").split("\n")) {
      const m = l.match(/^([A-Z_]+)=(.*)$/);
      if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "").replace(/\r/g, "");
    }
  } catch {}
  return out;
}
const envMain = readEnv(path.join(REPO, ".env.local"));
const envTrader = readEnv(path.join(REPO, "..", "tocktock-trader", ".env"));
const R = { generatedAt: new Date().toISOString(), tokenAttempts: [] };

// ───────── 토큰 (메모리 전용) ─────────
async function tryToken(label, base, key, secret) {
  if (!key || !secret) { R.tokenAttempts.push({ label, ok: false, reason: "키 없음(환경변수 파일에 값이 없음)" }); return null; }
  try {
    const res = await fetch(base + "/oauth2/tokenP", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grant_type: "client_credentials", appkey: key, appsecret: secret }) });
    const j = await res.json();
    if (j.access_token) { R.tokenAttempts.push({ label, ok: true }); return { label, base, key, secret, token: j.access_token, interval: base === PAPER ? 1000 : 300 }; }
    // 오류 메시지만 남긴다(키·토큰 값은 남기지 않음)
    R.tokenAttempts.push({ label, ok: false, reason: "HTTP " + res.status + " " + (j.error_code ?? "") + " " + (j.error_description ?? "") });
  } catch (e) { R.tokenAttempts.push({ label, ok: false, reason: String(e.message ?? e) }); }
  return null;
}
const ctx = (await tryToken("실전(.env.local KIS_APP_KEY)", LIVE, envMain.KIS_APP_KEY, envMain.KIS_APP_SECRET))
  ?? (await tryToken("모의(../tocktock-trader/.env KIS_PAPER_APP_KEY)", PAPER, envTrader.KIS_PAPER_APP_KEY, envTrader.KIS_PAPER_APP_SECRET));

async function kisGet(apiPath, trId, params) {
  for (let a = 0; a < 5; a++) {
    await sleep(ctx.interval);
    const res = await fetch(ctx.base + apiPath + "?" + new URLSearchParams(params), {
      headers: { "Content-Type": "application/json; charset=utf-8", authorization: "Bearer " + ctx.token, appkey: ctx.key, appsecret: ctx.secret, tr_id: trId, custtype: "P" },
    });
    const j = await res.json().catch(() => ({}));
    if (j.msg_cd === "EGW00201") { await sleep(2000); continue; }
    return j;
  }
  return { rt_cd: "x", msg1: "EGW00201 재시도 한도" };
}

// ───────── (4) Redis tocktock-trader:daily:* 읽기 (SCAN·GET 만) ─────────
async function redisCmd(...args) {
  const r = await fetch(envMain.UPSTASH_REDIS_REST_URL, { method: "POST", headers: { Authorization: "Bearer " + envMain.UPSTASH_REDIS_REST_TOKEN }, body: JSON.stringify(args) });
  return (await r.json()).result;
}
let dailyKeys = [];
try {
  let cur = "0";
  do { const [c, k] = await redisCmd("SCAN", cur, "MATCH", "tocktock-trader:daily:*", "COUNT", "1000"); cur = c; dailyKeys.push(...k); } while (cur !== "0");
  dailyKeys.sort();
} catch (e) { R.redisError = String(e.message ?? e); }
R.engineDailyKeys = { count: dailyKeys.length, keys: dailyKeys };

if (!ctx) {
  R.stopped = "쓸 수 있는 KIS 키가 없어 (3)(4)(5)의 API 확인을 하지 못함";
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(R, null, 1));
  console.log(JSON.stringify(R, null, 1));
  process.exit(0);
}
R.usedKey = ctx.label;

function kstYmd(offsetDays = 0) {
  const d = new Date(Date.now() + 9 * 3600000 + offsetDays * 86400000);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

// ───────── (3) J vs UN: 거래대금 상위 5종목, 최근 5거래일 ─────────
{
  const TOP5 = ["005930", "000660", "373220", "005380", "042700"]; // 고정 목록(재현용). 실행 시점의 상위 종목과 다를 수 있음
  const rows = [];
  for (const code of TOP5) {
    const got = {};
    for (const mk of ["J", "UN"]) {
      const j = await kisGet("/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice", "FHKST03010100", {
        FID_COND_MRKT_DIV_CODE: mk, FID_INPUT_ISCD: code, FID_INPUT_DATE_1: kstYmd(-14), FID_INPUT_DATE_2: kstYmd(0), FID_PERIOD_DIV_CODE: "D", FID_ORG_ADJ_PRC: "0",
      });
      got[mk] = j.rt_cd === "0" ? (j.output2 ?? []).slice(0, 5) : { error: j.msg_cd + " " + j.msg1 };
    }
    if (Array.isArray(got.J) && Array.isArray(got.UN)) {
      for (const r of got.J) {
        const u = got.UN.find((x) => x.stck_bsop_date === r.stck_bsop_date);
        rows.push({ code, date: r.stck_bsop_date, closeJ: +r.stck_clpr, closeUN: u ? +u.stck_clpr : null, volJ: +r.acml_vol, volUN: u ? +u.acml_vol : null, tvJ_raw: +r.acml_tr_pbmn, tvUN_raw: u ? +u.acml_tr_pbmn : null, tvJ_over_closeXvol: +(+r.acml_tr_pbmn / (+r.stck_clpr * +r.acml_vol)).toPrecision(4) });
      }
    } else rows.push({ code, J: got.J.error ?? "ok", UN: got.UN.error ?? "ok" });
  }
  R.jVsUn = rows;
}

// ───────── (5) 종목별 투자자매매동향(일별) 과거 한계 ─────────
{
  const out = [];
  for (const code of ["005930", "247540"]) {
    for (const d of ["20261130", "20211130", "20161130", "20111130", "20060630", "20030630", "20010629", "19990630", "19970630"]) {
      const j = await kisGet("/uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily", "FHPTJ04160001", { FID_COND_MRKT_DIV_CODE: "J", FID_INPUT_ISCD: code, FID_INPUT_DATE_1: d, FID_ORG_ADJ_PRC: "", FID_ETC_CLS_CODE: "" });
      const rows = Array.isArray(j.output2) ? j.output2 : [];
      const withClose = rows.filter((r) => +r.stck_clpr > 0);
      const withInvestor = rows.filter((r) => +r.frgn_ntby_qty !== 0 || +r.prsn_ntby_qty !== 0 || +r.orgn_ntby_qty !== 0);
      out.push({ code, requested: d, ok: j.rt_cd === "0", msg: j.rt_cd === "0" ? "" : j.msg_cd + " " + j.msg1, rows: rows.length, rowsWithClose: withClose.length, rowsWithInvestorValues: withInvestor.length, oldest: rows.map((r) => r.stck_bsop_date).sort()[0] ?? null });
    }
  }
  R.investorHistory = out;
}

// ───────── (4) 엔진 저장값 vs 지금 KIS 값 ─────────
{
  const cmp = [];
  for (const key of dailyKeys) {
    const date = key.split(":").pop();
    const blob = await redisCmd("GET", key);
    const v = typeof blob === "string" ? JSON.parse(blob) : blob;
    const entries = Object.entries(v?.data ?? v ?? {}).filter(([c, x]) => x && typeof x === "object" && "close" in x);
    entries.sort((a, b) => (b[1].trading_value ?? 0) - (a[1].trading_value ?? 0));
    let seed = 20261217;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const rest = entries.slice(30).sort(() => rnd() - 0.5).slice(0, 30);
    for (const [code, saved] of [...entries.slice(0, 30), ...rest]) {
      const j = await kisGet("/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice", "FHKST03010100", { FID_COND_MRKT_DIV_CODE: "J", FID_INPUT_ISCD: code, FID_INPUT_DATE_1: date, FID_INPUT_DATE_2: date, FID_PERIOD_DIV_CODE: "D", FID_ORG_ADJ_PRC: "0" });
      const r = (j.output2 ?? []).find((x) => x.stck_bsop_date === date);
      cmp.push({ date, code, savedClose: saved.close, nowClose: r ? Math.abs(+r.stck_clpr) : null, savedVol: saved.volume, nowVol: r ? +r.acml_vol : null, savedTv: saved.trading_value, nowTv: r ? +r.acml_tr_pbmn : null });
    }
  }
  R.engineVsNow = cmp;
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(R, null, 1));
console.log("[저장] " + path.relative(REPO, OUT));
