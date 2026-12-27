import summary from "@/data/trend-buy/backtest-summary.json";
import { isStale, type TrendBuyMeta } from "@/lib/trend-buy-format";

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

/** 숫자는 scripts/trend-buy/backtest.py 가 만든 요약 파일에서만 온다 (손으로 고치지 않는다) */
export function TestResult() {
  const { kr, us } = summary;
  const rows = [
    { t: "한국 1차", r: kr.buy1 },
    { t: "한국 2차", r: kr.buy2 },
    { t: "미국 1차", r: us.buy1 },
    { t: "미국 2차", r: us.buy2 },
  ];
  return (
    <details className="mt-4 max-w-2xl rounded-xl border border-border px-4 py-3">
      <summary className="cursor-pointer text-[15px] leading-relaxed">
        과거에 1차 매수선에서 샀다면 1년 뒤 오른 비율은 한국 <b>{pct(kr.buy1.up)}</b>, 미국 <b>{pct(us.buy1.up)}</b>였습니다. 같은 달 다른
        종목은 {pct(kr.buy1.same_month)}, {pct(us.buy1.same_month)}였습니다.
      </summary>
      <p className="mt-2 text-[15px] leading-relaxed">
        1년 뒤 오른 경우가 한국은 절반쯤, 미국은 열에 일곱쯤이었습니다. 같은 달에 산 다른 경우보다 조금 높았습니다(미국 2차는 우연일 수 있는 차이입니다). 하지만{" "}
        <b>2020년 이후만 보면 우연과 구분되지 않습니다.</b> 상장폐지된 종목도 빠져 있어서 실제는 이보다 나쁠 수 있습니다.
      </p>
      <table className="mt-3 w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-border text-right text-muted-foreground">
            <th className="py-1.5 text-left font-normal">1년 뒤 오른 비율</th>
            <th className="py-1.5 font-normal">매수선에서</th>
            <th className="py-1.5 font-normal">같은 달 전체</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.t} className="border-b border-border/60 text-right last:border-0">
              <td className="py-1.5 text-left">{x.t}</td>
              <td className="py-1.5 font-semibold">{pct(x.r.up)}</td>
              <td className="py-1.5">{pct(x.r.same_month)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        같은 달 전체: 같은 달, 같은 나라에서 매수선이 있던 종목 전체입니다. 매수선 아래로 내려온 다음 거래일 종가에 샀다고 보고, 사고파는
        비용 0.3%를 뺐습니다. 이 시험은 야후 가격만으로 했습니다. 1차에서 산 뒤 1년 동안 더 떨어진 폭의 가운데 값은 한국 {pct(Math.abs(kr.buy1.worst))}, 미국{" "}
        {pct(Math.abs(us.buy1.worst))}입니다.
      </p>
    </details>
  );
}

export function HowItWorks({ meta }: { meta: TrendBuyMeta }) {
  const h = meta.holds;
  return (
    <section className="mt-12 max-w-2xl">
      <h2 className="text-xl font-bold tracking-tight">매수선은 이렇게 정합니다</h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 text-[15px] leading-relaxed">
        <li>
          <b>중심선</b>을 긋습니다. 지난 모든 날의 절반은 위에, 절반은 아래에 오는 선입니다.
        </li>
        <li>
          <b>과거 저점</b>이 그 당시 중심선보다 얼마나 아래였는지 봅니다. 예를 들어 저점들이 중심선의 70% 자리였다면, 지금 중심선의
          70%가 매수선이 됩니다. 저점들이 중심선보다 높았다면 중심선까지만 올려 잡습니다.
        </li>
        <li>
          <b>하단선</b>도 긋습니다. 지난 모든 날 가운데 5%만 이 선 아래였습니다.
        </li>
        <li>둘 중 높은 값이 1차, 낮은 값이 2차 매수선입니다.</li>
      </ol>
      <h3 className="mt-8 text-base font-bold">매수선을 내지 않은 종목</h3>
      <p className="mt-2 text-[15px] leading-relaxed">
        {meta.priced.toLocaleString()}개 가운데 장기 하락 추세 {(h.downtrend ?? 0).toLocaleString()}개, 자료 3년 미만{" "}
        {(h.short ?? 0).toLocaleString()}개, 추세에서 벗어남 {(h.offtrend ?? 0).toLocaleString()}개, 추세선이 엇갈림 {(h.crossed ?? 0).toLocaleString()}개, 거래정지 {(h.halted ?? 0).toLocaleString()}개, 참고할 과거 저점이 적음 {(h.fewlows ?? 0).toLocaleString()}개
        {h.mismatch ? `, 가격 확인 중 ${h.mismatch.toLocaleString()}개` : ""}입니다. 억지로 숫자를 만들지 않고 이유를 적어 두었습니다.
        {meta.unpriced > 0 &&
          ` 이번에 가격을 받지 못한 종목은 ${meta.unpriced.toLocaleString()}개입니다${meta.missing?.length ? ` (${meta.missing.slice(0, 15).join(", ")}${meta.unpriced > 15 ? " 등" : ""})` : ""}.${meta.carried ? ` 그중 ${meta.carried}개는 앞선 날의 값을 날짜와 함께 남겨 두었습니다.` : ""}`}
      </p>
      <h3 className="mt-8 text-base font-bold">알아 두실 점</h3>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed">
        <li>매수선은 바닥을 맞힌 값이 아닙니다. 닿은 뒤에도 크게 더 떨어질 수 있습니다.</li>
        <li>추세선은 매일 다시 긋습니다. 주가가 움직이면 매수선도 바뀝니다. 차트의 과거 구간에는 그때그때 계산했을 매수선을 그렸습니다.</li>
        <li>회사가 바뀌었거나 앞뒤 가격이 이어지지 않는 종목은 그 뒤 자료만 씁니다. 자동으로 거르기 때문에 놓친 종목이 있을 수 있습니다.</li>
        <li>배당과 회사 분사로 떨어진 값은 가격에 그대로 남아 있습니다.</li>
        <li>실적이나 뉴스는 보지 않습니다. 가격만 봅니다.</li>
      </ul>
      <p className="mt-8 text-xs leading-relaxed text-muted-foreground">
        가격 출처: Yahoo Finance 분할 반영 종가(배당 미반영).
        {meta.checked >= meta.krPriced * 0.8
          ? ` 한국 ${meta.checked.toLocaleString()}개 종목은 네이버 증권 가격과 견주어 크게 다르지 않은지 확인했습니다. 네이버 종가는 저녁 거래까지 반영돼 이 화면의 정규장 종가와 조금 다를 수 있습니다.`
          : " 이번에는 한국 종목 가격을 다른 곳과 대조하지 못했습니다."}{" "}
        이 화면은 투자
        권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.
      </p>
    </section>
  );
}
