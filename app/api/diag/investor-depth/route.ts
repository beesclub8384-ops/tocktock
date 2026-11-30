/**
 * 임시 점검용 — FHPTJ04160001 이 과거 어디까지 주는지 확인. 확인 후 삭제한다.
 */
import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { fetchInvestorDetailPage } from "@/lib/investor-detail";
import { getKisToken } from "@/lib/kis-client";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ACCESS_HASH = "85b62c66aa914dbcd98ce182af026067275b625a8f2fc3be8e5a1becf4f64fa9";
const DATES = ["20251128", "20231130", "20211130", "20161130", "20111130", "20060630", "20010629"];

export async function GET(request: Request) {
  const k = new URL(request.url).searchParams.get("k") ?? "";
  if (createHash("sha256").update(k).digest("hex") !== ACCESS_HASH) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const token = await getKisToken();
  const out: unknown[] = [];
  for (const code of ["005930", "247540"]) {
    for (const d of DATES) {
      try {
        const rows = await fetchInvestorDetailPage(code, d, token);
        const s = rows[rows.length - 1] ?? rows[0];
        out.push({
          code, requested: d, rows: rows.length,
          oldest: rows[0]?.date ?? null, newest: rows[rows.length - 1]?.date ?? null,
          sampleNewest: s ? { date: s.date, close: s.close, trustQty: s.trustQty, privateQty: s.privateQty, foreignQty: s.foreignQty, pensionQty: s.pensionQty } : null,
        });
      } catch (e) {
        out.push({ code, requested: d, error: e instanceof Error ? e.message : String(e) });
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  return NextResponse.json({ results: out });
}
