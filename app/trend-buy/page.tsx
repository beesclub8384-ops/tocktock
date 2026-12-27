import type { Metadata } from "next";
import { getTrendBuyList } from "@/lib/trend-buy";
import { HowItWorks, StaleNotice, TestResult } from "./notes";
import { StockTable } from "./stock-table";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "추세선 매수가 - TockTock",
  description: "종목마다 오랜 흐름으로 추세선을 긋고, 과거 저점 자리로 매수선을 계산합니다.",
  robots: { index: false, follow: false },
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function TrendBuyPage({ searchParams }: Props) {
  const query = await searchParams;
  const data = await getTrendBuyList().catch((e) => {
    console.error("trend-buy list", e);
    return null;
  });
  const initial = Object.fromEntries(Object.entries(query).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));

  return (
    <div className="mx-auto max-w-[1100px] px-4 py-8 sm:px-8 sm:py-12">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">추세선 매수가</h1>
      <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
        오랜 추세선 위에서, 과거에 저점이 나왔던 자리를 오늘 가격으로 옮긴 것이 매수선입니다.
      </p>
      {data ? (
        <>
          <StaleNotice meta={data.meta} />
          <TestResult />
          <StockTable rows={data.rows} krDate={data.meta.krDate} usDate={data.meta.usDate} initial={initial} />
          <HowItWorks meta={data.meta} />
        </>
      ) : (
        <p className="mt-8 rounded-lg bg-muted/50 px-4 py-6 text-sm">
          계산 결과를 아직 받지 못했습니다. 잠시 후 다시 열어 주세요.
        </p>
      )}
    </div>
  );
}
