import type { Metadata } from "next";
import { runScreen } from "@/lib/investor-detail-screen";
import { dayText, kstHourText, parsePeriod, type JointResult } from "@/lib/joint-buying";
import { JointList } from "./joint-list";
import { HowToRead, TestResult } from "./notes";
import { RetryButton } from "./retry-button";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "외국인·투신·사모 동시 매수 - TockTock",
  description: "외국인, 투신, 사모펀드가 같은 날 함께 순매수한 국내 종목을 모았습니다. 판단은 직접 하세요.",
};

/** 지난 값을 새 값처럼 보여 주지 않는다 */
function Notices({ data }: { data: JointResult }) {
  const last = data.dates[data.dates.length - 1];
  const inside = data.partial.filter((p) => p.date < last);
  const coming = data.partial.filter((p) => p.date > last);
  const box = "mt-3 max-w-2xl rounded-lg border border-amber-500/60 px-3 py-2 text-sm leading-relaxed";
  return (
    <>
      {data.stale && (
        <p className={`${box} font-semibold`}>
          새 자료가 며칠째 들어오지 않았습니다. {dayText(last)}까지의 지난 숫자로 봐 주세요.
        </p>
      )}
      {coming.length > 0 && (
        <p className={box}>
          {coming.map((p) => dayText(p.date)).join(", ")} 자료는 아직 일부 종목만 들어와 넣지 않았습니다.
        </p>
      )}
      {inside.length > 0 && (
        <p className={box}>
          {inside.map((p) => dayText(p.date)).join(", ")} 자료는 일부 종목만 들어와 계산에서 뺐습니다.
        </p>
      )}
      {!data.capAt && (
        <p className={box}>종목 이름을 불러오지 못해 코드로 보여 드립니다. 시가총액도 비어 있습니다.</p>
      )}
    </>
  );
}

export default async function JointBuyingPage({ searchParams }: { searchParams: Promise<{ days?: string | string[] }> }) {
  const { days } = await searchParams;
  const period = parsePeriod(Array.isArray(days) ? days[0] : days);
  const data = await runScreen(period).catch((e) => {
    console.error("[joint-buying]", e);
    return null;
  });

  return (
    <div className="mx-auto max-w-[1100px] px-4 py-8 sm:px-8 sm:py-12">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">외국인·투신·사모 동시 매수</h1>
      <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
        외국인, 투신(투자신탁 펀드), 사모펀드가 <b className="text-foreground">같은 날 함께</b> 순매수한 종목입니다. 순매수는 산 금액에서 판
        금액을 뺀 값입니다.
      </p>
      {data ? (
        <>
          <p className="mt-2 text-sm text-muted-foreground">
            {data.dates.length > 1 && `${dayText(data.dates[0])} ~ `}
            {dayText(data.dates[data.dates.length - 1])} · 최근 {data.dates.length}거래일
            {data.collectedAt && ` · ${kstHourText(data.collectedAt)}에 받음`}
          </p>
          <Notices data={data} />
          <TestResult />
          <JointList key={period} data={data} />
          <HowToRead data={data} />
        </>
      ) : (
        <div className="mt-8 rounded-lg bg-muted/50 px-4 py-6 text-sm">
          <p>자료를 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>
          <RetryButton />
        </div>
      )}
    </div>
  );
}
