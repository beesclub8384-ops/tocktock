import type { Metadata } from "next";
import { Suspense } from "react";
import { FlowView } from "./flow-view";
import { Guide } from "./guide";
import { ScanList } from "./scan-list";

export const metadata: Metadata = {
  title: "투자자 동향 추적 - TockTock",
  description: "이 종목을 누가 사고 누가 팔았는지, 주가와 함께 봅니다.",
};

export default function InvestorFlowPage() {
  return (
    // [contain:inline-size]: 표가 페이지 폭을 밀어내지 않게 한다 (휴대폰에서 오른쪽이 잘리던 문제)
    <div className="mx-auto max-w-[1100px] px-4 py-6 [word-break:keep-all] [contain:inline-size] sm:px-8 sm:py-10">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">투자자 동향 추적</h1>
      <p className="mt-1 text-[15px] text-muted-foreground">누가 사고 누가 팔았는지, 주가와 함께 봅니다.</p>
      <Suspense fallback={<div className="min-h-[900px]" />}>
        <FlowView />
        <ScanList />
      </Suspense>
      <Guide />
    </div>
  );
}
