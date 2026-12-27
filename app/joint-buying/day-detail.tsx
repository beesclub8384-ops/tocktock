import { signedEok } from "@/lib/joint-buying";

/** /api/investor-detail?code= 의 하루 (금액 = 백만원) */
export interface DetailDay {
  date: string;
  close: number | null;
  foreign_amt: number;
  trust_amt: number;
  private_amt: number;
  pension_amt: number;
  individual_amt: number;
}
export type DetailState = DetailDay[] | "loading" | "error" | undefined;

const tone = (v: number) => (v > 0 ? "text-red-600 dark:text-red-400" : v < 0 ? "text-blue-600 dark:text-blue-400" : "text-muted-foreground");

export function DayDetail({ code, name, state }: { code: string; name: string; state: DetailState }) {
  const cols = [
    ["외국인", "foreign_amt", ""],
    ["투신", "trust_amt", ""],
    ["사모", "private_amt", ""],
    // 자리가 넉넉할 때만 보인다
    ["연기금", "pension_amt", "hidden @min-[560px]:table-cell"],
    ["개인", "individual_amt", "hidden @min-[560px]:table-cell"],
  ] as const;
  return (
    <div className="@container rounded-lg bg-muted/50 px-3 py-3">
      {state === "error" ? (
        <p className="text-sm">이 종목의 하루하루 숫자를 불러오지 못했습니다. 접었다가 다시 펴 주세요.</p>
      ) : !Array.isArray(state) ? (
        <p className="text-sm text-muted-foreground">하루하루 숫자를 불러오고 있습니다.</p>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground">
            최근 {state.length}거래일 순매수(억원). +는 산 금액이, −는 판 금액이 더 많은 날입니다.
          </p>
          <div className="overflow-x-auto">
          <table className="mt-1 w-full text-[13px] tabular-nums">
            <caption className="sr-only">{name} 하루하루 순매수</caption>
            <thead>
              <tr className="border-b border-border text-right text-xs text-muted-foreground">
                <th scope="col" className="py-1.5 text-left font-normal">날짜</th>
                <th scope="col" className="py-1.5 pl-1 font-normal">종가</th>
                {cols.map(([t, , c]) => (
                  <th key={t} scope="col" className={`py-1.5 pl-1 font-normal ${c}`}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {state.map((d) => (
                <tr key={d.date} className="border-b border-border/60 text-right last:border-0">
                  <th scope="row" className="whitespace-nowrap py-1.5 text-left font-normal">
                    {Number(d.date.slice(5, 7))}/{Number(d.date.slice(8, 10))}
                    {d.foreign_amt > 0 && d.trust_amt > 0 && d.private_amt > 0 && <b className="ml-1 text-xs">함께</b>}
                  </th>
                  <td className="py-1.5 pl-1">{d.close?.toLocaleString("ko-KR") ?? "–"}</td>
                  {cols.map(([t, k, c]) => (
                    <td key={t} className={`whitespace-nowrap py-1.5 pl-1 ${c} ${tone(d[k])}`}>{signedEok(d[k])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </>
      )}
      <a
        href={`https://m.stock.naver.com/domestic/stock/${code}/total`}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1 inline-flex h-11 items-center text-sm font-semibold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        네이버 증권에서 보기 (새 창)
      </a>
    </div>
  );
}
