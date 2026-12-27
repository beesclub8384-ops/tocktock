import type { Metadata } from "next";
import { getTrendBuyList } from "@/lib/trend-buy";
import { HowItWorks, StaleNotice, TestResult } from "./notes";
import { StockTable } from "./stock-table";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "추세선 매수가 - TockTock",
  description: "종목마다 상장 뒤 전체 흐름으로 추세선을 긋고, 과거 저점 자리로 매수선을 계산합니다.",
  robots: { index: false, follow: false },
};

export default async function TrendBuyPage() {
  const data = await getTrendBuyList().catch((e) => {
    console.error("trend-buy list", e);
    return null;
  });

  return (
    <div className="mx-auto max-w-[1100px] px-4 py-12 sm:px-8 sm:py-16">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">추세선 매수가</h1>
      <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
        종목마다 추세선을 긋고, 과거에 저점이 나왔던 자리를 지금 가격으로 옮겼습니다. 그 자리가 매수선입니다. 종목을 누르면 차트와
        앞으로의 매수선을 볼 수 있습니다.
      </p>
      {data ? (
        <>
          <StaleNotice meta={data.meta} />
          <TestResult />
          <StockTable rows={data.rows} />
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
