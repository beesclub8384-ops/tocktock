import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  formatPrice,
  getTrendBuyDetail,
  HOLD_REASON,
  parseTrendBuySymbol,
  linesAt,
  STATE_LABEL,
  TRIM_REASON,
} from "@/lib/trend-buy";
import { TrendChart } from "./trend-chart";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ symbol: string }> };

async function load(params: Props["params"]) {
  const symbol = parseTrendBuySymbol((await params).symbol);
  return symbol ? getTrendBuyDetail(symbol) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const d = await load(params).catch(() => null);
  return { title: `${d?.name ?? "종목"} 추세선 매수가 - TockTock`, robots: { index: false, follow: false } };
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

export default async function TrendBuyDetailPage({ params }: Props) {
  const d = await load(params);
  if (!d) notFound();
  const price = (v: number | null | undefined) => formatPrice(v, d.market);
  const has = !d.hold && d.buy1 !== undefined && d.buy2 !== undefined;
  const down = (v: number) => {
    const g = (v / d.price - 1) * 100;
    return g < 0 ? `지금보다 ${Math.abs(g).toFixed(g < -99 ? 1 : 0)}% 아래` : `지금 종가가 ${((1 - d.price / v) * 100).toFixed(0)}% 더 낮음`;
  };

  return (
    <div className="mx-auto max-w-[1100px] px-4 py-10 sm:px-8 sm:py-14">
      <Link href="/trend-buy" className="text-sm text-muted-foreground underline-offset-2 hover:underline">
        ← 추세선 매수가 전체
      </Link>
      <h1 className="mt-3 text-3xl font-bold tracking-tight">{d.name}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {d.symbol.replace(/\.(KS|KQ)$/, "")} · {dot(d.date)} 종가 {price(d.price)}
      </p>

      {has ? (
        <>
          <dl className="mt-6 grid grid-cols-2 gap-3 sm:max-w-xl">
            {[
              { t: "1차 매수선", v: d.buy1! },
              { t: "2차 매수선", v: d.buy2! },
            ].map((x) => (
              <div key={x.t} className="rounded-xl border border-border p-4">
                <dt className="text-sm text-muted-foreground">{x.t}</dt>
                <dd className="mt-1 whitespace-nowrap text-xl font-bold tabular-nums sm:text-2xl">{price(x.v)}</dd>
                <dd className="mt-0.5 text-sm text-muted-foreground">{down(x.v)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-[15px]">
            지금 위치: <b>{d.state ? STATE_LABEL[d.state] : "–"}</b>
            {d.price > d.buy1! * 3 && (
              <span className="mt-1 block text-sm text-muted-foreground">
                주가가 매수선의 3배를 넘습니다. 선과 너무 멀어 참고하기 어렵습니다.
              </span>
            )}
          </p>
        </>
      ) : (
        <p className="mt-6 max-w-2xl rounded-xl border border-border p-4 text-[15px] leading-relaxed">
          <b>매수선을 내지 않았습니다.</b> {d.hold ? HOLD_REASON[d.hold] : ""}
        </p>
      )}

      <TrendChart detail={d} />

      {has && (
        <section className="mt-10 max-w-xl">
          <h2 className="text-xl font-bold tracking-tight">앞으로의 매수선</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            지금 기울기를 그대로 늘린 값입니다. 매일 다시 긋기 때문에 실제 값은 달라집니다.
          </p>
          <table className="mt-3 w-full text-[15px] tabular-nums">
            <thead>
              <tr className="border-b border-border text-right text-sm text-muted-foreground">
                <th className="py-2 text-left font-normal">날짜</th>
                <th className="py-2 font-normal">1차</th>
                <th className="py-2 font-normal">2차</th>
              </tr>
            </thead>
            <tbody>
              {[d.date, ...nextQuarterEnds(d.date)].map((day, i) => {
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
      )}

      {d.lows.length > 0 && (
        <section className="mt-10 max-w-2xl">
          <h2 className="text-xl font-bold tracking-tight">{has ? "기준이 된 과거 저점" : "지난 저점"}</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {d.k !== undefined &&
              (d.k < 1
                ? `이 저점들은 당시 중심선의 ${Math.round(d.k * 100)}% 자리(가운데 값)에 있었습니다. `
                : "이 저점들은 당시 중심선과 비슷하거나 더 높았습니다. 이럴 때는 중심선을 넘겨 잡지 않습니다. ")}
            &lsquo;그 뒤&rsquo;는 반등이 확인된 날부터 1년 동안 그 저점보다 더 내려갔는지입니다.
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-[13px] sm:text-sm tabular-nums">
              <thead>
                <tr className="border-b border-border text-right text-muted-foreground">
                  <th className="py-2 text-left font-normal">저점일</th>
                  <th className="py-2 font-normal">종가</th>
                  <th className="py-2 font-normal">중심선 대비</th>
                  <th className="hidden py-2 font-normal sm:table-cell">확인일</th>
                  <th className="py-2 font-normal">그 뒤</th>
                </tr>
              </thead>
              <tbody>
                {[...d.lows].reverse().map((l) => (
                  <tr key={l[0]} className="border-b border-border/60 text-right">
                    <td className="py-2 text-left">{dot(l[0])}</td>
                    <td className="py-2">{price(l[1])}</td>
                    <td className="py-2">{l[4] === null ? "–" : `${Math.round(l[4] * 100)}%`}</td>
                    <td className="hidden py-2 sm:table-cell">{dot(l[2])}</td>
                    <td className="py-2">{LOW_RESULT[l[5]]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <p className="mt-10 max-w-2xl text-xs leading-relaxed text-muted-foreground">
        {d.trim ? `계산에 쓴 자료: ${dot(d.start)}부터. ${TRIM_REASON[d.trim]}` : `계산에 쓴 자료: ${dot(d.start)}부터 (받을 수 있는 가장 오래된 가격).`}{" "}
        가격 출처: Yahoo Finance 분할 반영 종가(배당 미반영). 매수선은 바닥을 맞힌 값이 아니며, 닿은 뒤에도 더 떨어질 수 있습니다. 이 화면은
        투자 권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.
      </p>
    </div>
  );
}
