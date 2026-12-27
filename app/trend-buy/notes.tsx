import summary from "@/data/trend-buy/backtest-summary.json";
import type { TrendBuyMeta } from "@/lib/trend-buy";

/** 며칠 지난 값인지 숨기지 않는다. 연휴를 감안해 5일이 넘으면 눈에 띄게 알린다 */
export function StaleNotice({ meta }: { meta: TrendBuyMeta }) {
  // eslint-disable-next-line react-hooks/purity -- 서버에서 요청마다 한 번 그리는 화면이다
  const days = Math.floor((Date.now() - Date.parse(meta.updatedAt)) / 86400000);
  return (
    <div className="mt-4 text-sm text-muted-foreground">
      <p>
        한국 {meta.krDate ?? "–"} 종가, 미국 {meta.usDate ?? "–"} 종가 기준
      </p>
      {days >= 5 && (
        <p className="mt-2 rounded-lg border border-amber-500/60 px-3 py-2 font-semibold text-foreground">
          {days}일 동안 새로 계산되지 않았습니다. 아래 값은 지난 값입니다.
        </p>
      )}
    </div>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function TestResult() {
  const { kr, us } = summary;
  return (
    <section className="mt-6 rounded-xl border border-border p-4 sm:p-5">
      <h2 className="text-base font-bold">먼저 보셔야 할 시험 결과</h2>
      <p className="mt-2 text-[15px] leading-relaxed">{summary.headline}</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[320px] text-sm tabular-nums">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="py-1.5 font-normal">1년 뒤 오른 비율</th>
              <th className="py-1.5 text-right font-normal">1차 매수선</th>
              <th className="py-1.5 text-right font-normal">2차 매수선</th>
              <th className="py-1.5 text-right font-normal">아무 날</th>
            </tr>
          </thead>
          <tbody>
            {[kr, us].map((r) => (
              <tr key={r.label} className="border-b border-border last:border-0">
                <td className="py-1.5">{r.label}</td>
                <td className="py-1.5 text-right">{pct(r.buy1)}</td>
                <td className="py-1.5 text-right">{pct(r.buy2)}</td>
                <td className="py-1.5 text-right">{pct(r.anyday)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{summary.note}</p>
    </section>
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
          70%가 매수선이 됩니다.
        </li>
        <li>
          <b>하단선</b>도 긋습니다. 지난 모든 날 가운데 5%만 이 선 아래였습니다.
        </li>
        <li>둘 중 높은 값이 1차, 낮은 값이 2차 매수선입니다.</li>
      </ol>
      <h3 className="mt-8 text-base font-bold">매수선을 내지 않은 종목</h3>
      <p className="mt-2 text-[15px] leading-relaxed">
        {meta.priced.toLocaleString()}개 가운데 장기 하락 추세 {(h.downtrend ?? 0).toLocaleString()}개, 자료 3년 미만{" "}
        {(h.short ?? 0).toLocaleString()}개, 거래정지 {(h.halted ?? 0).toLocaleString()}개, 과거 저점 부족 {(h.fewlows ?? 0).toLocaleString()}개
        {h.mismatch ? `, 가격 확인 중 ${h.mismatch.toLocaleString()}개` : ""}입니다. 억지로 숫자를 만들지 않고 이유를 적어 두었습니다.
      </p>
      <h3 className="mt-8 text-base font-bold">알아 두실 점</h3>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed">
        <li>매수선은 바닥을 맞힌 값이 아닙니다. 닿은 뒤에도 크게 더 떨어질 수 있습니다.</li>
        <li>추세선은 매일 다시 긋습니다. 주가가 움직이면 매수선도 바뀝니다.</li>
        <li>회사가 바뀌거나 감자를 한 종목은 그 뒤 자료만 씁니다. 자동으로 거르기 때문에 놓친 종목이 있을 수 있습니다.</li>
        <li>실적이나 뉴스는 보지 않습니다. 가격만 봅니다.</li>
      </ul>
      <p className="mt-8 text-xs leading-relaxed text-muted-foreground">
        가격 출처: Yahoo Finance 분할 반영 종가(배당 미반영).
        {meta.checked > 0 && ` 한국 ${meta.checked.toLocaleString()}개 종목은 네이버 증권의 같은 날짜 종가와 대조했습니다.`} 이 화면은 투자
        권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.
      </p>
    </section>
  );
}
