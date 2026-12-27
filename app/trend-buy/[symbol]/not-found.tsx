import Link from "next/link";

export default function TrendBuyNotFound() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 py-16 sm:px-8">
      <h1 className="text-2xl font-bold">찾는 종목이 없습니다</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
        종목 코드가 다르거나, 상장폐지됐거나, 아직 다루지 않는 종목입니다.
      </p>
      <Link href="/trend-buy" className="mt-6 inline-block font-semibold underline underline-offset-4">
        추세선 매수가 전체로 가기
      </Link>
    </div>
  );
}
