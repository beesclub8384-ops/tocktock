import type { Metadata } from "next";
import { getTrendBuyList } from "@/lib/trend-buy";
import { getAlertStatus, type AlertStatus } from "@/lib/trend-alert";
import { AlertTestButton } from "./alert-line";
import { HowItWorks, StaleNotice, TestResult } from "./notes";
import { StockTable } from "./stock-table";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "추세선 매수가 - TockTock",
  description: "종목마다 반등과 하락이 가장 많이 나온 평행선 두 개와 저점선을 긋고, 지금 종가가 어디쯤인지 보여 줍니다.",
  robots: { index: false, follow: false },
};

const kst = (iso: string) =>
  new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

function AlertLine({ status }: { status: AlertStatus | null }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
      <span>
        {!status
          ? "텔레그램 알림 상태를 확인하지 못했습니다."
          : status.connected
            ? `텔레그램 알림 연결됨${status.lastSentAt ? `, 마지막으로 보낸 때 ${kst(status.lastSentAt)}` : ", 아직 보낸 알림 없음"}`
            : "텔레그램 알림이 아직 연결되지 않았습니다."}
      </span>
      <AlertTestButton connected={status?.connected ?? false} />
      {status?.connected && status.lastError && <span className="w-full text-amber-700 dark:text-amber-400">지난번 알림을 보내지 못했습니다: {status.lastError}</span>}
    </div>
  );
}

export default async function TrendBuyPage() {
  const [data, alert] = await Promise.all([
    getTrendBuyList().catch((e) => {
      console.error("trend-buy list", e);
      return null;
    }),
    getAlertStatus().catch((e) => {
      console.error("trend-buy alert status", e);
      return null;
    }),
  ]);
  return (
    <div className="mx-auto max-w-[1100px] px-4 py-8 sm:px-8 sm:py-12">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">추세선 매수가</h1>
      <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
        주가가 가장 여러 번 튕겨 나온 평행선 두 개(터널)와, 그 아래 저점선을 긋습니다. 지금 종가가 어느 선에 가까운지 볼 수 있습니다.
      </p>
      {data ? (
        <>
          <StaleNotice meta={data.meta} />
          <AlertLine status={alert} />
          <TestResult />
          <StockTable rows={data.rows} krDate={data.meta.krDate} usDate={data.meta.usDate} />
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
