import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  exactPrice,
  formatPrice,
  gapText,
  getTrendBuyDetail,
  HOLD_REASON,
  isStale,
  linesAt,
  mondayOf,
  parseTrendBuySymbol,
  recentName,
  recentPlace,
  signedPercent,
  slopeText,
  STATE_LABEL,
  TRIM_REASON,
  upDown,
  type TrendBuyDetail,
  type TrendBuyPoint,
  type TrendBuyRecent,
  type TrendBuyState,
  type TrendLines,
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

const dot = (day: string) => day.replaceAll("-", ".");
const COLOR = { lower: "#D85A30", upper: "#7F77DD", low: "#1D9A6C" } as const;
const NAME = { lower: "하단선", upper: "상단선", low: "저점선" } as const;

/** 선이 다 있는 상세. 여기 있는 값은 모두 채워져 있다 */
type Lined = TrendBuyDetail &
  Required<Pick<TrendBuyDetail, "w0" | "sl" | "L" | "U" | "count" | "nl" | "nu" | "base" | "p1" | "p2" | "p3" | "lower" | "upper" | "slope" | "state">> & { price: number };
const hasLines = (d: TrendBuyDetail): d is Lined => !d.hold && d.price !== null && d.lower !== undefined && d.upper !== undefined && d.p1 !== undefined && d.p3 !== undefined && d.state !== undefined;

const STATE_TEXT: Record<TrendBuyState, string> = {
  under: "저점선보다도 낮습니다. 싸진 것일 수도, 오랜 흐름이 깨진 것일 수도 있습니다. 실적과 뉴스를 먼저 확인해 주세요.",
  low: "반등이 가장 많았던 저점선 가까이에 있습니다.",
  between: "하단선 아래로 내려와 있고, 저점선에는 아직 가깝지 않습니다.",
  lower: "터널의 아래쪽인 하단선 가까이에 있습니다.",
  in: "하단선과 상단선 사이에 있습니다.",
  over: "상단선보다 높습니다.",
};

/** 지금 자리를 풀어 쓴 말 (좋다·나쁘다를 단정하지 않는다) */
function Where({ d }: { d: Lined }) {
  const more: string[] = [];
  if (d.state === "between" && typeof d.low !== "number") more.push("이 종목은 하단선 아래에 반등이 모인 자리가 없어 저점선이 없습니다.");
  if (d.price > d.upper * 2) more.push(`종가가 상단선의 ${(d.price / d.upper).toFixed(1)}배입니다. 선과 너무 멀어 참고하기 어렵습니다.`);
  if (d.slope < 0) more.push(`한 해에 ${Math.abs(d.slope * 100).toFixed(1)}%씩 내려가는 선입니다. 시간이 갈수록 더 낮은 가격에서 닿습니다.`);
  else more.push(`선은 한 해에 ${(d.slope * 100).toFixed(1)}%씩 올라갑니다.`);
  if (d.slope > 0.6) more.push("기울기가 매우 가파릅니다. 이런 흐름은 오래 이어지기 어렵습니다.");
  return (
    <div className={`mt-3 rounded-xl border px-4 py-3 text-[15px] leading-relaxed ${d.state === "under" ? "border-amber-500/60" : "border-border"}`}>
      <p>
        <b>{STATE_LABEL[d.state]}.</b> {STATE_TEXT[d.state]}
      </p>
      {more.map((m) => (
        <p key={m} className="mt-1 text-sm text-muted-foreground">
          {m}
        </p>
      ))}
      <p className="mt-1 text-sm text-muted-foreground">
        하단선에서 {d.nl}번 반등하고 상단선에서 {d.nu}번 내려가, 합계 {d.count}번입니다.
        {typeof d.low === "number" && d.nd ? ` 저점선에서는 ${d.nd}번 반등했습니다.` : ""}
      </p>
    </div>
  );
}

/** 맨 위 한 줄: 종가, 저점선, 저점선까지 남은 폭 */
function Summary({ d }: { d: Lined }) {
  const low = d.low;
  const left = typeof low === "number" ? (1 - low / d.price) * 100 : null;
  return (
    <p className="mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[15px] tabular-nums">
      <span>
        종가 <b className="text-xl">{formatPrice(d.price, d.market)}</b>
      </span>
      {left === null ? (
        <span className="text-muted-foreground">저점선이 없는 종목입니다</span>
      ) : (
        <>
          <span>
            장기 저점선 <b className="text-xl" style={{ color: COLOR.low }}>{formatPrice(low, d.market)}</b>
          </span>
          <span>{left > 0 ? `저점선까지 ${left.toFixed(1)}% 남았습니다` : `저점선보다 ${((low! / d.price - 1) * 100).toFixed(1)}% 올라야 선에 닿습니다`}</span>
        </>
      )}
      {left !== null && (
        <span className="w-full text-sm text-muted-foreground">
          {d.slope <= 0
            ? "내려가는 선이라 닿아도 텔레그램으로 알리지 않습니다."
            : left > 0
              ? "주가가 저점선에 닿으면 장이 끝난 뒤 텔레그램으로 알립니다. 최근에 이미 알렸다면 선보다 10% 넘게 올랐다가 다시 닿을 때 알립니다."
              : "이미 저점선 아래라 알림이 쉬고 있습니다. 종가가 선보다 10% 넘게 오른 뒤 다시 닿으면 알립니다."}
        </span>
      )}
    </p>
  );
}

/** 종가와 세 선을 높은 가격부터 차례로. 지금 자리가 순서로 보인다 */
function Ladder({ d }: { d: Pick<TrendLines, "upper" | "lower" | "low"> & Pick<Lined, "price" | "market"> }) {
  const rows = [
    { t: "지금 종가", v: d.price, c: "#8b8b94", now: true },
    { t: "상단선", v: d.upper, c: COLOR.upper, now: false },
    { t: "하단선", v: d.lower, c: COLOR.lower, now: false },
    ...(typeof d.low === "number" ? [{ t: "저점선", v: d.low, c: COLOR.low, now: false }] : []),
  ].sort((a, b) => b.v - a.v);
  return (
    <ul className="mt-2 max-w-2xl divide-y divide-border/60 rounded-xl border border-border">
      {rows.map((r) => (
        <li key={r.t} className={`flex items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-4 ${r.now ? "bg-muted/60" : ""}`}>
          {/* 배경색으로 칠하면 휴대폰의 강제 어두운 화면에서 까맣게 죽는다. 테두리로 그린다 */}
          <span className="h-7 shrink-0 border-l-[6px]" style={{ borderColor: r.c }} />
          <span className="w-[4.25rem] shrink-0 whitespace-nowrap text-[13px] sm:w-[4.75rem] sm:text-sm">{r.t}</span>
          <b className={`min-w-0 flex-1 whitespace-nowrap text-right tabular-nums sm:text-xl ${r.v >= 1e6 ? "text-base" : "text-lg"}`}>{formatPrice(r.v, d.market)}</b>
          <span className="w-[6.6rem] shrink-0 whitespace-nowrap text-right text-[13px] sm:w-32 sm:text-sm">{r.now ? "" : gapText(d.price, r.v)}</span>
        </li>
      ))}
      {d.low === null && <li className="px-3 py-2.5 text-[13px] text-muted-foreground sm:px-4 sm:text-sm">저점선 없음 (하단선 아래에 반등한 자리가 없습니다)</li>}
    </ul>
  );
}

/** 단기선 설명. 방향과 위치를 사실만 적고, 매수 신호로 읽히지 않게 한다 */
function Recent({ d, r }: { d: Lined; r: TrendBuyRecent | undefined }) {
  if (!r) return <p className="mt-2 text-[15px] text-muted-foreground">단기선은 다음 계산부터 나옵니다.</p>;
  const year = typeof d.chg1y === "number" ? `최근 1년 ${signedPercent(d.chg1y)}` : null;
  if (r.hold !== null)
    return (
      <p className="mt-2 max-w-2xl text-[15px] leading-relaxed">
        {year && `${year}. `}
        {dot(r.start)} {r.peak ? "고점" : "저점"}부터 꺾인 자리가 적어 {r.peak ? "내려가는" : "올라가는"} 단기선을 긋지 않았습니다.
      </p>
    );
  const down = r.slope < 0;
  const far = d.price < r.lower * 0.8 || d.price > r.upper * 1.2;
  const notes: string[] = [];
  if (r.pos < 0) notes.push(`하단선 아래는 싸다는 뜻이 아닙니다. ${down ? "선보다 더 빨리 내렸다는 뜻입니다. " : ""}매수 신호가 아닙니다.`);
  if (down && r.pos > 0) notes.push("하락선 위로 벗어난 것은 매수 신호가 아닙니다.");
  if (far) notes.push("지금 가격이 선에서 크게 벗어나, 이 선으로 지금 위치를 판단하기 어렵습니다.");
  if (r.count === 3) notes.push("닿은 횟수가 3번뿐이라 근거가 약한 선입니다.");
  return (
    <>
      <p className="mt-1 max-w-2xl text-[15px] leading-relaxed">
        {down ? "하락" : "상승"} (한 해에 {slopeText(r.slope)}){year && ` · ${year}`} · <b>{recentPlace(d.price, r)}</b>
        {(down ? r.pos > 0 : r.pos < 0) && " · 선을 벗어났습니다"}
      </p>
      {notes.length > 0 && (
        <div className="mt-2 max-w-2xl rounded-xl border border-amber-500/60 px-4 py-3 text-[15px] leading-relaxed">
          {notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </div>
      )}
      <Ladder d={{ ...r, price: d.price, market: d.market }} />
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
        하단선에서 {r.nl}번 반등하고 상단선에서 {r.nu}번 내려가, 합계 {r.count}번입니다. 단기선의 방향은 최근 큰 고점과 저점 중 어디서 시작했는지로 정해지며, 앞으로의 방향을 뜻하지 않습니다. 과거 시험에서 수익 우위가 없었습니다. 텔레그램 알림은 장기 저점선만 봅니다.
      </p>
    </>
  );
}

/** HTS 에 그대로 옮겨 그릴 수 있게 점과 확인 값을 적는다 */
function Points({ d }: { d: TrendLines & Pick<Lined, "date" | "market"> }) {
  const other = d.base === "lower" ? "upper" : "lower";
  const points: [string, TrendBuyPoint, keyof typeof NAME][] = [
    ["①", d.p1, d.base],
    ["②", d.p2, d.base],
    ["③", d.p3, other],
    ...(d.p4 ? [["④", d.p4, "low"] as [string, TrendBuyPoint, "low"]] : []),
  ];
  const now = linesAt(d, d.date)!;
  const check: [string, number][] = [["상단선", now.upper], ["하단선", now.lower], ...(now.low !== null ? [["저점선", now.low] as [string, number]] : [])];
  return (
    <section>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">주봉, 종가선, 로그 눈금, 수정주가로 맞춘 뒤 그려 주세요. {d.onclose === false ? "이 종목은 종가 세 개를 이어서는 합계가 가장 많은 터널이 나오지 않습니다. ①②③은 종가가 아니라 그 주에 선이 지나는 가격입니다." : "점은 모두 그 주의 종가입니다."}</p>
      <table className="mt-3 w-full text-[13px] tabular-nums sm:text-[15px]">
        <thead>
          <tr className="border-b border-border text-right text-xs text-muted-foreground">
            <th className="py-2 text-left font-normal">점</th>
            <th className="py-2 font-normal">날짜</th>
            <th className="py-2 font-normal">월요일 표기</th>
            <th className="py-2 font-normal">종가</th>
          </tr>
        </thead>
        <tbody>
          {points.map(([t, p, k]) => (
            <tr key={t} className="border-b border-border/60 text-right">
              <td className="whitespace-nowrap py-2 text-left">
                <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: COLOR[k] }} />
                {t} {NAME[k]}
              </td>
              <td className="whitespace-nowrap py-2">{dot(p[0])}</td>
              <td className="whitespace-nowrap py-2 text-muted-foreground">{dot(mondayOf(p[0]))}</td>
              <td className="whitespace-nowrap py-2 font-semibold">{exactPrice(p[1], d.market)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-[15px] leading-relaxed">
        <li>①과 ②를 이으면 {NAME[d.base]}입니다.</li>
        <li>그 선을 복사해 ③에 놓으면 {NAME[other]}입니다.</li>
        {d.p4 && <li>한 번 더 복사해 ④에 놓으면 저점선입니다.</li>}
      </ol>
      <p className="mt-3 text-[15px] leading-relaxed">
        <b>맞게 그렸는지 확인:</b> {dot(d.date)} 자리에서 {check.map(([t, v]) => `${t} ${exactPrice(v, d.market)}`).join(", ")}이면 됩니다.
      </p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        HTS에 따라 주봉 날짜를 그 주의 월요일로 적기도 합니다. 증권사마다 수정주가 기준이 조금 달라 종가가 다를 수 있습니다. 종가가 다르면 선도 달라집니다.
      </p>
    </section>
  );
}

function Touches({ d }: { d: Lined }) {
  const groups: [keyof typeof NAME, string, TrendBuyPoint[]][] = [
    ["low", "장기 저점선에서 반등", d.td ?? []],
    ["lower", "장기 하단선에서 반등", d.tl ?? []],
    ["upper", "장기 상단선에서 하락", d.tu ?? []],
  ];
  return (
    <div className="mt-2 max-w-2xl space-y-2">
      {groups
        .filter((g) => g[2].length > 0)
        .map(([k, t, list]) => (
          <details key={k} className="rounded-xl border border-border px-4 py-3">
            <summary className="cursor-pointer font-bold">
              {t} {list.length}번
            </summary>
            <table className="mt-2 w-full text-[13px] tabular-nums sm:text-sm">
              <thead>
                <tr className="border-b border-border text-right text-xs text-muted-foreground">
                  <th className="py-2 text-left font-normal">날짜</th>
                  <th className="py-2 font-normal">종가</th>
                  <th className="py-2 font-normal">그날의 {NAME[k]}</th>
                </tr>
              </thead>
              <tbody>
                {[...list].reverse().map((p) => (
                  <tr key={p[0]} className="border-b border-border/60 text-right last:border-0">
                    <td className="py-1.5 text-left">{dot(p[0])}</td>
                    <td className="py-1.5">{formatPrice(p[1], d.market)}</td>
                    <td className="py-1.5 text-muted-foreground">{formatPrice(linesAt(d, p[0])?.[k], d.market)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ))}
    </div>
  );
}

export default async function TrendBuyDetailPage({ params }: Props) {
  const found = await load(params);
  if (!found) notFound();
  const { detail: d, current } = found;
  const base = current ? (d.market === "US" ? current.usDate : current.krDate) : null;
  const lined = hasLines(d) ? d : null;

  return (
    <div className="mx-auto max-w-[1100px] px-4 py-6 sm:px-8 sm:py-10">
      <BackLink />
      <h1 className="mt-1 text-3xl font-bold tracking-tight">{d.name}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {d.symbol.replace(/\.(KS|KQ)$/, "")} · {dot(d.date)} 종가 기준{d.price === null && " (종가 확인 중)"}
        {lined?.weekEnd && ` · 선은 ${dot(lined.weekEnd)}까지의 주봉으로 계산`}
      </p>
      {current && isStale(current.updatedAt, base) && <StaleBox />}
      {base && d.date < base && (
        <p className="mt-2 text-sm text-muted-foreground">
          다른 종목은 {dot(base)} 종가까지 반영됐지만, 이 종목은 {dot(d.date)} 값까지만 있습니다.
        </p>
      )}

      {lined ? (
        <>
          {lined.recent?.hold === null && (
            <p className="mt-3 text-[15px]">
              장기선은 <b>{upDown(lined.slope)}</b>, 단기선은 <b>{upDown(lined.recent.slope)}</b>입니다.
            </p>
          )}
          <Summary d={lined} />
        </>
      ) : (
        <p className="mt-5 max-w-2xl rounded-xl border border-border p-4 text-[15px] leading-relaxed">
          <b>선을 긋지 않았습니다.</b> {d.hold ? (HOLD_REASON[d.hold] ?? "새 방식으로 다시 계산하고 있습니다.") : "새 방식으로 다시 계산하고 있습니다."}
        </p>
      )}

      {d.price !== null && <TrendChart detail={d} />}

      {lined && (
        <>
          <h2 className="mt-8 text-lg font-bold">장기선 ({dot(lined.start)}부터)</h2>
          <div className="lg:grid lg:grid-cols-2 lg:gap-4">
            <Ladder d={{ ...lined, low: lined.low ?? null }} />
            <div className="lg:mt-2">
              <Where d={lined} />
            </div>
          </div>
          <h2 className="mt-8 text-lg font-bold">{lined.recent ? recentName(lined.recent) : "단기선"}</h2>
          <Recent d={lined} r={lined.recent} />
          <details className="mt-8 max-w-2xl rounded-xl border border-border px-4 py-3">
            <summary className="cursor-pointer font-bold">장기선을 그리는 점 (HTS에 옮겨 그리기)</summary>
            <Points d={lined as Lined & TrendLines} />
          </details>
          {lined.recent?.hold === null && (
            <details className="mt-2 max-w-2xl rounded-xl border border-border px-4 py-3">
              <summary className="cursor-pointer font-bold">단기선을 그리는 점 (HTS에 옮겨 그리기)</summary>
              <Points d={{ ...lined.recent, date: lined.date, market: lined.market }} />
            </details>
          )}
          <Touches d={lined} />
          <details className="mt-2 max-w-2xl rounded-xl border border-border px-4 py-3">
            <summary className="cursor-pointer font-bold">알아 두실 점</summary>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed">
              <li>지금까지의 자료로 그은 선입니다. 과거의 그날에 이 자리에 있던 선이 아니라서, 실제보다 잘 맞아 보입니다.</li>
              <li>선에 닿아도 더 떨어질 수 있습니다. 앞으로의 주가를 예상한 값이 아닙니다.</li>
              <li>선은 주봉 종가로 그립니다. 그래서 캔들의 꼬리(장중 가격)는 선을 지나갔다가 돌아온 자리가 있을 수 있습니다.</li>
              <li>단기선도 같은 방법으로 긋습니다. 다만 최근 3년의 마지막 큰 고점이나 저점부터만 보고, 고점에서 시작하면 내려가는 선, 저점에서 시작하면 올라가는 선 가운데서 고릅니다.</li>
              <li>10% 넘게 되돌린 자리만 꺾인 점으로 보고, 선에서 3% 안이면 닿은 것으로 셌습니다. 기준을 바꾸면 선이 달라질 수 있습니다.</li>
              <li>선은 일주일에 한 번 새로 계산합니다. 새로 꺾인 점이 생기면 점과 선이 바뀔 수 있습니다.</li>
              {d.src === "stored" && d.market !== "US" && <li>2020년부터는 한국거래소가 공식으로 낸 시가·고가·저가·종가입니다. 그 전은 종가만 여러 곳과 대조했고, 시가·고가·저가는 대조하지 못했습니다. 당일 값은 다음 영업일에 확정됩니다.</li>}
              {d.src === "stored" && d.market === "US" && <li>종가는 여러 곳과 대조했지만, 과거의 시가·고가·저가는 대조하지 못했습니다.</li>}
              {d.src !== "stored" && <li>이 종목의 가격은 한 곳(Yahoo Finance)에서만 받은 값입니다.</li>}
            </ul>
          </details>
        </>
      )}

      <p className="mt-8 max-w-2xl text-xs leading-relaxed text-muted-foreground">
        {d.trim ? `계산에 쓴 자료: ${dot(d.start)}부터. ${TRIM_REASON[d.trim]}` : `계산에 쓴 자료: ${dot(d.start)}부터 (받을 수 있는 가장 오래된 가격).`}{" "}
        {d.fix?.length ? `가격이 이어지지 않던 ${d.fix.length}곳은 네이버 수정주가에 맞춰 이었습니다. ` : ""}
        가격 출처: {d.src === "stored" ? (d.market === "US" ? "Yahoo Finance, 네이버 증권(서로 대조)" : "금융위원회 주식시세정보(한국거래소), 2020년 전은 다음 금융·네이버 증권·Yahoo Finance(서로 대조)") : "Yahoo Finance"}. 분할과 권리락은 반영하고 배당은 반영하지 않았습니다. 이 화면은 투자 권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.
      </p>
    </div>
  );
}
