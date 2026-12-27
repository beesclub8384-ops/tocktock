/**
 * 개미 동향 — 개인투자자가 실제로 샀는지 팔았는지(행동)를 먼저, 댓글 분위기(말)는 자료가 있을 때만 보여 준다.
 *
 * 자료: Supabase (ant_* 표). /api/cron/ant-trend-collect, /api/cron/ant-trend-classify 가 매일 채운다.
 * 예측은 하지 않는다. 계산은 lib/ant-trend/view.ts, 운영 정보는 비밀번호로 막은 /ant-trend/status 에 있다.
 */
import type { ReactNode } from "react";
import { AI_PAUSED } from "@/lib/ant-trend/classify";
import { loadTrend, type TrendData } from "@/lib/ant-trend/page-data";
import { behaviorFor, confirmedThrough, kstDate, moodFor, quadrantFor } from "@/lib/ant-trend/summary-core";
import {
  MIN_COMMENTS_FOR_MOOD,
  QUADRANT_LABEL,
  SENTIMENT_GUIDE,
  SENTIMENT_LABEL,
  type FundsDailyRow,
  type Quadrant,
  type Sentiment,
  type SummaryRow,
} from "@/lib/ant-trend/types";
import { daysApart, fiveDay, fundView, indivTotal, money, netText, shortDate, upDown, type FundKey, type FundView } from "@/lib/ant-trend/view";
import { FlowChart } from "./flow-chart";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "개미 동향 | TockTock",
  description: "개인투자자가 주식을 샀는지 팔았는지, 빚과 대기 자금은 얼마인지 봅니다.",
};

const RED = "text-red-600 dark:text-red-400";
const BLUE = "text-blue-600 dark:text-blue-400";
const tone = (v: number | null | undefined) => (!v ? "" : v > 0 ? RED : BLUE);
const dayOnly = (d: string) => shortDate(d).replace(/\(.*/, "");
const pct = (v: number | null) => (v == null ? "자료 없음" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`);

function Section({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="text-xl font-bold tracking-tight">{title}</h2>
      {sub && <p className="mt-1 text-sm text-muted-foreground">{sub}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border bg-muted/50 p-4 text-sm leading-relaxed">{children}</p>;
}

function Fold({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="mt-4 rounded-lg border">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">{label}</summary>
      <div className="border-t px-4 py-3">{children}</div>
    </details>
  );
}

const TH = "whitespace-nowrap py-2 pl-3 text-right font-medium first:pl-0 first:text-left";
const TD = "whitespace-nowrap py-2 pl-3 text-right first:pl-0 first:text-left";

export default async function AntTrendPage() {
  const data = await loadTrend();
  const lastMarket = data.market?.at(-1)?.date ?? null;
  const lastFunds = data.funds?.at(-1)?.date ?? null;
  const today = kstDate(new Date());
  const age = lastMarket ? daysApart(lastMarket, today) : 0;
  const fundsAge = lastFunds ? daysApart(lastFunds, today) : 0; // 원래 하루 이상 늦게 나온다

  return (
    <div className="mx-auto max-w-[900px] px-4 pb-36 pt-12 sm:px-8 sm:pt-20">
      <header>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">개미 동향</h1>
        <p className="mt-2 text-muted-foreground">
          개인투자자가 주식을 샀는지 팔았는지, 빚과 대기 자금은 얼마인지 봅니다. 앞날을 예측하지 않습니다.
        </p>
        {lastMarket && (
          <p className="mt-2 text-sm text-muted-foreground">
            매매 자료 {shortDate(lastMarket)}까지{lastFunds && ` · 자금 자료 ${shortDate(lastFunds)}까지`}
          </p>
        )}
        {age > 5 && (
          <p className="mt-3 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
            마지막 매매 자료가 {age}일 전 것입니다. 긴 휴장이거나 갱신이 늦어진 것일 수 있습니다.
          </p>
        )}
        {fundsAge > 7 && (
          <p className="mt-3 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
            마지막 자금 자료(예탁금·신용융자 등)가 {fundsAge}일 전 것입니다. 갱신이 늦어진 것일 수 있습니다.
          </p>
        )}
      </header>

      <Trades market={data.market} />
      <Funds rows={data.funds} />
      <Mood mood={data.mood} market={data.market} today={today} />

      <Section title="알아 둘 점">
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li>&quot;개인&quot;에는 큰 금액을 굴리는 개인도 들어 있습니다.</li>
          <li>누군가 판 주식은 다른 누군가가 산 것입니다. 이 숫자만으로 마음이나 앞으로의 주가를 알 수는 없습니다.</li>
          <li>매매 자료: 한국투자증권 시장별 투자자매매동향(코스피·코스닥). 당일 값은 저녁에 받은 것이라 다음 날 조금 바뀔 수 있습니다.</li>
          <li>자금 자료: 금융투자협회 통계(FreeSIS 또는 공공데이터포털). 하루 이상 늦게 나옵니다.</li>
          <li>이 화면은 투자 권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.</li>
        </ul>
      </Section>
    </div>
  );
}

/* ───────────────────────── 매매 ───────────────────────── */

function Trades({ market }: { market: TrendData["market"] }) {
  if (!market?.length) {
    return (
      <div className="mt-8">
        <Notice>
          {market ? "매매 자료를 아직 받지 못했습니다." : "매매 자료를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요."}
        </Notice>
      </div>
    );
  }
  const f = fiveDay(market);
  const last = market[market.length - 1];
  const provisional = kstDate(last.updated_at) === last.date;
  const recent = upDown(market.slice(-20));
  const all = upDown(market);

  return (
    <>
      <section className="mt-8 rounded-2xl border bg-card p-5 sm:p-7">
        {f ? (
          <>
            <h2 className="text-sm text-muted-foreground">
              최근 5거래일 · {shortDate(f.from)}~{shortDate(f.to)}
            </h2>
            <p className="mt-2 text-2xl font-bold leading-snug sm:text-3xl">
              개인은 <span className={`whitespace-nowrap ${tone(f.sum)}`}>{netText(f.sum)}</span>
            </p>
            <p className="mt-3 text-sm leading-relaxed sm:text-base">
              {f.sum === 0
                ? "산 금액과 판 금액이 같습니다."
                : f.sum > 0
                  ? `판 금액보다 산 금액이 ${money(f.sum)} 많았다는 뜻입니다.`
                  : `산 금액보다 판 금액이 ${money(f.sum)} 많았다는 뜻입니다.`}
              {f.kospiChgPct != null &&
                ` 같은 기간 코스피는 ${Math.abs(f.kospiChgPct).toFixed(1)}% ${f.kospiChgPct >= 0 ? "올랐습니다" : "내렸습니다"}.`}
            </p>
            <dl className="mt-5 grid gap-x-6 gap-y-3 border-t pt-4 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">코스피</dt>
                <dd className={`font-semibold tabular-nums ${tone(f.kospi)}`}>{netText(f.kospi)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">코스닥</dt>
                <dd className={`font-semibold tabular-nums ${tone(f.kosdaq)}`}>{netText(f.kosdaq)}</dd>
              </div>
            </dl>
            {f.sum !== 0 && (
              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                얼마나 큰 편인가요? 최근 {f.comparedWith}거래일의 5일 합계 중 이보다 더 많이 {f.sum > 0 ? "산" : "판"} 때가{" "}
                <b className="text-foreground">{f.biggerSameSide}번</b> 있었습니다.
              </p>
            )}
            {provisional && (
              <p className="mt-2 text-xs text-muted-foreground">{shortDate(last.date)} 값은 잠정치라 다음 날 조금 바뀔 수 있습니다.</p>
            )}
          </>
        ) : (
          <p className="text-sm">
            {market.length < 5 ? "아직 5거래일치 자료가 모이지 않아" : "최근 5거래일 가운데 값이 빠진 날이 있어"} 합계를 내지 않았습니다.
          </p>
        )}
      </section>

      <Section title="개인은 언제 사고팔았나" sub="위는 코스피, 아래는 그날 개인이 사고판 차이(코스피+코스닥)입니다.">
        <FlowChart
          points={market.map((m) => ({ date: m.date, close: m.kospi_close, chgPct: m.kospi_chg_pct, net: indivTotal(m) }))}
        />
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <UpDownCard title={`최근 ${recent.days}거래일`} r={recent} />
          <UpDownCard title={`전체 ${all.days}거래일 (${market[0].date.slice(0, 7).replace("-", "년 ").replace(/ 0?(\d+)$/, " $1월")}부터)`} r={all} />
        </div>
        <p className="mt-3 text-sm text-muted-foreground">지나온 횟수일 뿐, 다음에도 그렇다는 뜻은 아닙니다. 지수가 그대로인 날과 값이 없는 날은 세지 않습니다.</p>

        <Fold label="최근 10거래일 숫자 보기">
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <caption className="sr-only">최근 10거래일 지수 등락률과 개인 순매수</caption>
              <thead className="border-b text-muted-foreground">
                <tr>
                  <th scope="col" className={TH}>날짜</th>
                  <th scope="col" className={TH}>코스피</th>
                  <th scope="col" className={`${TH} hidden sm:table-cell`}>코스닥</th>
                  <th scope="col" className={TH}>개인 합계</th>
                </tr>
              </thead>
              <tbody>
                {market.slice(-10).reverse().map((m) => {
                  const t = indivTotal(m);
                  return (
                    <tr key={m.date} className="border-b last:border-0">
                      <th scope="row" className={`${TD} font-normal`}>{shortDate(m.date)}</th>
                      <td className={`${TD} ${tone(m.kospi_chg_pct)}`}>{pct(m.kospi_chg_pct)}</td>
                      <td className={`${TD} hidden sm:table-cell ${tone(m.kosdaq_chg_pct)}`}>{pct(m.kosdaq_chg_pct)}</td>
                      <td className={`${TD} ${tone(t)}`}>{netText(t)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Fold>
      </Section>
    </>
  );
}

function UpDownCard({ title, r }: { title: string; r: ReturnType<typeof upDown> }) {
  const line = (label: string, n: number, of: number, side: string, color: string) => (
    <div>
      <p>
        {label} {of}일 중 <b>{n}일</b>은 개인이 {side}
      </p>
      <div className="mt-1.5 h-2 rounded bg-muted" aria-hidden>
        <div className={`h-2 rounded ${color}`} style={{ width: `${of ? (n / of) * 100 : 0}%` }} />
      </div>
    </div>
  );
  return (
    <div className="rounded-lg border p-4 text-sm">
      <h3 className="text-muted-foreground">{title}</h3>
      <div className="mt-3 space-y-4">
        {line("코스피가 오른", r.upSold, r.up, "순매도", "bg-blue-600 dark:bg-blue-400")}
        {line("코스피가 내린", r.downBought, r.down, "순매수", "bg-red-600 dark:bg-red-400")}
      </div>
    </div>
  );
}

/* ───────────────────────── 자금 ───────────────────────── */

const FUND_CARDS: { key: FundKey; name: string; what: string }[] = [
  { key: "deposit_eok", name: "예탁금", what: "주식을 사려고 증권 계좌에 넣어 두었거나, 팔고 아직 찾지 않은 돈입니다." },
  {
    key: "credit_total_eok",
    name: "신용융자",
    what: "증권사에서 빌려 주식을 산 돈입니다. 줄어도 스스로 갚은 것인지 강제로 팔린 것인지는 알 수 없습니다.",
  },
  { key: "unpaid_eok", name: "미수금", what: "주식을 사고 아직 치르지 못한 돈입니다." },
  {
    key: "forced_sale_eok",
    name: "반대매매 (하루)",
    what: "미수금을 제때 못 갚아 증권사가 강제로 판 금액입니다. 신용융자 쪽은 들어 있지 않습니다.",
  },
];

function Spark({ v, bars, name }: { v: FundView; bars: boolean; name: string }) {
  const W = 300;
  const H = 64;
  const vals = v.points.map((p) => p.v);
  if (vals.length < 2) return null;
  const hi = Math.max(...vals);
  const lo = bars ? 0 : Math.min(...vals);
  const y = (n: number) => 4 + ((hi - n) / (hi - lo || 1)) * (H - 8);
  const step = W / vals.length;
  const x = (i: number) => step * (i + 0.5);
  const max = v.points.find((p) => p.v === hi)!;
  const min = v.points.find((p) => p.v === Math.min(...vals))!;
  return (
    <figure className="mt-3">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="block h-16 w-full"
        role="img"
        aria-label={`${name} ${shortDate(v.points[0].date)}부터 ${shortDate(v.date)}까지. 가장 많을 때 ${money(hi)}, 가장 적을 때 ${money(min.v)}`}
      >
        {bars ? (
          vals.map((n, i) => (
            <rect key={i} x={x(i) - step * 0.38} width={step * 0.76} y={y(n)} height={Math.max(1, y(0) - y(n))} fill="currentColor" fillOpacity={0.55} />
          ))
        ) : (
          <path
            d={vals.map((n, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(n).toFixed(1)}`).join("")}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <figcaption className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {shortDate(v.points[0].date)}부터 · 가장 많을 때 {money(hi)}({dayOnly(max.date)}) · 가장 적을 때 {money(min.v)}({dayOnly(min.date)})
      </figcaption>
    </figure>
  );
}

function Funds({ rows }: { rows: FundsDailyRow[] | null }) {
  const cards = FUND_CARDS.map((c) => ({ ...c, v: rows ? fundView(rows, c.key) : null }));
  const has = cards.some((c) => c.v);
  return (
    <Section
      title="빚과 대기 자금"
      sub={
        rows && has
          ? `${rows.length}거래일치 자료라 긴 흐름은 알 수 없습니다. 선 그림의 세로축은 0부터가 아니라서 변화가 실제보다 커 보일 수 있습니다.`
          : undefined
      }
    >
      {!has ? (
        <Notice>{rows ? "자금 자료를 아직 받지 못했습니다." : "자금 자료를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요."}</Notice>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {cards.map(({ key, name, what, v }) => (
            <div key={key} className="rounded-lg border p-4">
              <h3 className="text-sm text-muted-foreground">
                {name}
                {v && ` · ${shortDate(v.date)}`}
              </h3>
              <p className="mt-1 text-2xl font-bold tabular-nums">{v ? money(v.value) : "자료 없음"}</p>
              {v && key !== "forced_sale_eok" && v.change != null && (
                <p className="mt-1 text-sm">
                  5거래일 전보다 {v.change === 0 ? "그대로입니다" : `${money(v.change)} ${v.change > 0 ? "늘었습니다" : "줄었습니다"}`}
                </p>
              )}
              {v && <Spark v={v} bars={key === "forced_sale_eok"} name={name} />}
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{what}</p>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

/* ───────────────────────── 댓글 ───────────────────────── */

const SHOWN: Sentiment[] = ["positive", "negative"];

/** 이틀 넘게 지난 결과는 "지금"으로 보여 주지 않는다 */
const MOOD_FRESH_DAYS = 2;

function Mood({ mood, market, today }: { mood: SummaryRow | null; market: TrendData["market"]; today: string }) {
  if (!mood || daysApart(mood.date, today) > MOOD_FRESH_DAYS) {
    return (
      <Section title="댓글 분위기">
        <Notice>
          지금은 댓글 분위기를 보여 드리지 않습니다. 댓글은 매일 모으고 있지만,{" "}
          {AI_PAUSED ? "긍정과 부정으로 나누는 일을 쉬고 있습니다." : "최근 댓글을 아직 긍정과 부정으로 나누지 못했습니다."}
          {mood &&
            ` 마지막으로 나눈 날은 ${shortDate(mood.date)}이고 긍정 ${mood.bright_count}개, 부정 ${mood.dark_count}개였습니다. 지금 분위기가 아닙니다.`}
        </Notice>
      </Section>
    );
  }
  const m = moodFor(mood.category_counts);
  const beh = market ? behaviorFor(mood.date, market, confirmedThrough(market.map((x) => x.updated_at))) : null;
  const active = quadrantFor(beh?.side ?? null, m.side);
  const total = m.bright + m.dark;
  return (
    <Section
      title={`댓글 분위기 (${shortDate(mood.date)})`}
      sub="댓글을 쓰는 사람은 개인투자자의 일부입니다. 종목토론방은 삼성전자·SK하이닉스와 지수 상품 3개의 글 제목만 모읍니다."
    >
      <div className="space-y-2">
        {SHOWN.map((c) => {
          const n = c === "positive" ? m.bright : m.dark;
          return (
            <div key={c} className="flex items-center gap-3 text-sm">
              <div className="w-10 shrink-0">{SENTIMENT_LABEL[c]}</div>
              <div className="h-3 flex-1 rounded bg-muted">
                <div className={`h-3 rounded ${c === "positive" ? "bg-red-500" : "bg-blue-500"}`} style={{ width: `${total ? (n / total) * 100 : 0}%` }} />
              </div>
              <div className="w-24 shrink-0 text-right tabular-nums">
                {n}개 ({total ? Math.round((n / total) * 100) : 0}%)
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        긍정 = {SENTIMENT_GUIDE.positive}. 부정 = {SENTIMENT_GUIDE.negative}. 시장 방향과 관계없는 글은 세지 않습니다.
      </p>
      {active ? (
        <div className="mt-6 grid grid-cols-2 gap-2 text-sm">
          {(["bright_sell", "bright_buy", "dark_sell", "dark_buy"] as Quadrant[]).map((q) => (
            <div key={q} className={`rounded-lg border p-3 ${q === active ? "border-2 border-foreground bg-muted" : "text-muted-foreground"}`}>
              <div className="font-semibold">{QUADRANT_LABEL[q].title}</div>
              <div className="mt-1 text-xs">{QUADRANT_LABEL[q].desc}</div>
              {q === active && <div className="mt-2 text-xs font-bold">이날 댓글과 최근 5거래일 매매를 견주면 여기입니다</div>}
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-6">
          <Notice>
            {total < MIN_COMMENTS_FOR_MOOD
              ? `댓글이 ${total}개뿐이라 어느 쪽이 많은지 판정하지 않았습니다(최소 ${MIN_COMMENTS_FOR_MOOD}개).`
              : m.side === "even"
                ? "긍정과 부정이 같은 수라 판정하지 않았습니다."
                : !market
                  ? "매매 자료를 불러오지 못해 댓글과 견주지 않았습니다."
                  : beh?.sumEok === 0
                    ? "최근 5거래일에 산 금액과 판 금액이 같아 판정하지 않았습니다."
                    : "휴장일이거나 매매 자료가 아직 없어 댓글과 견주지 않았습니다."}
          </Notice>
        </div>
      )}
      {SHOWN.filter((c) => mood.samples?.[c]?.length).map((c) => (
        <Fold key={c} label={`${SENTIMENT_LABEL[c]} 댓글 예시`}>
          <ul className="space-y-2 text-sm">
            {mood.samples[c]!.map((x, i) => (
              <li key={i} className="break-words">
                “{x.text}” <span className="text-xs text-muted-foreground">· {x.source}</span>
              </li>
            ))}
          </ul>
        </Fold>
      ))}
    </Section>
  );
}
