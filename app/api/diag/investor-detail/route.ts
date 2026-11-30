/**
 * 임시 점검용 — 종목별 투자자매매동향(일별) FHPTJ04160001 시험 호출.
 * 투신·사모·외국인 순매수 필드가 실제로 오는지, 몇 일치가 오는지, 금액 단위가 무엇인지 확인한다.
 * 확인이 끝나면 이 파일은 삭제한다. 키·토큰은 응답에 절대 담지 않는다.
 */
import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { getKisToken } from "@/lib/kis-client";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const KIS_BASE = "https://openapi.koreainvestment.com:9443";
const ACCESS_HASH = "6c6a29995a9aaa41ebd81585287036ee6bdd9a109bc11d81e6ad1f3171c835ca";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Row = Record<string, string>;

const num = (v: string | undefined) => {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

function kstToday(): string {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

async function callDetail(token: string, code: string, date: string, trCont: string) {
  const params = new URLSearchParams({
    FID_COND_MRKT_DIV_CODE: "J",
    FID_INPUT_ISCD: code,
    FID_INPUT_DATE_1: date,
    FID_ORG_ADJ_PRC: "",
    FID_ETC_CLS_CODE: "",
  });
  const res = await fetch(
    `${KIS_BASE}/uapi/domestic-stock/v1/quotations/investor-trade-by-stock-daily?${params}`,
    {
      headers: {
        authorization: `Bearer ${token}`,
        appkey: process.env.KIS_APP_KEY ?? "",
        appsecret: process.env.KIS_APP_SECRET ?? "",
        tr_id: "FHPTJ04160001",
        tr_cont: trCont,
        custtype: "P",
        "Content-Type": "application/json",
      },
      cache: "no-store",
    }
  );
  const j = (await res.json().catch(() => ({}))) as {
    rt_cd?: string;
    msg_cd?: string;
    msg1?: string;
    output?: unknown;
    output1?: unknown;
    output2?: unknown;
  };
  return { httpStatus: res.status, trContHeader: res.headers.get("tr_cont"), j };
}

async function callBasic(token: string, code: string) {
  const params = new URLSearchParams({ FID_COND_MRKT_DIV_CODE: "J", FID_INPUT_ISCD: code });
  const res = await fetch(
    `${KIS_BASE}/uapi/domestic-stock/v1/quotations/inquire-investor?${params}`,
    {
      headers: {
        authorization: `Bearer ${token}`,
        appkey: process.env.KIS_APP_KEY ?? "",
        appsecret: process.env.KIS_APP_SECRET ?? "",
        tr_id: "FHKST01010900",
        custtype: "P",
        "Content-Type": "application/json",
      },
      cache: "no-store",
    }
  );
  const j = (await res.json().catch(() => ({}))) as { rt_cd?: string; msg1?: string; output?: Row[] };
  return { httpStatus: res.status, j };
}

const GROUPS: { name: string; qty: string; amt: string }[] = [
  { name: "외국인", qty: "frgn_ntby_qty", amt: "frgn_ntby_tr_pbmn" },
  { name: "투신", qty: "ivtr_ntby_qty", amt: "ivtr_ntby_tr_pbmn" },
  { name: "사모", qty: "pe_fund_ntby_vol", amt: "pe_fund_ntby_tr_pbmn" },
  { name: "기관계", qty: "orgn_ntby_qty", amt: "orgn_ntby_tr_pbmn" },
  { name: "연기금", qty: "fund_ntby_qty", amt: "fund_ntby_tr_pbmn" },
  { name: "개인", qty: "prsn_ntby_qty", amt: "prsn_ntby_tr_pbmn" },
];

async function probe(token: string, code: string, date: string) {
  const pages: unknown[] = [];
  let allRows: Row[] = [];
  let output1Keys: string[] = [];
  let rowKeys: string[] = [];
  let trCont = "";
  let reqDate = date;
  let firstError: unknown = null;

  for (let p = 1; p <= 3; p++) {
    const r = await callDetail(token, code, reqDate, trCont);
    const j = r.j;
    if (j.rt_cd !== "0") {
      firstError = { page: p, httpStatus: r.httpStatus, rt_cd: j.rt_cd, msg_cd: j.msg_cd, msg1: j.msg1 };
      break;
    }
    const o1 = j.output1 ?? j.output;
    const o2 = j.output2;
    const rows = (Array.isArray(o2) ? o2 : Array.isArray(o1) ? o1 : []) as Row[];
    if (p === 1) {
      output1Keys = o1 && !Array.isArray(o1) ? Object.keys(o1 as object) : [];
      rowKeys = rows[0] ? Object.keys(rows[0]) : [];
    }
    const dates = rows.map((x) => x.stck_bsop_date).filter(Boolean).sort();
    pages.push({
      page: p,
      requestedDate: reqDate,
      sentTrCont: trCont || "(empty)",
      responseTrCont: r.trContHeader,
      rows: rows.length,
      oldest: dates[0] ?? null,
      newest: dates[dates.length - 1] ?? null,
    });
    allRows = allRows.concat(rows);
    await sleep(150);
    if (r.trContHeader === "M" || r.trContHeader === "F") {
      trCont = "N";
    } else if (dates[0]) {
      // 연속조회 표시가 없으면 가장 오래된 날짜 하루 전으로 다시 요청 (대체 방식)
      const d = new Date(`${dates[0].slice(0, 4)}-${dates[0].slice(4, 6)}-${dates[0].slice(6, 8)}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 1);
      reqDate = d.toISOString().slice(0, 10).replace(/-/g, "");
      trCont = "";
    } else break;
  }

  // 날짜 중복 제거
  const byDate = new Map<string, Row>();
  for (const r of allRows) if (r.stck_bsop_date) byDate.set(r.stck_bsop_date, r);
  const uniq = [...byDate.values()].sort((a, b) => b.stck_bsop_date.localeCompare(a.stck_bsop_date));

  // 단위 판정: 금액 ÷ 수량 ÷ 종가 (거래가 활발한 최근 3일)
  const unitCheck = uniq.slice(0, 3).map((r) => {
    const close = num(r.stck_clpr);
    const g: Record<string, unknown> = { date: r.stck_bsop_date, close };
    for (const gr of GROUPS) {
      const q = num(r[gr.qty]);
      const a = num(r[gr.amt]);
      g[gr.name] = {
        qty: q,
        amt: a,
        amtPerShareOverClose: q && a != null && close ? Number((a / q / close).toExponential(3)) : null,
      };
    }
    return g;
  });

  // 기존 FHKST01010900 과 비교
  const basic = await callBasic(token, code);
  let compare: unknown = { error: { httpStatus: basic.httpStatus, rt_cd: basic.j.rt_cd, msg1: basic.j.msg1 } };
  if (basic.j.rt_cd === "0") {
    const b = new Map((basic.j.output ?? []).map((r) => [r.stck_bsop_date, r]));
    let same = 0;
    let diff = 0;
    const diffs: unknown[] = [];
    for (const r of uniq) {
      const o = b.get(r.stck_bsop_date);
      if (!o) continue;
      const fields = ["frgn_ntby_qty", "orgn_ntby_qty", "prsn_ntby_qty"];
      const ok = fields.every((f) => num(o[f]) === num(r[f]));
      if (ok) same++;
      else {
        diff++;
        if (diffs.length < 5)
          diffs.push({
            date: r.stck_bsop_date,
            new: fields.map((f) => num(r[f])),
            old: fields.map((f) => num(o[f])),
          });
      }
    }
    compare = { overlappingDates: same + diff, sameDates: same, diffDates: diff, diffSamples: diffs };
  }

  return {
    code,
    error: firstError,
    pages,
    uniqueDays: uniq.length,
    oldestDay: uniq[uniq.length - 1]?.stck_bsop_date ?? null,
    newestDay: uniq[0]?.stck_bsop_date ?? null,
    output1Keys,
    rowKeys,
    unitCheck,
    compareWithFHKST01010900: compare,
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const k = url.searchParams.get("k") ?? "";
  if (createHash("sha256").update(k).digest("hex") !== ACCESS_HASH) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const date = url.searchParams.get("date") ?? kstToday();
  try {
    const token = await getKisToken();
    const samsung = await probe(token, "005930", date);
    const ecopro = await probe(token, "247540", date);
    return NextResponse.json({ ranAt: new Date().toISOString(), date, results: [samsung, ecopro] });
  } catch (e) {
    return NextResponse.json({ error: String(e instanceof Error ? e.message : e) }, { status: 500 });
  }
}
