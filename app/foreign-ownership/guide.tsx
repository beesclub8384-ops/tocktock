import type { ForeignList, ForeignStockSummary } from "@/lib/types/foreign-ownership";
import { TOP_PER_MARKET } from "@/lib/types/foreign-ownership";
import { dateText } from "./format";

export function Guide({ list, samsung }: { list: ForeignList; samsung: ForeignStockSummary | null }) {
  return (
    <section id="guide" className="mt-14 max-w-3xl scroll-mt-28 space-y-7 text-[15px] leading-relaxed">
      <h2 className="text-2xl font-bold">외국인 지분율 보는 법</h2>

      <div className="space-y-2">
        <h3 className="font-bold">무슨 숫자인가요</h3>
        <p>회사 주식 가운데 외국인이 가진 몫입니다. 전체 100주 중 30주를 외국인이 가졌다면 30%입니다.</p>
        {samsung && (
          <p>
            예를 들어 {dateText(samsung.date, true)} 삼성전자는 {samsung.ratio.toFixed(2)}%였습니다. 100주 중 약 {Math.round(samsung.ratio)}주를 외국인이 갖고 있다는 뜻입니다.
          </p>
        )}
        <p>
          변화는 <b>%p(퍼센트포인트)</b>로 적습니다. 30%에서 32%가 되면 +2%p입니다.
        </p>
      </div>

      <div className="space-y-2">
        <h3 className="font-bold">지분율과 순매수를 왜 같이 보나요</h3>
        <p>
          지분율은 <b>외국인이 한 주도 사고팔지 않아도 바뀝니다.</b> 전체 주식 수가 달라지기 때문입니다.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>회사가 자기 주식을 없애면(자사주 소각) 전체가 줄어 지분율이 오릅니다.</li>
          <li>새 주식을 찍으면(유상증자 등) 전체가 늘어 지분율이 내려갈 수 있습니다.</li>
        </ul>
        <p>
          실제로 2026년 5월 14일 KT&amp;G의 지분율은 하루에 5.01%p 올랐습니다. 그런데 그날 외국인이 순매수한 주식은 약 20만 주, 지분율로는 0.2%p쯤이었습니다. 나머지는 자사주 소각으로 전체 주식이 줄어든 영향으로 보입니다.
        </p>
        <p>
          그래서 산 금액에서 판 금액을 뺀 <b>순매수</b>를 옆에 적었습니다. 지분율이 늘었는데 순매수가 마이너스라면, 더 사서 늘어난 것이 아닐 수 있습니다.
        </p>
      </div>

      <div className="space-y-2">
        <h3 className="font-bold">&ldquo;매매 외 변화 포함&rdquo;은 무엇인가요</h3>
        <p>그 기간에 순매수만으로는 설명되지 않는 급변일이 있었다는 표시입니다. 하루에 0.7%p 이상 움직였고, 그 절반 넘게 그날 순매수로 설명되지 않을 때 붙입니다. 평소 순매수와 지분율이 함께 움직인 정도로 계산한 추정입니다.</p>
        <p>자사주 소각, 증자, 합병, 큰 장외거래, 자료 오류가 모두 원인일 수 있습니다. 순매수 자료가 모자라 가려낼 수 없을 때는 &ldquo;확인 불가&rdquo;로 적습니다. 종목을 누르면 어느 날인지 나옵니다. 원인은 그날 무렵의 회사 공시에서 확인해 주세요.</p>
      </div>

      <div className="space-y-2">
        <h3 className="font-bold">주의할 점</h3>
        <p>지분율이 오른다고 주가가 오르는 것은 아닙니다. 이 화면은 외국인의 몫이 어떻게 바뀌었는지 보여 줄 뿐, 앞으로의 주가를 알려 주지 않습니다. 실적과 공시를 함께 봐 주세요. 투자 권유가 아닙니다.</p>
      </div>

      <div className="space-y-2 border-t border-border pt-6 text-sm text-muted-foreground">
        <h3 className="font-bold text-foreground">자료 안내</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>지분율은 네이버 금융의 종목별 일별 시세에서 가져옵니다. 2015년부터 있고, 그 뒤 상장한 종목은 상장 이후부터입니다.</li>
          <li>네이버 자료에는 이 값이 &ldquo;외국인소진율&rdquo;이라고 적혀 있습니다. 외국인 한도가 있는 SK텔레콤을 증권사 보고서와 견줘, 전체 주식 대비 지분율과 맞는 것을 확인했습니다.</li>
          <li>순매수는 한국투자증권이 제공하는 한국거래소 거래분입니다. 2023년 12월부터 있고, 대체거래소에서 거래한 금액은 들어 있지 않을 수 있습니다.</li>
          <li>종목은 코스피와 코스닥의 시가총액 상위 {TOP_PER_MARKET}개씩(우선주 제외)과, 전부터 보여 드리던 종목입니다. 순위는 수집할 때마다 새로 매깁니다.</li>
          <li>기간은 마지막 날짜에서 달력으로 거꾸로 셉니다. 그날이 쉬는 날이면 바로 앞 거래일과 비교합니다.</li>
          <li>평일 밤과 아침에 모읍니다. 그날 지분율은 늦게 확정되므로, 확정된 날까지만 보여 드립니다.</li>
          <li>0%나 100%로 잘못 들어온 날, 순매수로 설명되지 않게 며칠 튀었다가 제자리로 돌아온 날은 자료 오류로 보고 뺐습니다. 뺀 날은 종목 창에 적어 둡니다.</li>
          {list.missing.length > 0 && <li>지금은 {list.missing.length}종목의 자료를 받지 못해 목록에서 빠져 있습니다.</li>}
          {!list.ranksFresh && <li>이번에는 시가총액 순위를 새로 받지 못해 앞선 순위를 쓰고 있습니다.</li>}
        </ul>
      </div>
    </section>
  );
}
