import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  formatPrice,
  gapText,
  getTrendBuyDetail,
  HOLD_REASON,
  isStale,
  linesAt,
  parseTrendBuySymbol,
  shortPrice,
  signed,
  STATE_LABEL,
  TRIM_REASON,
  type TrendBuyDetail,
  type TrendBuyTouch,
} from "@/lib/trend-buy";
import { BackLink } from "../back-link";
import { StaleBox } from "../notes";
import { TrendChart } from "./trend-chart";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ symbol: string }> };

async function load(params: Props["params"]) {
  const symbol = parseTrendBuySymbol((await params).symbol);
  return symbol ? getTrendBuyDetail(symbol) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const d = await load(params).catch(() => null);
  return { title: `${d?.detail.name ?? "종목"} 추세선 매수가 - TockTock`, robots: { index: false, follow: false } };
}

/** 마지막 종가 날짜부터 앞으로 네 분기의 마지막 날 */
function nextQuarterEnds(from: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  let y = d.getUTCFullYear();
  let q = Math.floor(d.getUTCMonth() / 3);
  while (out.length < 4) {
    const end = new Date(Date.UTC(y, q * 3 + 3, 0));
    if (end.getTime() - d.getTime() > 20 * 86400000) out.push(end.toISOString().slice(0, 10));
    q += 1;
    if (q > 3) {
      q = 0;
      y += 1;
    }
  }
  return out;
}

const dot = (day: string) => day.replaceAll("-", ".");
const LOW_RESULT = { kept: "1년 지켜짐", broken: "더 내려감", wait: "1년 안 됨" } as const;
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** 석 달 전에 계산했을 매수선 */
function threeMonthsAgo(d: TrendBuyDetail) {
  const day = (Date.parse(d.date) - Date.parse(d.start)) / 86400000 - 91;
  const q = d.h?.findLast((v) => v[0] <= day);
  return q && q[1] !== null ? q : null;
}

/** 지금 자리를 풀어 쓴 말 (좋다·나쁘다를 단정하지 않는다) */
function Where({ d }: { d: TrendBuyDetail }) {
  const [p, b1, b2] = [d.price!, d.buy1!, d.buy2!];
  const lastLow = d.lows[d.lows.length - 1];
  const more: string[] = [];
  if (b1 / b2 < 1.03) more.push("두 매수선이 거의 같은 가격이라 사실상 한 선입니다.");
  if (b1 / b2 > 1.6) more.push("두 매수선의 차이가 큽니다. 저점마다 깊이가 많이 달랐다는 뜻이라, 1차만 보고 정하기 어렵습니다.");
  if (d.state === "below1" && p < b1 * 0.75) more.push(`1차에서 샀다면 이미 ${Math.round((1 - p / b1) * 100)}% 내려온 자리입니다. 실적과 뉴스를 먼저 확인해 주세요.`);
  if (p > b1 * 3) more.push("종가가 1차의 3배를 넘습니다. 선과 너무 멀어 참고하기 어렵습니다.");
  if ((d.slope ?? 0) > 0.6) more.push(`추세선이 한 해에 ${Math.round(d.slope! * 100)}%씩 오르는 기울기입니다. 이렇게 가파른 흐름은 오래 이어지기 어렵습니다.`);
  const text = {
    wait: "아직 1차 매수선보다 많이 높습니다.",
    near: "1차 매수선 바로 위까지 내려와 있습니다.",
    below1: "1차보다 낮고 2차보다 높습니다.",
    below2: "두 매수선보다 모두 낮습니다. 싸진 것일 수도, 오랜 흐름이 깨진 것일 수도 있습니다. 실적과 뉴스를 먼저 확인해 주세요.",
  }[d.state!];
  return (
    <div className={`mt-3 rounded-xl border px-4 py-3 text-[15px] leading-relaxed ${d.state === "below2" || p < b1 * 0.75 ? "border-amber-500/60" : "border-border"}`}>
      <p>
        <b>{STATE_LABEL[d.state!]}.</b> {text}
      </p>
      {d.state === "below2" && (
        <p className="mt-1 text-sm text-muted-foreground">
          {(d.under2 ?? 0) > 1 && `오늘 선 기준으로 ${d.under2!.toLocaleString()}거래일째 2차보다 아래입니다. `}
          {lastLow && (p < lastLow[1] ? `지난번 저점(${dot(lastLow[0])}, ${formatPrice(lastLow[1], d.market)})보다도 낮습니다.` : `지난번 저점(${dot(lastLow[0])}, ${formatPrice(lastLow[1], d.market)})보다는 높습니다.`)}
        </p>
      )}
      {more.map((m) => (
        <p key={m} className="mt-1 text-sm text-muted-foreground">
          {m}
        </p>
      ))}
    </div>
  );
}

/** 종가와 매수선을 높은 가격부터 차례로. 지금 자리가 순서로 보인다 */
function Ladder({ d }: { d: TrendBuyDetail }) {
  const ago = threeMonthsAgo(d);
  const rows = [
    { t: "지금 종가", v: d.price!, c: "var(--foreground)", now: true, ago: null as number | null },
    { t: "1차 매수선", v: d.buy1!, c: "#2f7fd6", now: false, ago: ago?.[1] ?? null },
    { t: "2차 매수선", v: d.buy2!, c: "#8b5cf6", now: false, ago: ago?.[2] ?? null },
  ].sort((a, b) => b.v - a.v);
  return (
    <ul className="mt-5 max-w-2xl divide-y divide-border/60 rounded-xl border border-border">
      {rows.map((r) => (
        <li key={r.t} className={`flex items-center gap-2 px-3 py-3 sm:gap-3 sm:px-4 ${r.now ? "bg-muted/60" : ""}`}>
          <span className="h-8 w-1.5 shrink-0 rounded-full" style={{ background: r.c }} />
          <span className="w-[4.25rem] shrink-0 whitespace-nowrap text-[13px] sm:w-[4.75rem] sm:text-sm">{r.t}</span>
          <span className="min-w-0 flex-1 text-right">
            <b className={`block whitespace-nowrap tabular-nums sm:text-2xl ${r.v >= 1e6 ? "text-base" : "text-lg"}`}>{formatPrice(r.v, d.market)}</b>
            {!r.now && r.ago !== null && <span className="block whitespace-nowrap text-xs text-muted-foreground">석 달 전 {shortPrice(r.ago, d.market)}</span>}
          </span>
          <span className="w-[6.1rem] shrink-0 whitespace-nowrap text-right text-[13px] sm:w-28 sm:text-sm">{r.now ? "" : gapText(d.price!, r.v)}</span>
        </li>
      ))}
    </ul>
  );
}

function Summary({ n, list, since, years }: { n: 1 | 2; list: TrendBuyTouch[]; since: string; years: number }) {
  const done = list.filter((t) => t[2] !== null);
  const up = done.filter((t) => t[2]! > 0).length;
  if (list.length === 0)
    return (
      <li>
        매수선을 계산할 수 있었던 {since.slice(0, 4)}년 {Number(since.slice(5, 7))}월부터 지금까지, 위에 있다가 {n}차로 내려온 적이 없습니다.
        {years < 3 && " 기간이 짧아 판단하기 어렵습니다."}
      </li>
    );
  return (
    <li>
      <b>
        {n}차에 {list.length}번
      </b>{" "}
      닿았습니다.
      {done.length > 0 && ` 1년이 지난 ${done.length}번 가운데 ${up}번 올랐고, 가장 내렸을 때는 산 값보다 ${Math.abs(Math.min(...done.map((t) => t[3])) * 100).toFixed(0)}% 낮았습니다.`}
      {done.length >= 5 && ` 1년 뒤 수익률의 가운데 값은 ${signed(median(done.map((t) => t[2]!)))}입니다.`}
      {done.length < 5 && " 횟수가 적어 참고만 해 주세요."}
    </li>
  );
}

export default async function TrendBuyDetailPage({ params }: Props) {
  const found = await load(params);
  if (!found) notFound();
  const { detail: d, current } = found;
  const price = (v: number | null | undefined) => formatPrice(v, d.market);
  const has = !d.hold && d.price !== null && d.buy1 !== undefined && d.buy2 !== undefined;
  const base = current ? (d.market === "US" ? current.usDate : current.krDate) : null;
  // 매수선을 낼 수 있었던 첫날 (그 전은 자료가 모자라 "닿은 적 없음"이라고 말할 수 없다)
  const first = d.h?.find((q) => q[1] !== null);
  const since = first ? new Date(Date.parse(d.start) + first[0] * 86400000).toISOString().slice(0, 10) : d.date;
  const years = (Date.parse(d.date) - Date.parse(since)) / 86400000 / 365.25;
  const steep = (d.slope ?? 0) > 0.6;
  const hits = [...(d.t1 ?? []).map((t) => ({ t, n: 1 })), ...(d.t2 ?? []).map((t) => ({ t, n: 2 }))].sort((a, b) => (a.t[0] < b.t[0] ? 1 : a.t[0] > b.t[0] ? -1 : a.n - b.n));
  const hitRow = (h: (typeof hits)[number]) => (
    <tr key={`${h.n}${h.t[0]}`} className="border-b border-border/60 text-right">
      <td className="py-2 text-left">{dot(h.t[0])}</td>
      <td className="py-2">{h.n}차</td>
      <td className="whitespace-nowrap py-2 pl-2">{price(h.t[1])}</td>
      <td className="whitespace-nowrap py-2 pl-2 font-semibold">{h.t[2] === null ? "아직" : signed(h.t[2])}</td>
      <td className="py-2 pl-2">{signed(h.t[3])}</td>
    </tr>
  );
  const hitHead = (
    <thead>
      <tr className="border-b border-border text-right text-xs text-muted-foreground">
        <th className="py-2 text-left font-normal">산 날</th>
        <th className="py-2 font-normal">선</th>
        <th className="py-2 pl-2 font-normal">산 값</th>
        <th className="py-2 pl-2 font-normal">1년 뒤</th>
        <th className="py-2 pl-2 font-normal">최대 하락</th>
      </tr>
    </thead>
  );

  return (
    <div className="mx-auto max-w-[1100px] px-4 py-6 sm:px-8 sm:py-10">
      <BackLink />
      <h1 className="mt-1 text-3xl font-bold tracking-tight">{d.name}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {d.symbol.replace(/\.(KS|KQ)$/, "")} · {dot(d.date)} 종가 기준{d.price === null && " (종가 확인 중)"}
      </p>
      {current && isStale(current.updatedAt, base) && <StaleBox />}
      {base && d.date < base && (
        <p className="mt-2 text-sm text-muted-foreground">
          다른 종목은 {dot(base)} 종가까지 반영됐지만, 이 종목은 {dot(d.date)} 값까지만 있습니다.
        </p>
      )}

      {has ? (
        <div className="lg:grid lg:grid-cols-2 lg:gap-4">
          <Ladder d={d} />
          <div className="lg:mt-2">
            <Where d={d} />
          </div>
        </div>
      ) : (
        <p className="mt-5 max-w-2xl rounded-xl border border-border p-4 text-[15px] leading-relaxed">
          <b>매수선을 내지 않았습니다.</b> {d.hold ? HOLD_REASON[d.hold] : ""}
        </p>
      )}

      {d.price !== null && <TrendChart detail={d} />}

      {has && (
        <div className={d.t1 ? "lg:grid lg:grid-cols-[3fr_2fr] lg:gap-10" : "max-w-xl"}>
          {d.t1 && <section className="mt-10">
            <h2 className="text-xl font-bold tracking-tight">예전에 매수선에 닿았을 때</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px] leading-relaxed">
              {!first ? (
                <li>매수선을 이제 막 낼 수 있게 된 종목이라 아직 기록이 없습니다.</li>
              ) : hits.length === 0 ? (
                <li>
                  매수선을 계산할 수 있었던 {since.slice(0, 4)}년 {Number(since.slice(5, 7))}월부터 지금까지, 1차로도 2차로도 내려온 적이 없습니다.
                  {years < 3 && " 기간이 짧아 판단하기 어렵습니다."}
                </li>
              ) : (
                <>
                  <Summary n={1} list={d.t1} since={since} years={years} />
                  <Summary n={2} list={d.t2 ?? []} since={since} years={years} />
                </>
              )}
            </ul>
            {hits.length > 0 && (
              <>
                <table className="mt-3 w-full text-[13px] tabular-nums sm:text-sm">
                  {hitHead}
                  <tbody>{hits.slice(0, 6).map(hitRow)}</tbody>
                </table>
                {hits.length > 6 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer py-1 text-sm text-muted-foreground">이전 {hits.length - 6}번 더 보기</summary>
                    <table className="w-full text-[13px] tabular-nums sm:text-sm">
                      {hitHead}
                      <tbody>{hits.slice(6).map(hitRow)}</tbody>
                    </table>
                  </details>
                )}
              </>
            )}
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              그날 전까지의 자료만으로 계산한 매수선 기준입니다. 선 아래로 내려온 다음 거래일 종가에 샀다고 보고 비용 0.3%를 뺐습니다. ‘아직’은 1년이 안 된 것입니다. 한 번 닿은 뒤
              반년 안에 다시 닿은 것은 세지 않았습니다. 최대 하락은 산 뒤 1년 안에 가장 내렸을 때입니다. 앞으로도 같다는 뜻은 아닙니다.
            </p>
          </section>}

          <section className="mt-10">
            <h2 className="text-xl font-bold tracking-tight">앞으로의 매수선</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              <b className="text-foreground">주가 예상이 아닙니다.</b> 오늘 그은 선을 그대로 늘린 값입니다. 매일 다시 긋기 때문에 실제 매수선은 달라집니다.
              {steep && " 기울기가 너무 가팔라 다음 분기까지만 적었습니다."}
            </p>
            <table className="mt-3 w-full text-[13px] tabular-nums sm:text-[15px]">
              <thead>
                <tr className="border-b border-border text-right text-xs text-muted-foreground">
                  <th className="py-2 text-left font-normal">날짜</th>
                  <th className="py-2 font-normal">1차</th>
                  <th className="py-2 font-normal">2차</th>
                </tr>
              </thead>
              <tbody>
                {[d.date, ...nextQuarterEnds(d.date).slice(0, steep ? 1 : 4)].map((day, i) => {
                  const l = linesAt(d, day);
                  return (
                    <tr key={day} className="border-b border-border/60 text-right">
                      <td className="py-2 text-left">{i === 0 ? `${dot(day)} (최근)` : dot(day)}</td>
                      <td className="whitespace-nowrap py-2 pl-3 font-semibold">{price(l?.buy1)}</td>
                      <td className="whitespace-nowrap py-2 pl-3">{price(l?.buy2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {d.lows.length > 0 && (
        <details className="mt-10 max-w-2xl rounded-xl border border-border px-4 py-3">
          <summary className="cursor-pointer font-bold">
            {has ? "매수선의 기준이 된 과거 저점" : "지난 저점"} {d.lows.length}개
          </summary>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {d.k !== undefined &&
              (d.k < 1
                ? `이 저점들은 당시 추세선의 ${Math.round(d.k * 100)}% 자리(가운데 값)에 있었습니다. `
                : "이 저점들은 당시 추세선과 비슷하거나 더 높았습니다. 이럴 때는 추세선을 넘겨 잡지 않습니다. ")}
            저점은 반등이 확인된 뒤에야 알 수 있습니다. &lsquo;그 뒤&rsquo;는 확인된 날부터 1년 동안 저점이 지켜졌는지이고, 매수 성적이 아닙니다.
          </p>
          <table className="mt-2 w-full text-[13px] tabular-nums sm:text-sm">
            <thead>
              <tr className="border-b border-border text-right text-xs text-muted-foreground">
                <th className="py-2 text-left font-normal">저점일</th>
                <th className="py-2 font-normal">종가</th>
                <th className="py-2 font-normal">당시 추세선의</th>
                <th className="hidden py-2 font-normal sm:table-cell">확인된 날</th>
                <th className="py-2 font-normal">그 뒤</th>
              </tr>
            </thead>
            <tbody>
              {[...d.lows].reverse().map((l) => (
                <tr key={l[0]} className="border-b border-border/60 text-right last:border-0">
                  <td className="py-2 text-left">{dot(l[0])}</td>
                  <td className="py-2">{price(l[1])}</td>
                  <td className="py-2">{l[4] === null ? "–" : `${Math.round(l[4] * 100)}%`}</td>
                  <td className="hidden py-2 sm:table-cell">{dot(l[2])}</td>
                  <td className="py-2">{LOW_RESULT[l[5]]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      <p className="mt-8 max-w-2xl text-xs leading-relaxed text-muted-foreground">
        {d.trim ? `계산에 쓴 자료: ${dot(d.start)}부터. ${TRIM_REASON[d.trim]}` : `계산에 쓴 자료: ${dot(d.start)}부터 (받을 수 있는 가장 오래된 가격).`}{" "}
        {d.fix?.length ? `가격이 이어지지 않던 ${d.fix.length}곳은 네이버 수정주가에 맞춰 이었습니다. ` : ""}
        가격 출처: Yahoo Finance 분할 반영 종가(배당 미반영). 매수선은 바닥을 맞힌 값이 아니며, 닿은 뒤에도 더 떨어질 수 있습니다. 이 화면은
        투자 권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.
      </p>
    </div>
  );
}
