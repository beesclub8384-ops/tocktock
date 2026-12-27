import { kstHourText, type JointResult } from "@/lib/joint-buying";

/** 숫자 근거: docs/investor-detail-backtest-20261203.md (2026-12-27 재계산 포함). 문서를 고치면 여기도 고친다 */
export function TestResult() {
  const rows = [
    { t: "5일 합계가 셋 다 순매수", a: "+0.1", b: "−0.3" },
    { t: "거기에 2일 이상, 1억원 이상", a: "+0.5", b: "−0.5" },
  ];
  return (
    <details className="mt-4 max-w-2xl rounded-xl border border-border px-4 py-1">
      <summary className="cursor-pointer rounded-md py-2.5 text-[15px] leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        과거 3년을 확인해 보니, 이런 종목이 <b>그 뒤에 더 오르지는 않았습니다.</b>
      </summary>
      <p className="text-[15px] leading-relaxed">
        셋이 함께 산 종목은 <b>사는 그 5일 동안 이미</b> 다른 종목보다 5%p쯤 더 올라 있었습니다. 그 뒤 20거래일 동안은 다른 종목과 거의
        같았습니다. 앞 절반에서 조금 나았던 조건도 뒤 절반에서는 오히려 뒤졌습니다.
      </p>
      <table className="mt-3 w-full text-sm tabular-nums">
        <caption className="sr-only">신호 뒤 20거래일 동안 다른 종목보다 더 오른 정도</caption>
        <thead>
          <tr className="border-b border-border text-right text-muted-foreground">
            <th scope="col" className="py-1.5 text-left font-normal">20거래일 뒤, 평균과의 차이</th>
            <th scope="col" className="py-1.5 pl-2 font-normal">앞 절반</th>
            <th scope="col" className="py-1.5 pl-2 font-normal">뒤 절반</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.t} className="border-b border-border/60 text-right last:border-0">
              <th scope="row" className="py-1.5 text-left font-normal">{x.t}</th>
              <td className="whitespace-nowrap py-1.5 pl-2">{x.a}%p</td>
              <td className="whitespace-nowrap py-1.5 pl-2">{x.b}%p</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mb-3 mt-2 text-xs leading-relaxed text-muted-foreground">
        앞 절반은 2023년 12월 ~ 2025년 5월, 뒤 절반은 2025년 6월 ~ 2026년 11월입니다. 숫자를 알 수 있는 때를 생각해 이틀 뒤 종가에 샀다고
        보았습니다. 상장폐지된 종목이 빠져 있고 수수료와 세금도 빼지 않아, 실제는 이보다 나쁠 수 있습니다. 하루·20일 보기와 다른 거르기
        조건은 따로 시험하지 않았습니다.
      </p>
    </details>
  );
}

export function HowToRead({ data }: { data: JointResult }) {
  return (
    <section className="mt-12 max-w-2xl">
      <h2 className="text-xl font-bold tracking-tight">이 화면을 보는 법</h2>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-relaxed">
        <li>
          <b>함께 산 날</b>: 하루 단위로 외국인, 투신, 사모가 모두 순매수였던 날입니다. 예를 들어 &quot;3/5일&quot;은 5거래일 중 3일을 셋이 함께
          샀다는 뜻입니다. &quot;연속&quot;은 가장 최근 거래일부터 거꾸로 세어 며칠째 이어졌는지이고, 기간보다 길 수 있습니다.
        </li>
        <li>
          <b>금액</b>: 기간 동안의 순매수를 모두 더한 값입니다. 처음에는 셋이 각각 1억원 이상 산 종목만 보여 드립니다. 몇백만원어치만 사도
          &quot;샀다&quot;로 세면 뜻이 없기 때문입니다. 1억원은 <b>기간 합계</b> 기준이고, 함께 산 날은 하루 금액이 적어도 셉니다.
        </li>
        <li>
          <b>시총의 %</b>: 셋이 산 금액이 회사 크기에 비해 얼마나 큰지입니다. 같은 100억원이라도 시가총액 1조원 회사에는 1%이고, 100조원
          회사에는 0.01%입니다.
        </li>
        <li>
          <b>등락</b>: 기간이 시작되기 바로 앞 거래일 종가와 마지막 날 종가를 견준 값입니다.
        </li>
        <li>
          <b>대상</b>: {data.universe.toLocaleString("ko-KR")}종목입니다. 시가총액 1조원 이상 종목과, 1,000억원 ~ 1조원 가운데 거래가 활발하고
          움직임이 큰 종목입니다. 국내 전 종목은 아닙니다.
        </li>
        <li>
          <b>갱신</b>: 장이 끝난 날의 숫자는 저녁까지 바뀝니다. 그래서 다음 날 밤 9~11시에 받습니다. 금요일 숫자는 토요일 밤에 들어옵니다.
        </li>
      </ul>
      <p className="mt-8 text-xs leading-relaxed text-muted-foreground">
        출처: 순매수와 종가는 한국투자증권입니다. 외국인에는 기타외국인이 들어 있습니다. 삼성전자 등 일부 종목의 며칠치를 한국거래소 자료와
        대조해 같은 것을 확인했고, 모든 종목을 대조한 것은 아닙니다. 이름과 시가총액은 네이버 증권
        {data.capAt ? `(${kstHourText(data.capAt)} 기준)` : ""}입니다. 이 화면은 투자 권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.
      </p>
    </section>
  );
}
