"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { formatPrice, gapText, HOLD_LABEL, shortPrice, STATE_LABEL, type TrendBuyHold, type TrendBuyRow } from "@/lib/trend-buy-format";
import { LIST_URL_KEY } from "./back-link";

type Filter = "near" | "below1" | "below2" | "wait" | "hold" | "all";
type Market = "KR" | "US";
type Sort = "gap" | "cap" | "name";

const FILTERS: { id: Filter; label: string; note: string }[] = [
  { id: "near", label: "1차 근처", note: "종가가 1차 매수선의 위아래 10% 안에 있는 종목입니다. 이미 선 아래로 내려간 종목도 들어 있습니다." },
  { id: "below1", label: "1차와 2차 사이", note: "1차 매수선보다 낮고 2차 매수선보다 높은 종목입니다. 1차보다 얼마나 낮은지 꼭 함께 봐 주세요." },
  { id: "below2", label: "2차 아래 (주의)", note: "두 매수선보다 모두 낮습니다. 싸진 것일 수도, 오랜 흐름이 깨진 것일 수도 있습니다." },
  { id: "wait", label: "아직 멂", note: "1차 매수선까지 10% 넘게 남은 종목입니다." },
  { id: "hold", label: "매수선 없음", note: "억지로 숫자를 만들지 않고 이유를 적어 둔 종목입니다." },
  { id: "all", label: "전체", note: "" },
];
const CAPS = [
  { v: 0, t: "시가총액 전체" },
  { v: 1e12, t: "1조원 이상" },
  { v: 3e11, t: "3천억원 이상" },
];
const PAGE = 50;
/** 흔히 쓰는 다른 이름 */
const ALIAS: Record<string, string> = {
  네이버: "035420", 현대차: "005380", 구글: "GOOGL", 페이스북: "META", 버크셔: "BRK.B", 버크셔해서웨이: "BRK.B", 삼전: "005930", 하이닉스: "000660", 현대자동차: "005380", 기아차: "000270", 엘지전자: "066570", 엘지화학: "051910",
  엘지에너지솔루션: "373220", 엔솔: "373220", 포스코: "005490", 케이티앤지: "033780", 셀트: "068270", 삼바: "207940", 에스케이하이닉스: "000660", 제이와이피: "035900",
};

/** 종가가 1차 매수선보다 몇 % 위(+)·아래(-)인지 */
const gapOf = (r: TrendBuyRow) => (r[7] === null || r[3] === null ? null : (r[3] / r[7] - 1) * 100);
const code = (r: TrendBuyRow) => r[0].replace(/\.(KS|KQ)$/, "");
const isUS = (r: TrendBuyRow) => r[2] === "US";

function inFilter(r: TrendBuyRow, f: Filter): boolean {
  if (f === "all") return true;
  if (f === "hold") return r[6] !== null;
  if (f === "near") return Math.abs(gapOf(r) ?? 99) <= 10;
  if (f === "wait") return r[9] === "wait";
  return r[9] === f;
}

/** 띄어쓰기·점·하이픈·대소문자를 무시하고 견준다 */
const plain = (v: string) => v.toLowerCase().replace(/[\s.\-·&]/g, "");

/** 검색 순위: 0 이름·코드가 똑같음, 1 앞부분이 같음, 2 들어 있음, 9 아님 */
function rank(r: TrendBuyRow, q: string): number {
  const names = [plain(r[1]), plain(code(r)), plain(r[10] ?? "")];
  const alias = ALIAS[q];
  if (alias && code(r) === alias) return 0;
  if (names.some((n) => n === q) || (r[10] ?? "").toLowerCase().split(/[ ,.]/)[0] === q) return 0;
  if (names.some((n) => n.startsWith(q))) return 1;
  return names.some((n) => n.includes(q)) ? 2 : 9;
}

/** 1차(파랑)~2차(보라) 띠 위에 지금 종가를 점으로. 가로는 1차의 1/2 ~ 3배, 비율 눈금 */
function MiniBar({ price, b1, b2 }: { price: number; b1: number; b2: number }) {
  const W = 120;
  const x = (v: number) => 4 + (Math.max(0, Math.min(1, Math.log(v / (b1 * 0.5)) / Math.log(6))) * (W - 8));
  return (
    <svg width={W} height={16} aria-hidden="true" className="ml-auto block text-foreground">
      <line x1={4} x2={W - 4} y1={8} y2={8} stroke="currentColor" strokeOpacity={0.18} strokeWidth={2} />
      <rect x={x(b2)} y={5} width={Math.max(2, x(b1) - x(b2))} height={6} fill="#2f7fd6" fillOpacity={0.3} />
      <line x1={x(b1)} x2={x(b1)} y1={2} y2={14} stroke="#2f7fd6" strokeWidth={2} />
      <line x1={x(b2)} x2={x(b2)} y1={2} y2={14} stroke="#8b5cf6" strokeWidth={2} />
      <circle cx={x(price)} cy={8} r={4} fill="currentColor" stroke="var(--background)" strokeWidth={1.5} />
    </svg>
  );
}

function Price({ v, m }: { v: number | null; m: TrendBuyRow[2] }) {
  return (
    <>
      <span className="sm:hidden">{shortPrice(v, m)}</span>
      <span className="hidden sm:inline">{formatPrice(v, m)}</span>
    </>
  );
}

const oneOf = <T extends string>(v: string | undefined, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);

type Props = { rows: TrendBuyRow[]; krDate: string | null; usDate: string | null };

export function StockTable({ rows, krDate, usDate }: Props) {
  // 주소에서 읽는다. 서버가 넘긴 값을 쓰면 브라우저 뒤로 가기에서 처음 값으로 돌아간다
  const sp = useSearchParams();
  const initial = { m: sp.get("m") ?? undefined, f: sp.get("f") ?? undefined, s: sp.get("s") ?? undefined, c: sp.get("c"), r: sp.get("r") ?? undefined, q: sp.get("q"), n: sp.get("n") };
  const [market, setMarket] = useState<Market>(oneOf<Market>(initial.m, ["KR", "US"], "KR"));
  const [filter, setFilter] = useState<Filter>(oneOf(initial.f, FILTERS.map((f) => f.id), "near"));
  const [sort, setSort] = useState<Sort>(oneOf<Sort>(initial.s, ["gap", "cap", "name"], "gap"));
  const [cap, setCap] = useState<number>(CAPS.find((c) => String(c.v) === initial.c)?.v ?? 0);
  const [reason, setReason] = useState<TrendBuyHold | "">(oneOf<TrendBuyHold | "">(initial.r, ["", ...(Object.keys(HOLD_LABEL) as TrendBuyHold[])], ""));
  const [query, setQuery] = useState((initial.q ?? "").slice(0, 40));
  const [shown, setShown] = useState(Math.max(PAGE, Math.min(4000, Number(initial.n) || PAGE)));

  // 종목을 보고 돌아왔을 때 그대로이도록 주소에 남긴다
  useEffect(() => {
    const p = new URLSearchParams({ m: market, f: filter });
    if (sort !== "gap") p.set("s", sort);
    if (cap) p.set("c", String(cap));
    if (filter === "hold" && reason) p.set("r", reason);
    if (query.trim()) p.set("q", query.trim());
    if (shown > PAGE) p.set("n", String(shown));
    const url = `/trend-buy?${p}`;
    if (location.pathname + location.search !== url) window.history.replaceState(null, "", url);
    try {
      sessionStorage.setItem(LIST_URL_KEY, url);
    } catch {
      // 저장소를 못 쓰면 뒤로 가기만 된다
    }
  }, [market, filter, sort, cap, reason, query, shown]);

  const hasCap = useMemo(() => rows.some((r) => (r[5] ?? 0) > 0), [rows]);
  const useCap = hasCap && market === "KR";
  const q = plain(query);
  const pool = useMemo(
    () => rows.filter((r) => (market === "US") === isUS(r) && (!useCap || (r[5] ?? 0) >= cap)),
    [rows, market, cap, useCap]
  );
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, pool.filter((r) => inFilter(r, f.id)).length])), [pool]);

  // 검색하면 나라·상태와 상관없이 전체에서 찾는다 (찾는 종목이 다른 칸에 있어 안 보이는 일이 없게)
  const list = useMemo(() => {
    const byName = (a: TrendBuyRow, b: TrendBuyRow) => a[1].localeCompare(b[1], "ko");
    if (q) {
      return rows
        .map((r) => [rank(r, q), r] as const)
        .filter((x) => x[0] < 9)
        .sort((a, b) => a[0] - b[0] || (b[1][5] ?? 0) - (a[1][5] ?? 0) || byName(a[1], b[1]))
        .map((x) => x[1]);
    }
    return pool
      .filter((r) => inFilter(r, filter) && (filter !== "hold" || !reason || r[6] === reason))
      .sort((a, b) => {
        if (sort === "name") return byName(a, b);
        if (sort === "cap" && useCap) return (b[5] ?? 0) - (a[5] ?? 0) || byName(a, b);
        const x = gapOf(a);
        const y = gapOf(b);
        if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0) || (b[5] ?? 0) - (a[5] ?? 0) || byName(a, b);
        return Math.abs(x) - Math.abs(y);
      });
  }, [rows, pool, q, filter, reason, sort, useCap]);

  const reset = () => setShown(PAGE);
  const pill = (on: boolean) =>
    `whitespace-nowrap rounded-full border px-3 py-1.5 text-sm ${on ? "border-foreground bg-foreground font-bold text-background" : "border-border text-muted-foreground"}`;
  const select = "h-10 min-w-0 rounded-lg border border-border bg-background px-2 text-sm";

  return (
    <section className="mt-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex shrink-0 overflow-hidden rounded-lg border border-border text-sm">
          {(["KR", "US"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={market === m}
              onClick={() => {
                setMarket(m);
                setQuery("");
                reset();
              }}
              className={`px-4 py-2 ${market === m && !q ? "bg-foreground font-bold text-background" : "text-muted-foreground"}`}
            >
              {m === "KR" ? "한국" : "미국"}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            reset();
          }}
          placeholder="종목 이름이나 코드"
          aria-label="종목 찾기"
          className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-base sm:max-w-60"
        />
        {!q && (
          <div className="flex w-full gap-2 sm:w-auto">
            <select
              value={sort === "cap" && !useCap ? "gap" : sort}
              onChange={(e) => {
                setSort(e.target.value as Sort);
                reset();
              }}
              aria-label="정렬"
              className={select}
            >
              <option value="gap">1차에 가까운 순</option>
              {useCap && <option value="cap">시가총액 큰 순</option>}
              <option value="name">이름 순</option>
            </select>
            {useCap && (
              <select
                value={cap}
                onChange={(e) => {
                  setCap(Number(e.target.value));
                  reset();
                }}
                aria-label="시가총액"
                className={select}
              >
                {CAPS.map((c) => (
                  <option key={c.v} value={c.v}>
                    {c.t}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>

      {q ? (
        <p className="mt-3 text-sm text-muted-foreground">한국·미국 전체에서 찾은 종목 {list.length.toLocaleString()}개</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => {
                  setFilter(f.id);
                  reset();
                }}
                className={pill(filter === f.id)}
              >
                {f.label} {counts[f.id].toLocaleString()}
              </button>
            ))}
          </div>
          <div className="mt-2 flex min-h-6 flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>{FILTERS.find((f) => f.id === filter)?.note}</span>
            {filter === "hold" && (
              <select
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value as TrendBuyHold | "");
                  reset();
                }}
                aria-label="매수선이 없는 이유"
                className={`${select} text-foreground`}
              >
                <option value="">이유 전체</option>
                {(Object.keys(HOLD_LABEL) as TrendBuyHold[]).map((k) => (
                  <option key={k} value={k}>
                    {HOLD_LABEL[k]}
                  </option>
                ))}
              </select>
            )}
          </div>
        </>
      )}

      <table className="mt-3 w-full table-fixed text-[13px] tabular-nums sm:text-sm">
        <colgroup>
          <col className="w-[32%] sm:w-[28%]" />
          <col className="w-[23%] sm:w-[15%]" />
          <col className="w-[23%] sm:w-[15%]" />
          <col className="hidden sm:table-column sm:w-[14%]" />
          <col className="w-[22%] sm:w-[28%] md:w-[14%]" />
          <col className="hidden md:table-column md:w-[14%]" />
        </colgroup>
        <thead>
          <tr className="border-b border-border text-right text-xs text-muted-foreground">
            <th className="py-2 text-left font-normal">종목</th>
            <th className="py-2 font-normal">종가</th>
            <th className="py-2 font-normal">
              1차<span className="sm:hidden"> / 2차</span>
            </th>
            <th className="hidden py-2 font-normal sm:table-cell">2차</th>
            <th className="py-2 font-normal">1차와 비교</th>
            <th className="hidden py-2 font-normal md:table-cell">지금 자리</th>
          </tr>
        </thead>
        <tbody>
          {list.slice(0, shown).map((r) => {
            const late = r[4] !== (isUS(r) ? usDate : krDate);
            const has = r[3] !== null && r[7] !== null && r[8] !== null;
            return (
              <tr key={r[0]} className="border-b border-border/60 text-right align-top">
                <td className="py-2.5 pr-2 text-left">
                  <Link href={`/trend-buy/${encodeURIComponent(r[0])}`} prefetch={false} className="block font-semibold underline-offset-2 hover:underline">
                    <span className="break-words">{r[1]}</span>
                    <span className="block text-xs font-normal text-muted-foreground">
                      {code(r)} · {r[2] === "KOSPI" ? "코스피" : r[2] === "KOSDAQ" ? "코스닥" : "미국"}
                    </span>
                  </Link>
                </td>
                <td className="whitespace-nowrap py-2.5">
                  <Price v={r[3]} m={r[2]} />
                  {late && <span className="block text-xs text-muted-foreground">{r[4].slice(2).replaceAll("-", ".")}</span>}
                </td>
                {has ? (
                  <>
                    <td className="whitespace-nowrap py-2.5 font-semibold">
                      <Price v={r[7]} m={r[2]} />
                      <span className="block font-normal text-muted-foreground sm:hidden">{shortPrice(r[8], r[2])}</span>
                    </td>
                    <td className="hidden py-2.5 sm:table-cell">{formatPrice(r[8], r[2])}</td>
                    <td className="py-2.5">
                      {gapText(r[3]!, r[7]!).replace("종가가 ", "")}
                      {r[9] && r[9] !== "wait" && (
                        <span className={`block text-xs ${r[9] === "below2" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}>{r[9] === "near" ? "" : STATE_LABEL[r[9]]}</span>
                      )}
                    </td>
                    <td className="hidden py-3 md:table-cell">
                      <MiniBar price={r[3]!} b1={r[7]!} b2={r[8]!} />
                    </td>
                  </>
                ) : (
                  <td className="py-2.5 text-muted-foreground" colSpan={4}>
                    {r[6] ? HOLD_LABEL[r[6]] : "–"}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 hidden text-xs text-muted-foreground md:block">지금 자리: 파란 선 1차, 보라 선 2차, 점은 종가입니다.</p>
      {list.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">맞는 종목이 없습니다.</p>}
      {list.length > shown && (
        <button type="button" onClick={() => setShown(shown + PAGE * 2)} className="mt-4 h-11 w-full rounded-lg border border-border text-sm font-semibold">
          더 보기 ({shown.toLocaleString()} / {list.length.toLocaleString()})
        </button>
      )}
    </section>
  );
}
