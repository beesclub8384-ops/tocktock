import Link from "next/link";

const Q = ({ q, children }: { q: string; children: React.ReactNode }) => (
  <details className="group border-b border-border">
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 font-medium [&::-webkit-details-marker]:hidden">
      {q}
      <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-45">＋</span>
    </summary>
    <div className="space-y-2 pb-4 text-[15px] leading-relaxed text-muted-foreground">{children}</div>
  </details>
);

export function Guide() {
  return (
    <section className="mt-14 pb-16">
      <h2 className="text-xl font-bold tracking-tight">보는 법</h2>
      <div className="mt-2 max-w-3xl border-t border-border">
        <Q q="순매수가 무엇인가요?">
          <p>산 금액에서 판 금액을 뺀 값입니다. 100억원어치를 사고 70억원어치를 팔았다면 순매수는 +30억원입니다.</p>
          <p>빨강(+)은 더 많이 샀다는 뜻이고, 파랑(-)은 더 많이 팔았다는 뜻입니다.</p>
        </Q>
        <Q q="기관과 기타법인은 누구인가요?">
          <p>기관은 증권사, 투신(투자신탁), 사모펀드, 연기금, 보험사, 은행 같은 국내 금융기관을 합친 것입니다.</p>
          <p>
            기타법인은 금융기관이 아닌 일반 회사입니다. 회사가 자기 주식을 사들일 때도 보통 여기에 잡힙니다. 산 만큼 판 사람이 있으므로 네 주체를 모두 더하면 0이 됩니다.
            그래서 외국인·기관·개인을 뺀 나머지로 계산했습니다.
          </p>
        </Q>
        <Q q="외국인이 사면 주가가 오르나요?">
          <p>이 화면의 숫자만으로는 알 수 없습니다. 누가 샀는지는 이미 일어난 일이고, 앞으로의 주가를 알려 주지 않습니다.</p>
          <p>
            저희가 2023년 12월부터 3년치로 시험해 보니, 외국인과 기관이 사고 개인이 팔면서 주가가 크게 움직이지 않은 종목은, 그 뒤 수익이 평균보다 뚜렷하게 낫지 않았습니다.
          </p>
        </Q>
        <Q q="자료는 언제, 어디까지 나오나요?">
          <p>출처는 한국투자증권입니다. 장이 끝난 날의 숫자는 저녁까지 바뀌기 때문에, 하루 지난 숫자부터 보여 드립니다.</p>
          <p>
            시가총액 1조원 이상 종목과 거래가 활발한 중소형주는 2023년 12월부터 볼 수 있습니다. 나머지 종목은 최근 30거래일만 나올 수 있습니다. 새로 상장한 종목은 상장일부터 나옵니다.
          </p>
          <p>투신·사모펀드·연기금은 하루 더 늦게 들어올 수 있습니다.</p>
        </Q>
        <Q q="주식 수가 안 보이는 종목이 있습니다">
          <p>
            주식을 쪼개거나 합쳤거나 무상증자를 한 종목은 앞뒤 날짜의 주식 수를 그대로 비교할 수 없습니다. 예를 들어 1주를 5주로 쪼개면 같은 금액을 사도 주식 수가 5배로 보입니다. 그래서 이런 종목은 금액만
            보여 드립니다.
          </p>
        </Q>
      </div>
      <p className="mt-5 max-w-3xl text-sm leading-relaxed text-muted-foreground">
        외국인·투신·사모펀드가 함께 산 종목은{" "}
        <Link href="/joint-buying" className="underline underline-offset-4 hover:text-foreground">
          외국인·투신·사모 동시 매수
        </Link>
        에서 볼 수 있습니다. 이 화면은 투자 권유가 아니며, 모든 투자 판단은 본인의 책임입니다.
      </p>
    </section>
  );
}
