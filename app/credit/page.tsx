import type { Metadata } from "next";
import { CreditDashboard } from "@/components/credit-dashboard";

export const metadata: Metadata = {
  title: "빚투 현황 | TockTock",
  description: "개인투자자가 증권사에서 빌려 주식을 산 돈이 얼마인지, 늘고 있는지, 시장 크기에 비해 많은지 봅니다.",
};

export default function CreditPage() {
  return (
    // [contain:inline-size] — <main> 이 flex 항목이라, 없으면 폰에서 본문이 화면보다 넓어질 수 있다
    <div className="mx-auto max-w-4xl break-keep px-4 py-10 [contain:inline-size] sm:px-8 sm:py-16">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">빚투 현황</h1>
      <p className="mt-2 text-muted-foreground">개인투자자가 증권사에서 빌려 주식을 산 돈이 얼마나 되는지 봅니다.</p>
      <CreditDashboard />
    </div>
  );
}
