/**
 * 금융위원회_주식시세정보(공공데이터포털, 한국거래소 제공) 전 기간 날짜별 내려받기
 *
 * 사용: node scripts/predict/download-public-price.mjs [시작YYYYMMDD] [끝YYYYMMDD]
 *   기본: 20200102(이 API의 가장 이른 기준일자) ~ 어제(KST)
 * 저장: data/public-price/daily/YYYYMMDD.json.gz  (응답 item 원본 그대로, gzip)
 *   - git 에서 무시되지 않는 경로이므로 커밋하지 않는다(문서 참고).
 * 이어받기: 이미 있는 날짜 파일은 건너뛴다. 휴장일(0건)은 _empty-days.json 에 기록해 다시 부르지 않는다.
 *   단, 최근 7일 안의 0건은 "아직 반영 전"일 수 있어 기록하지 않는다.
 * 한도: 개발계정 하루 10,000건(공공데이터포털 안내). 한 번 실행에 최대 MAX_CALLS 건만 부른다.
 *   resultCode 22(호출 한도 초과) 등 오류 코드가 오면 즉시 멈춘다.
 * 키: DATA_GO_KR_API_KEY (.env.local → .env.vercel.local 순서). 값은 출력하지 않는다.
 *
 * 단위(공식 안내): clpr·vs·mkp·hipr·lopr = 원, fltRt = %, trqu = 주, trPrc = 원(체결가×체결수량 누적),
 *   lstgStCnt = 주, mrktTotAmt = 원(종가×상장주식수)
 */
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..", "..");
const DIR = path.join(REPO, "data", "public-price", "daily");
const EMPTY_FILE = path.join(REPO, "data", "public-price", "_empty-days.json");
const API = "https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V3/getStockPriceInfo_V3";
const PAGE = 5000;
const MAX_CALLS = 8000;
const DELAY_MS = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadEnv(n) {
  for (const f of [".env.local", ".env.vercel.local"]) {
    try {
      const m = fs.readFileSync(path.join(REPO, f), "utf8").match(new RegExp("^" + n + "=(.*)$", "m"));
      if (m) return m[1].trim().replace(/^["']|["']$/g, "").replace(/\r/g, "");
    } catch {}
  }
  return null;
}
const KEY = loadEnv("DATA_GO_KR_API_KEY");
if (!KEY) { console.error("DATA_GO_KR_API_KEY 없음"); process.exit(1); }

const kst = (offsetDays = 0) => new Date(Date.now() + 9 * 3600000 + offsetDays * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
const start = process.argv[2] ?? "20200102";
const end = process.argv[3] ?? kst(-1);
const recentCut = kst(-7);

let calls = 0;
async function call(params) {
  for (let a = 0; a < 4; a++) {
    calls++;
    if (calls > MAX_CALLS) throw new Error("이번 실행 호출 상한(" + MAX_CALLS + ") 도달 — 내일 다시 실행하면 이어받습니다");
    try {
      const res = await fetch(API + "?" + new URLSearchParams({ ...params, resultType: "json" }) + "&serviceKey=" + encodeURIComponent(KEY), { signal: AbortSignal.timeout(60000) });
      const text = await res.text();
      let j;
      try { j = JSON.parse(text); } catch {
        const code = text.match(/<returnReasonCode>(\d+)</)?.[1] ?? text.match(/"returnReasonCode"\s*:\s*"(\d+)"/)?.[1];
        throw Object.assign(new Error("응답 해석 실패 HTTP " + res.status + " code=" + code), { fatal: code === "22" || code === "12" || code === "30" });
      }
      const rc = j.response?.header?.resultCode;
      if (j.OpenAPI_ServiceResponse) {
        const h = j.OpenAPI_ServiceResponse.cmmMsgHeader;
        throw Object.assign(new Error("API 오류 " + h.returnReasonCode + " " + h.returnAuthMsg), { fatal: true });
      }
      if (rc !== "00") throw Object.assign(new Error("resultCode " + rc + " " + j.response?.header?.resultMsg), { fatal: rc === "22" });
      return j.response.body;
    } catch (e) {
      if (e.fatal) throw e;
      console.warn("  재시도 " + (a + 1) + ": " + e.message);
      await sleep(2000 * (a + 1));
    }
  }
  throw new Error("4번 시도 모두 실패: " + JSON.stringify(params));
}

fs.mkdirSync(DIR, { recursive: true });
const empty = new Set(fs.existsSync(EMPTY_FILE) ? JSON.parse(fs.readFileSync(EMPTY_FILE, "utf8")) : []);
const days = [];
for (let d = new Date(start.slice(0, 4) + "-" + start.slice(4, 6) + "-" + start.slice(6) + "T00:00:00Z"); ; d.setUTCDate(d.getUTCDate() + 1)) {
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, "");
  if (ymd > end) break;
  const w = d.getUTCDay();
  if (w === 0 || w === 6) continue;
  days.push(ymd);
}
let saved = 0, skipped = 0, holidays = 0;
const t0 = Date.now();
try {
  for (const ymd of days) {
    const fp = path.join(DIR, ymd + ".json.gz");
    if (fs.existsSync(fp) || empty.has(ymd)) { skipped++; continue; }
    const first = await call({ basDt: ymd, numOfRows: PAGE, pageNo: 1 });
    const total = Number(first.totalCount);
    let items = [].concat(first.items?.item ?? []);
    for (let p = 2; (p - 1) * PAGE < total; p++) {
      await sleep(DELAY_MS);
      const b = await call({ basDt: ymd, numOfRows: PAGE, pageNo: p });
      items = items.concat([].concat(b.items?.item ?? []));
    }
    if (total === 0) {
      if (ymd < recentCut) { empty.add(ymd); fs.writeFileSync(EMPTY_FILE, JSON.stringify([...empty].sort())); }
      holidays++;
    } else {
      if (items.length !== total) throw new Error(ymd + " 건수 불일치: totalCount " + total + " / 받은 " + items.length);
      fs.writeFileSync(fp, zlib.gzipSync(JSON.stringify({ basDt: ymd, totalCount: total, fetchedAt: new Date().toISOString(), items })));
      saved++;
    }
    if ((saved + holidays) % 50 === 0) console.log("  " + ymd + " 저장 " + saved + " / 휴장 " + holidays + " / 건너뜀 " + skipped + " / 호출 " + calls + " / " + ((Date.now() - t0) / 60000).toFixed(1) + "분");
    await sleep(DELAY_MS);
  }
  console.log("[완료] " + start + "~" + end + " 저장 " + saved + "일, 휴장 " + holidays + "일, 이미 있음 " + skipped + "일, 호출 " + calls + "건, " + ((Date.now() - t0) / 60000).toFixed(1) + "분");
} catch (e) {
  console.error("[중단] " + e.message + " (저장 " + saved + "일, 호출 " + calls + "건) — 다시 실행하면 이어받습니다");
  process.exit(2);
}
