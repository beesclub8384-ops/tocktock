import type { Metadata } from "next";
import Link from "next/link";
import { runScreen, SCREEN_PERIODS, type ScreenPeriod, type ScreenRow } from "@/lib/investor-detail-screen";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "외국인·투신·사모 동시 매수 - TockTock",
  description: "외국인, 투신, 사모펀드가 함께 순매수한 국내 종목을 모았습니다. 판단은 직접 하세요.",
};

type SortKey = "total" | "streak";

/** 억원 표기: 10억 미만은 소수 첫째 자리까지 */
function eok(v: number): string {
  const abs = Math.abs(v);
  const s = abs >= 10 ? Math.round(abs).toLocaleString("ko-KR") : abs.toFixed(1);
  return `${v < 0 ? "-" : ""}${s}억`;
}

function pct(v: number | null): string {
  if (v == null) return "–";
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function capText(v: number | null): string {
  if (v == null) return "–";
  if (v >= 1e12) return `${(v / 1e12).toFixed(1)}조`;
  return `${Math.round(v / 1e8).toLocaleString("ko-KR")}억`;
}

function md(iso: string | null): string {
  if (!iso) return "–";
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
}

function daysSince(iso: string): number {
  const kstNow = new Date(Date.now() + 9 * 3600 * 1000);
  const today = Date.UTC(kstNow.getUTCFullYear(), kstNow.getUTCMonth(), kstNow.getUTCDate());
  return Math.round((today - Date.parse(`${iso}T00:00:00Z`)) / 86_400_000);
}

export default async function JointBuyingPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; sort?: string }>;
}) {
  const sp = await searchParams;
  const d = Number(sp.days ?? "5");
  const period: ScreenPeriod = (SCREEN_PERIODS as readonly number[]).includes(d) ? (d as ScreenPeriod) : 5;
  const sort: SortKey = sp.sort === "streak" ? "streak" : "total";

  let result: Awaited<ReturnType<typeof runScreen>> | null = null;
  let error: string | null = null;
  try {
    result = await runScreen(period);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }

  const rows: ScreenRow[] = result
    ? [...result.rows].sort((a, b) =>
        sort === "streak" ? b.streak - a.streak || b.totalEok - a.totalEok : b.totalEok - a.totalEok
      )
    : [];
  const stale = result?.endDate ? daysSince(result.endDate) > 4 : false;
  const href = (p: number, s: SortKey) => `/joint-buying?days=${p}${s === "streak" ? "&sort=streak" : ""}`;

  return (
    // [contain:inline-size]: 가로로 긴 표가 페이지 폭을 밀어내지 않게 한다 (모바일 잘림 방지)
    <div className="mx-auto max-w-[1100px] px-4 py-20 [contain:inline-size] sm:px-8">
      <header>
        <h1 className="text-4xl font-bold tracking-tight">외국인·투신·사모 동시 매수</h1>
        <p className="mt-2 text-muted-foreground">
          외국인, 투신, 사모펀드가 함께 순매수한 종목을 모았습니다. 판단은 직접 하세요.
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {result
            ? `기간 ${md(result.startDate)} ~ ${md(result.endDate)} (최근 ${period}거래일) · 해당 종목 ${result.count}개 · 대상 약 750종목 · 출처 한국투자증권(한국거래소 자료와 대조 완료) · 평일 저녁 자동 갱신`
            : "불러오는 중 문제가 생겼습니다"}
        </p>
      </header>

      {error && (
        <div className="mt-4 rounded-lg border-2 border-red-500 bg-red-500/10 p-3 text-sm">
          <b>데이터를 불러오지 못했습니다.</b> {error}
        </div>
      )}
      {(stale || result?.namesNote) && (
        <div className="mt-4 space-y-1 rounded-lg border-2 border-amber-500 bg-amber-500/10 p-3 text-sm">
          {stale && (
            <p>
              <b>갱신이 멈춘 것 같습니다.</b> 마지막 날짜가 {result?.endDate}입니다.
            </p>
          )}
          {result?.namesNote && <p>{result.namesNote} (종목코드로 표시합니다)</p>}
        </div>
      )}

      {/* ── 기간·정렬 선택 ── */}
      <div className="mt-6 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">기간</span>
        {SCREEN_PERIODS.map((p) => (
          <Link
            key={p}
            href={href(p, sort)}
            className={`rounded-md border px-3 py-1 ${p === period ? "border-foreground bg-foreground text-background" : "border-border"}`}
          >
            {p === 1 ? "하루" : `${p}일`}
          </Link>
        ))}
        <span className="ml-4 text-muted-foreground">정렬</span>
        {(
          [
            ["total", "합계 금액순"],
            ["streak", "연속일순"],
          ] as const
        ).map(([k, label]) => (
          <Link
            key={k}
            href={href(period, k)}
            className={`rounded-md border px-3 py-1 ${k === sort ? "border-foreground bg-foreground text-background" : "border-border"}`}
          >
            {label}
          </Link>
        ))}
      </div>

      {/* ── 결과 표 ── */}
      <div className="mt-4 overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[860px] whitespace-nowrap text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left">종목</th>
              <th className="px-3 py-2 text-right">시총</th>
              <th className="px-3 py-2 text-right">기간 등락</th>
              <th className="px-3 py-2 text-right">외국인</th>
              <th className="px-3 py-2 text-right">투신</th>
              <th className="px-3 py-2 text-right">사모</th>
              <th className="px-3 py-2 text-right">셋 합계</th>
              <th className="px-3 py-2 text-right">셋 다 산 날</th>
              <th className="px-3 py-2 text-right">연속</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && !error && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-muted-foreground">
                  이 기간에 셋이 함께 순매수한 종목이 없습니다.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.code} className="border-t border-border">
                <td className="px-3 py-2">
                  <a
                    href={`https://m.stock.naver.com/domestic/stock/${r.code}/total`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium hover:underline"
                  >
                    {r.name}
                  </a>
                  <span className="ml-1 text-xs text-muted-foreground">
                    {r.code}
                    {r.market ? ` · ${r.market === "KOSPI" ? "코스피" : "코스닥"}` : ""}
                  </span>
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{capText(r.marketCap)}</td>
                <td
                  className={`px-3 py-2 text-right tabular-nums ${r.changePct == null ? "" : r.changePct > 0 ? "text-red-500" : r.changePct < 0 ? "text-blue-500" : ""}`}
                >
                  {pct(r.changePct)}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{eok(r.foreignEok)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{eok(r.trustEok)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{eok(r.privateEok)}</td>
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{eok(r.totalEok)}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {r.daysAllThree}/{period}일
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{r.streak}일</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── 보는 법 ── */}
      <section className="mt-10 space-y-3 text-sm leading-relaxed">
        <h2 className="text-xl font-bold">이 표를 보는 법</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b>뽑는 기준</b>: 고른 기간 동안 외국인, 투신(투자신탁), 사모펀드의 순매수 금액을 각각 더했을 때 셋 다
            0보다 큰 종목입니다.
          </li>
          <li>
            <b>셋 다 산 날</b>: 그 기간 중 하루 단위로 셋이 모두 순매수였던 날 수입니다. 예를 들어 &quot;4/5일&quot;은
            5일 중 4일을 셋이 함께 샀다는 뜻입니다.
          </li>
          <li>
            <b>연속</b>: 가장 최근 거래일부터 거꾸로 세어, 셋이 모두 순매수인 날이 며칠 이어졌는지입니다.
          </li>
          <li>
            <b>금액 단위</b>: 억원입니다. 순매수 = 산 금액 − 판 금액입니다.
          </li>
          <li>
            <b>대상</b>: 시가총액 1조원 이상 종목과, 시가총액 500억~1조원 중 거래가 활발한 종목을 합쳐 약
            750종목입니다. 국내 전 종목은 아닙니다.
          </li>
          <li>
            <b>날짜</b>: 장 마감 직후 숫자는 나중에 바뀌는 일이 있어, 하루 지난 숫자만 씁니다. 평일 저녁
            9~10시대에 갱신하며, 오늘 장 숫자는 내일 저녁에 들어옵니다.
          </li>
          <li>
            이 표는 &quot;누가 샀는가&quot;를 보여줄 뿐입니다. 이렇게 뽑힌 종목이 그 뒤에 올랐는지는 아직 검증 중입니다.
          </li>
        </ul>
      </section>
    </div>
  );
}
