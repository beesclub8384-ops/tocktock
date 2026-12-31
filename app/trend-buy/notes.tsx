import summary from "@/data/trend-buy/backtest-summary.json";
import { HOLD_LABEL, isStale, type TrendBuyHold, type TrendBuyMeta } from "@/lib/trend-buy-format";

/** 지난 값을 새 값처럼 보여 주지 않는다 */
export function StaleNotice({ meta }: { meta: TrendBuyMeta }) {
  const old = isStale(meta.updatedAt, meta.krDate) || isStale(meta.updatedAt, meta.usDate);
  return (
    <div className="mt-2 text-sm text-muted-foreground">
      <p>
        한국 {meta.krDate?.replaceAll("-", ".") ?? "–"} 종가, 미국 {meta.usDate?.replaceAll("-", ".") ?? "–"} 종가 기준
      </p>
      {old && <StaleBox />}
    </div>
  );
}

export function StaleBox() {
  return (
    <p className="mt-2 rounded-lg border border-amber-500/60 px-3 py-2 text-sm font-semibold text-foreground">
      며칠째 새로 계산되지 않았습니다. 표시된 날짜의 지난 값으로 봐 주세요.
    </p>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

interface Result {
  n: number;
  stocks: number;
  up: number;
  same_day: number;
  diff: number;
  ci: [number, number];
  median: number;
  worst: number;
}
type Country = Partial<Record<"low" | "low_2020", Result>>;
/** 숫자는 scripts/trend-buy/backtest.py 가 만든 요약 파일에서만 온다 (손으로 고치지 않는다) */
const tests = summary as unknown as Partial<Record<"kr" | "us", Country>>;

/** 같은 날 전체와의 차이를 오차 범위까지 보고 말한다 */
const verdict = (r: Result) => (r.ci[0] > 0 ? "더 높았음" : r.ci[1] < 0 ? "더 낮았음" : "우연과 구분 안 됨");

export function TestResult() {
  const rows = (
    [
      ["한국 저점선", tests.kr?.low, tests.kr?.low_2020],
      ["미국 저점선", tests.us?.low, tests.us?.low_2020],
    ] as [string, Result | undefined, Result | undefined][]
  ).filter((x): x is [string, Result, Result | undefined] => Boolean(x[1]));
  if (rows.length === 0) return null;

  const names = (f: (r: Result) => boolean, k: 1 | 2) => rows.filter((x) => x[k] && f(x[k]!)).map((x) => x[0]).join(", ");
  const say = (k: 1 | 2) => {
    const up = names((r) => r.ci[0] > 0, k);
    const same = names((r) => r.ci[0] <= 0 && r.ci[1] >= 0, k);
    const down = names((r) => r.ci[1] < 0, k);
    return [up && `같은 날 전체보다 높았던 것: ${up}.`, same && `우연과 구분되지 않는 것: ${same}.`, down && `같은 날 전체보다 낮았던 것: ${down}.`].filter(Boolean).join(" ");
  };
  const recent = rows.some((x) => x[2]);

  return (
    <details className="mt-4 max-w-2xl rounded-xl border border-border px-4 py-3">
      <summary className="cursor-pointer text-[15px] leading-relaxed">
        과거에 저점선에 닿은 다음 날 샀다면 1년 뒤 오른 비율은{" "}
        {rows.map((x, i) => (
          <span key={x[0]}>
            {i > 0 && ", "}
            {x[0].slice(0, 2)} <b>{pct(x[1].up)}</b>(같은 날 전체 {pct(x[1].same_day)})
          </span>
        ))}
        였습니다.
      </summary>
      {rows.every((x) => x[1].ci[0] <= 0) && (
        <p className="mt-2 text-[15px] font-semibold leading-relaxed">저점선에 닿은 뒤 산 것이 같은 날 다른 종목을 산 것보다 낫지 않았습니다. 선만 보고 사는 것은 피해 주세요.</p>
      )}
      <p className="mt-2 text-[15px] leading-relaxed">{say(1)}</p>
      {recent && <p className="mt-1 text-[15px] leading-relaxed">2020년 이후만 보면, {say(2)}</p>}
      <p className="mt-1 text-[15px] leading-relaxed">상장폐지된 종목이 빠져 있어서 실제는 이보다 나쁠 수 있습니다.</p>
      <table className="mt-3 w-full text-[13px] tabular-nums sm:text-sm">
        <thead>
          <tr className="border-b border-border text-right text-xs text-muted-foreground">
            <th className="py-1.5 text-left font-normal">1년 뒤 오른 비율</th>
            <th className="py-1.5 font-normal">선에 닿은 뒤</th>
            <th className="py-1.5 font-normal">같은 날 전체</th>
            <th className="py-1.5 pl-2 font-normal">차이</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([t, r]) => (
            <tr key={t} className="border-b border-border/60 text-right last:border-0">
              <td className="py-1.5 text-left">
                {t}
                <span className="block text-xs text-muted-foreground">{r.n.toLocaleString()}번</span>
              </td>
              <td className="py-1.5 font-semibold">{pct(r.up)}</td>
              <td className="py-1.5">{pct(r.same_day)}</td>
              <td className="py-1.5 pl-2">{verdict(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        1년마다 그때까지의 자료만으로 새로 그은 선을 썼고, 올라가는 선만 셌습니다. 저가가 선에 닿은 다음 거래일 종가에 샀다고 보고, 사고파는 비용 0.3%를 뺐습니다. 같은 날 전체는 산 날과 같은 날짜에 같은
        나라에서 올라가는 선이 있던 종목 전체입니다. 산 뒤 1년 동안 더 떨어진 폭의 가운데 값은 {rows.map(([t, r]) => `${t} ${pct(Math.abs(r.worst))}`).join(", ")}입니다.
      </p>
    </details>
  );
}

export function HowItWorks({ meta }: { meta: TrendBuyMeta }) {
  const h = meta.holds;
  return (
    <section className="mt-12 max-w-2xl">
      <h2 className="text-xl font-bold tracking-tight">선은 이렇게 긋습니다</h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 text-[15px] leading-relaxed">
        <li>
          한 주의 마지막 종가(주봉 종가)만 씁니다. 세로축은 같은 높이가 같은 비율인 로그 눈금입니다.
        </li>
        <li>
          주가가 10% 넘게 오르거나, 거꾸로 그만큼(약 9%) 내린 자리를 <b>꺾인 점</b>으로 봅니다. 예를 들어 1만원까지 내렸다가 1만 1천원을 넘으면 1만원이 꺾인 점입니다.
        </li>
        <li>
          평행한 선 두 개를 여러 기울기와 높이로 그어 봅니다. 아래 선에서 반등한 횟수와 위 선에서 막혀 내려간 횟수를 더해, <b>합계가 가장 많은 두 선</b>을
          고릅니다. 이것이 터널(하단선과 상단선)입니다. 선에서 3% 안이면 닿은 것으로 셉니다.
        </li>
        <li>
          같은 기울기 그대로 아래로 내려, 반등이 가장 많았던 자리에 놓은 선이 <b>저점선</b>입니다.
        </li>
        <li>
          여기까지가 상장 뒤 전체를 본 <b>장기선</b>입니다. 같은 방법으로 <b>단기선</b>도 긋습니다. 최근 3년의 마지막 큰 고점이나 저점부터 지금까지만 봅니다. 그 자리가 26주 안이면 하나 앞의 것을 씁니다. 고점에서 시작하면 내려가는 선, 저점에서 시작하면 올라가는 선 가운데서 고릅니다.
        </li>
        <li>선은 일주일에 한 번 새로 계산하고, 종가는 매일 선과 비교합니다.</li>
        <li>
          그날 저가가 장기 저점선에 닿으면 장이 끝난 뒤 <b>텔레그램으로 알립니다</b>. 예를 들어 저점선이 1만원인데 저가가 9,980원이면, 종가가 다시 올라왔더라도 알립니다. 한 번 알린 종목은 선보다 10% 넘게 올랐다가 다시 닿아야 또 알립니다. 내려가는 선은 알리지 않습니다.
        </li>
      </ol>
      <h3 className="mt-8 text-base font-bold">선을 긋지 않은 종목</h3>
      <p className="mt-2 text-[15px] leading-relaxed">
        {meta.priced.toLocaleString()}개 가운데 {(Object.keys(HOLD_LABEL) as TrendBuyHold[]).filter((k) => h[k]).map((k) => `${HOLD_LABEL[k]} ${h[k]!.toLocaleString()}개`).join(", ") || "0개"}입니다. 억지로 선을 만들지 않고 이유를 적어 두었습니다.
        {meta.unpriced > 0 &&
          ` 이번에 가격을 받지 못한 종목은 ${meta.unpriced.toLocaleString()}개입니다${meta.missing?.length ? ` (${meta.missing.slice(0, 15).join(", ")}${meta.unpriced > 15 ? " 등" : ""})` : ""}.${meta.carried ? ` 그중 ${meta.carried}개는 앞선 날의 값을 날짜와 함께 남겨 두었습니다.` : ""}`}
      </p>
      <h3 className="mt-8 text-base font-bold">알아 두실 점</h3>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed">
        <li>선은 바닥을 맞힌 값이 아닙니다. 닿은 뒤에도 크게 더 떨어질 수 있습니다.</li>
        <li>지금까지의 자료로 가장 많이 맞은 선을 고른 것입니다. 과거에 잘 맞아 보이는 것은 당연하고, 앞으로도 지켜진다는 뜻은 아닙니다.</li>
        <li>10%와 3%는 저희가 정한 기준입니다. 기준이나 시작 시점을 바꾸면 선도 달라질 수 있습니다.</li>
        <li>단기선의 방향은 최근 큰 고점과 저점 중 어디서 시작했는지로 정해집니다. 앞으로의 방향을 뜻하지 않습니다. 과거 시험에서 수익 우위가 없어 매수가와 알림에는 쓰지 않습니다.</li>
        <li>내려가는 선도 있습니다. 이런 종목은 선에 닿아도 다음에는 더 낮은 가격에서 닿게 됩니다.</li>
        <li>회사가 바뀌었거나 앞뒤 가격이 이어지지 않는 종목은 그 뒤 자료만 씁니다. 자동으로 거르기 때문에 놓친 종목이 있을 수 있습니다.</li>
        <li>배당과 회사 분사로 떨어진 값은 가격에 그대로 남아 있습니다.</li>
        <li>실적이나 뉴스는 보지 않습니다. 가격만 봅니다.</li>
      </ul>
      <p className="mt-8 text-xs leading-relaxed text-muted-foreground">
        가격 출처: 한국은 금융위원회 주식시세정보(한국거래소)와 여러 곳을 대조한 과거 가격, 미국은 Yahoo Finance와 네이버 증권을 대조한 가격입니다. 보관된 자료가 없는 종목과 당일 값은 Yahoo Finance에서 받습니다. 분할은 반영하고 배당은 반영하지 않았습니다.
        {meta.checked >= meta.krPriced * 0.8
          ? ` 한국 ${meta.checked.toLocaleString()}개 종목은 네이버 증권 가격과 견주어 크게 다르지 않은지 확인했습니다. 네이버 종가는 저녁 거래까지 반영돼 이 화면의 정규장 종가와 조금 다를 수 있습니다.`
          : " 이번에는 한국 종목 가격을 다른 곳과 대조하지 못했습니다."}{" "}
        이 화면은 투자
        권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.
      </p>
    </section>
  );
}
