"use client";

import { useState } from "react";
import { fi, fp, heat, md, ymdLong, ymdShort, type FlowPeriod, type FlowRow, type FlowWeek, type Num } from "./format";
import { ScrollEnd } from "./scroll-end";

/** 전체 숫자표 — 기간별·주별·월별을 한 자리에서 바꿔 본다. 고른 표만 그린다 */

type TableId = "period" | "week" | "month";
const TABS: { id: TableId; tab: string }[] = [
  { id: "period", tab: "기간별" },
  { id: "week", tab: "최근 8주" },
  { id: "month", tab: "월별" },
];

const TH = "bg-background px-0.5 py-2 text-center text-[11px] leading-tight font-normal text-muted-foreground sm:px-2 sm:text-xs";
const STICKY_TOP = "sticky top-[var(--flow-top,88px)] z-20";
const NAME = "bg-background py-2 pr-1 text-left font-normal whitespace-nowrap";

/** 칸: 휴대폰은 정수, PC 는 소수 첫째 자리 */
function Cell({ v, cap, wide }: { v: Num; cap: number; wide: boolean }) {
  return (
    <td style={heat(v, cap)} className="border border-background px-0.5 py-2 text-center tabular-nums">
      {wide ? fp(v) : fi(v)}
    </td>
  );
}

function Groups({ rows, cols, children }: { rows: FlowRow[]; cols: number; children: (r: FlowRow) => React.ReactNode }) {
  const cats = [...new Set(rows.map((r) => r.category))];
  return cats.map((cat) => (
    <tbody key={cat}>
      <tr>
        <th scope="rowgroup" colSpan={cols} className="pt-3 pb-1 text-left text-[11px] font-bold text-muted-foreground">
          {cat}
        </th>
      </tr>
      {rows.filter((r) => r.category === cat).map(children)}
    </tbody>
  ));
}

export function FlowTables({ rows, weeks, months, periods, wide, asOf }: { rows: FlowRow[]; weeks: FlowWeek[]; months: string[]; periods: FlowPeriod[]; wide: boolean; asOf: string }) {
  const [id, setId] = useState<TableId>("period");
  const weekOrder = weeks.map((_, j) => j).reverse();

  return (
    <div>
      <div role="group" aria-label="표 고르기" className="inline-flex overflow-hidden rounded-lg border border-border text-sm">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={t.id === id}
            onClick={() => setId(t.id)}
            className={`min-h-11 px-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground ${t.id === id ? "bg-foreground font-bold text-background" : "text-muted-foreground"}`}
          >
            {t.tab}
          </button>
        ))}
      </div>

      {id === "period" && (
        <>
          <p className="mt-3 text-xs text-muted-foreground">단위 %. 빨강은 상승, 파랑은 하락이고 ±40%에서 가장 진합니다. 마지막 두 칸은 최근 1년 가운데 종가가 가장 높았던 날과, 그날에 비해 지금 얼마나 낮은지입니다.</p>
          <table className="mt-2 w-full table-fixed border-separate border-spacing-0 text-xs sm:text-sm">
            <caption className="sr-only">업종별 기간 등락률과 최근 1년 최고 종가 ({ymdLong(asOf)} 기준)</caption>
            <thead>
              <tr>
                <th scope="col" className={`${TH} ${STICKY_TOP} w-[4.6rem] !text-left sm:w-40`}>
                  업종
                </th>
                {periods.map((p) => (
                  <th key={p.id} scope="col" className={`${TH} ${STICKY_TOP}`}>
                    {p.tab}
                    <span className="block text-[10px] sm:text-[11px]">{p.from ? `${md(p.from)}~` : ""}</span>
                  </th>
                ))}
                <th scope="col" className={`${TH} ${STICKY_TOP}`}>
                  1년
                  <br className="sm:hidden" /> 최고일
                </th>
                <th scope="col" className={`${TH} ${STICKY_TOP}`}>
                  최고
                  <br className="sm:hidden" /> 대비
                </th>
              </tr>
            </thead>
            <Groups rows={rows} cols={periods.length + 3}>
              {(r) => (
                <tr key={r.key}>
                  <th scope="row" className={`${NAME} ${r.isIndex ? "text-muted-foreground" : ""}`}>
                    {r.name}
                  </th>
                  {periods.map((p) => (
                    <Cell key={p.id} v={r.vals[p.id]} cap={40} wide={wide} />
                  ))}
                  <td className="px-0.5 py-2 text-center text-[11px] whitespace-nowrap tabular-nums sm:text-sm">{r.peakDate ? (wide ? ymdShort(r.peakDate) : md(r.peakDate)) : "–"}</td>
                  <Cell v={r.fromPeak} cap={40} wide={wide} />
                </tr>
              )}
            </Groups>
          </table>
        </>
      )}

      {id === "week" && (
        <>
          <p className="mt-3 text-xs text-muted-foreground">
            단위 %. 각 칸은 그 주 마지막 거래일 종가를 전주 마지막 거래일 종가와 비교한 값입니다. 왼쪽이 가장 최근 주이고, ±20%에서 색이 가장 진합니다. &ldquo;진행&rdquo;은 아직 끝나지 않은 주이고, 괄호 안은 거래일이 5일보다 적은 주의 거래일 수입니다.
          </p>
          <table className="mt-2 w-full table-fixed border-separate border-spacing-0 text-[11px] sm:text-sm">
            <caption className="sr-only">업종별 최근 8주 주간 등락률 (왼쪽이 최근 주)</caption>
            <thead>
              <tr>
                <th scope="col" className={`${TH} ${STICKY_TOP} w-[4.4rem] !text-left sm:w-40`}>
                  업종
                </th>
                {weekOrder.map((j) => (
                  <th key={weeks[j].end} scope="col" className={`${TH} ${STICKY_TOP} !text-[10px] tracking-tighter whitespace-nowrap sm:!text-xs sm:tracking-normal`}>
                    {md(weeks[j].end)}
                    <span className="block text-[10px] sm:text-[11px]">{weeks[j].open ? "진행" : weeks[j].days < 5 ? `(${weeks[j].days}일)` : "\u00a0"}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <Groups rows={rows} cols={weeks.length + 1}>
              {(r) => (
                <tr key={r.key}>
                  <th scope="row" className={`${NAME} ${r.isIndex ? "text-muted-foreground" : ""}`}>
                    {r.name}
                  </th>
                  {weekOrder.map((j) => (
                    <Cell key={weeks[j].end} v={r.weekly[j]} cap={20} wide={wide} />
                  ))}
                </tr>
              )}
            </Groups>
          </table>
        </>
      )}

      {id === "month" && (
        <>
          <p className="mt-3 text-xs text-muted-foreground">
            단위 %. 최근 {months.length}개월을 전월 말 종가와 비교한 값이고 ±30%에서 색이 가장 진합니다. 마지막 칸은 {md(asOf)}까지입니다. 빈칸은 상장 전이라 자료가 없는 달입니다. <b className="text-foreground">표를 옆으로 밀면 지난 달이 나옵니다.</b>
          </p>
          <ScrollEnd className="mt-2 max-h-[70vh] overflow-y-auto rounded-lg border border-border" label="월별 등락률 표, 옆으로 밀어 볼 수 있습니다">
            <table className="border-separate border-spacing-0 text-xs">
              <caption className="sr-only">업종별 최근 {months.length}개월 월간 등락률</caption>
              <thead>
                <tr>
                  <th scope="col" className="sticky top-0 left-0 z-20 bg-background px-2 py-1 text-left font-normal text-muted-foreground">
                    업종
                  </th>
                  {months.map((m) => (
                    <th key={m} scope="col" className="sticky top-0 z-10 min-w-10 bg-background px-0.5 py-1 text-center font-normal text-muted-foreground">
                      <span className="block text-[10px]">{m.slice(2, 4)}년</span>
                      <span className={m.endsWith("-01") ? "font-bold text-foreground" : ""}>{Number(m.slice(5))}월</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <th scope="row" className={`sticky left-0 z-[5] bg-background px-2 py-1.5 text-left font-normal whitespace-nowrap ${r.isIndex ? "text-muted-foreground" : ""}`}>
                      {r.name}
                    </th>
                    {r.monthly.map((v, i) => (
                      <td key={months[i]} style={heat(v, 30)} className="border border-background px-0.5 py-1.5 text-center tabular-nums">
                        {v === null ? "" : fi(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollEnd>
        </>
      )}
    </div>
  );
}
