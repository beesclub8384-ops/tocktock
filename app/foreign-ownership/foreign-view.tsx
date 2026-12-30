"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PERIODS, type ForeignList, type ForeignStockSummary, type PeriodKey } from "@/lib/types/foreign-ownership";
import { dateText, Diff, marketText, mismatch, moneyText, tone } from "./format";
import { Guide } from "./guide";
import { StockDialog } from "./stock-dialog";

type Market = "all" | "KOSPI" | "KOSDAQ";
type Sort = "cap" | "up" | "down" | "buy" | "sell" | "ratio" | "name";

const MARKETS: { id: Market; label: string }[] = [
  { id: "all", label: "전체" },
  { id: "KOSPI", label: "코스피" },
  { id: "KOSDAQ", label: "코스닥" },
];
const SORTS: { id: Sort; label: string }[] = [
  { id: "cap", label: "시가총액 순" },
  { id: "up", label: "지분율 많이 늘어난 순" },
  { id: "down", label: "지분율 많이 줄어든 순" },
  { id: "buy", label: "순매수 많은 순" },
  { id: "sell", label: "순매도 많은 순" },
  { id: "ratio", label: "지분율 높은 순" },
  { id: "name", label: "이름 순" },
];
const PAGE = 30;
/** 저녁·아침 두 번 도는 수집이 주말을 끼고도 이보다 오래 비면 멈춘 것 */
const STALE_MS = 4 * 86_400_000;

const oneOf = <T extends string>(v: string | null, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);
const plain = (v: string) => v.toLowerCase().replace(/[\s.\-·&]/g, "");
const ALIAS: Record<string, string> = {
  네이버: "035420", 삼전: "005930", 하이닉스: "000660", 현대자동차: "005380", 기아차: "000270", 엘지전자: "066570", 엘지화학: "051910", 엔솔: "373220",
  엘지에너지솔루션: "373220", 포스코: "005490", 케이티앤지: "033780", 삼바: "207940", 에스케이하이닉스: "000660", 한전: "015760", 에스케이텔레콤: "017670",
};

const byCap = (a: ForeignStockSummary, b: ForeignStockSummary) =>
  (a.market === b.market ? 0 : a.market === "KOSPI" ? -1 : 1) || (a.rank ?? 9999) - (b.rank ?? 9999);

function sorter(sort: Sort, p: PeriodKey) {
  /** 값이 없는 종목은 어느 방향이든 맨 뒤로 */
  const num = (get: (s: ForeignStockSummary) => number | null | undefined, dir: 1 | -1) => (a: ForeignStockSummary, b: ForeignStockSummary) => {
    const x = get(a) ?? null;
    const y = get(b) ?? null;
    if (x === null || y === null) return x === y ? byCap(a, b) : x === null ? 1 : -1;
    return (x - y) * dir || byCap(a, b);
  };
  if (sort === "up") return num((s) => s.changes[p]?.diff, -1);
  if (sort === "down") return num((s) => s.changes[p]?.diff, 1);
  if (sort === "buy") return num((s) => s.changes[p]?.eok, -1);
  if (sort === "sell") return num((s) => s.changes[p]?.eok, 1);
  if (sort === "ratio") return num((s) => s.ratio, -1);
  if (sort === "name") return (a: ForeignStockSummary, b: ForeignStockSummary) => a.name.localeCompare(b.name, "ko");
  return byCap;
}

/** 1년 흐름. 세로 폭을 최소 5%p 로 두어, 거의 안 움직인 종목이 크게 움직인 것처럼 보이지 않게 한다 */
function Spark({ data }: { data: number[] }) {
  if (data.length < 8) return <span className="text-muted-foreground">–</span>;
  const W = 96;
  const H = 28;
  const lo = Math.min(...data);
  const hi = Math.max(...data);
  const span = Math.max(5, hi - lo);
  const mid = (lo + hi) / 2;
  const x = (i: number) => 2 + (i / (data.length - 1)) * (W - 8);
  const y = (v: number) => H / 2 - ((v - mid) / span) * (H - 6);
  return (
    <svg width={W} height={H} aria-hidden="true" className="ml-auto block text-foreground">
      <polyline points={data.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} fill="none" stroke="currentColor" strokeOpacity={0.55} strokeWidth={1.5} strokeLinejoin="round" />
      <circle cx={x(data.length - 1)} cy={y(data[data.length - 1])} r={2.5} fill="currentColor" />
    </svg>
  );
}

function Segment<T extends string>({ label, items, value, onChange }: { label: string; items: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full rounded-lg bg-muted p-1">
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          aria-pressed={it.id === value}
          onClick={() => onChange(it.id)}
          className={`min-h-10 whitespace-nowrap rounded-md px-3 text-sm transition-colors sm:px-4 ${it.id === value ? "bg-background font-semibold text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

function TopList({ title, stocks, period, onOpen }: { title: string; stocks: ForeignStockSummary[]; period: PeriodKey; onOpen: (t: string) => void }) {
  return (
    <section className="min-w-0 rounded-lg border border-border bg-card p-3 sm:p-4">
      <h2 className="flex items-baseline justify-between gap-2 text-sm font-bold">
        {title}
        <span className="text-xs font-normal text-muted-foreground">외국인 순매수</span>
      </h2>
      {stocks.length === 0 && <p className="py-3 text-sm text-muted-foreground">해당하는 종목이 없습니다.</p>}
      <ol className="mt-1">
        {stocks.map((s) => {
          const c = s.changes[period]!;
          const note = [s.idleSince && "거래 없음", mismatch(c)].filter(Boolean).join(" · ");
          return (
            <li key={s.ticker}>
              <button type="button" onClick={() => onOpen(s.ticker)} className="flex min-h-11 w-full items-center gap-2 rounded-md px-1 text-left text-sm hover:bg-accent/60">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{s.name}</span>
                  {note && <span className="block text-xs text-muted-foreground">{note}</span>}
                </span>
                <span className="font-semibold">
                  <Diff v={c.diff} unit />
                </span>
                <span className={`w-[4.75rem] shrink-0 text-right tabular-nums ${tone(c.eok)}`}>{moneyText(c.eok)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function ForeignView({ initial }: { initial: ForeignList | null }) {
  const sp = useSearchParams();
  const [list, setList] = useState(initial);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [round, setRound] = useState(0);
  const [market, setMarket] = useState<Market>(() => oneOf(sp.get("m"), MARKETS.map((m) => m.id), "all"));
  const [period, setPeriod] = useState<PeriodKey>(() => oneOf(sp.get("p"), PERIODS.map((p) => p.key), "m1"));
  const [sort, setSort] = useState<Sort>(() => oneOf(sp.get("s"), SORTS.map((s) => s.id), "cap"));
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [now] = useState(() => Date.now());
  // 종목 창은 주소가 아니라 이 값으로 여닫는다. useSearchParams 는 늦게 바뀌거나 안 바뀌는 때가 있다
  const [open, setOpen] = useState(() => sp.get("t"));

  useEffect(() => {
    const onPop = () => setOpen(new URLSearchParams(window.location.search).get("t"));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // 저장된 목록이 없을 때만(첫 배포 직후 등) 화면에서 다시 부른다
  useEffect(() => {
    if (list) return;
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    fetch("/api/foreign-ownership", { signal: ctl.signal })
      .then(async (r) => {
        const json = (await r.json().catch(() => null)) as (ForeignList & { error?: string }) | null;
        if (!r.ok || !json?.stocks) throw new Error(json?.error ?? "자료를 불러오지 못했습니다.");
        setList(json);
      })
      .catch((e: unknown) => {
        if (ctl.signal.aborted) return;
        // 다른 사람이 연 화면에서 모으는 중이면 조금 뒤 스스로 다시 부른다
        if (e instanceof Error && e.message.includes("모으는 중") && attempt < 12) timer = setTimeout(() => setAttempt((n) => n + 1), 10_000);
        else setFailed(e instanceof Error && /[가-힣]/.test(e.message) ? e.message : "자료를 불러오지 못했습니다.");
      });
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, [list, attempt, round]);

  /** 고른 조건을 주소에 남긴다. 종목 창은 뒤로 가기로 닫히게 새 기록으로 쌓는다 */
  const go = useCallback((patch: Record<string, string | null>, push = false) => {
    const q = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) q.delete(k);
      else q.set(k, v);
    }
    const url = `/foreign-ownership${q.size ? `?${q}` : ""}`;
    if (push) window.history.pushState({ foreignDialog: true }, "", url);
    // 지금 state 를 그대로 넘기면 Next 가 자기 것으로 보고 useSearchParams 를 갱신하지 않는다
    else window.history.replaceState(null, "", url);
  }, []);
  const openStock = useCallback(
    (t: string) => {
      setOpen(t);
      go({ t }, true);
    },
    [go]
  );
  const closeStock = useCallback(() => {
    setOpen(null);
    if ((window.history.state as { foreignDialog?: boolean } | null)?.foreignDialog) window.history.back();
    else go({ t: null });
  }, [go]);

  const label = PERIODS.find((p) => p.key === period)!.label;
  const q = plain(query);
  const pool = useMemo(() => (list?.stocks ?? []).filter((s) => market === "all" || s.market === market), [list, market]);
  const rows = useMemo(() => {
    // 검색은 고른 시장과 상관없이 전체에서 찾는다
    const base = q ? (list?.stocks ?? []).filter((s) => plain(s.name).includes(q) || s.ticker.includes(q) || s.ticker === ALIAS[q]) : pool;
    return [...base].sort(sorter(sort, period));
  }, [list, pool, q, sort, period]);
  const top = useMemo(() => {
    const has = pool.filter((s) => s.changes[period]);
    return {
      up: has.filter((s) => s.changes[period]!.diff > 0).sort(sorter("up", period)),
      down: has.filter((s) => s.changes[period]!.diff < 0).sort(sorter("down", period)),
      flat: has.filter((s) => s.changes[period]!.diff === 0).length,
    };
  }, [pool, period]);

  if (!list) {
    return (
      <>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">외국인 지분율</h1>
        <div role="status" className="mt-8 rounded-lg border border-border bg-card px-4 py-12 text-center text-sm">
          {failed ? (
            <>
              <p>{failed}</p>
              <button
                type="button"
                onClick={() => {
                  setFailed(null);
                  setAttempt(0);
                  setRound((n) => n + 1);
                }}
                className="mt-4 min-h-11 rounded-md border border-border px-5 font-semibold hover:bg-accent"
              >
                다시 불러오기
              </button>
            </>
          ) : (
            <p className="text-muted-foreground">자료를 모으고 있습니다. 1분쯤 걸릴 수 있습니다.</p>
          )}
        </div>
      </>
    );
  }

  const stale = now - Date.parse(list.updatedAt) > STALE_MS;
  const selected = open ? list.stocks.find((s) => s.ticker === open) ?? null : null;
  const samsung = list.stocks.find((s) => s.ticker === "005930") ?? null;
  const from = pool.find((s) => s.date === list.lastDate && s.changes[period])?.changes[period]?.from ?? null;
  const flowTo = pool.find((s) => s.date === list.lastDate && s.changes[period]?.eokTo)?.changes[period]?.eokTo ?? null;

  return (
    <>
      <header>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">외국인 지분율</h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
          회사 주식 가운데 외국인이 가진 몫이 늘었는지 줄었는지, 실제로 사고판 금액과 함께 봅니다.
        </p>
        <p className="mt-2 text-sm">
          <b>{dateText(list.lastDate, true)} 기준</b>
          <span className="text-muted-foreground"> · {list.stocks.length}종목 · </span>
          <button type="button" onClick={() => document.getElementById("guide")?.scrollIntoView({ behavior: "smooth" })} className="-my-3 py-3 underline underline-offset-4">
            보는 법
          </button>
        </p>
      </header>

      {open && !selected && (
        <p role="status" className="mt-4 rounded-lg bg-muted/60 p-3 text-sm">
          주소에 적힌 종목({open.slice(0, 12)})은 이 화면에서 다루지 않습니다. 아래에서 다른 종목을 골라 주세요.
        </p>
      )}
      {stale && (
        <p role="alert" className="mt-4 rounded-lg border-2 border-amber-500 bg-amber-500/10 p-3 text-sm">
          <b>갱신이 멈춘 것 같습니다.</b> 아래 숫자는 {dateText(list.lastDate, true)}까지의 값입니다.
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Segment
          label="기간"
          items={PERIODS.map((p) => ({ id: p.key, label: p.label }))}
          value={period}
          onChange={(v) => {
            setPeriod(v);
            go({ p: v });
          }}
        />
        <Segment
          label="시장"
          items={MARKETS}
          value={market}
          onChange={(v) => {
            setMarket(v);
            setQuery("");
            setShown(PAGE);
            go({ m: v });
          }}
        />
      </div>

      <p className="mt-5 text-lg font-bold leading-snug sm:text-xl" aria-live="polite">
        최근 {label} 동안 외국인 지분율이 <span className={tone(1)}>늘어난 종목 {top.up.length}개</span>, <span className={tone(-1)}>줄어든 종목 {top.down.length}개</span>
        {top.flat > 0 && <span className="text-muted-foreground">, 그대로 {top.flat}개</span>}
      </p>
      {from && <p className="mt-1 text-xs text-muted-foreground">{dateText(from, true)}과 {dateText(list.lastDate, true)}을 비교했습니다.{flowTo && flowTo < list.lastDate && ` 순매수는 하루쯤 늦게 들어와 ${dateText(flowTo, true)}까지의 합계입니다.`}</p>}

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <TopList title="많이 늘어난 종목" stocks={top.up.slice(0, 5)} period={period} onOpen={openStock} />
        <TopList title="많이 줄어든 종목" stocks={top.down.slice(0, 5)} period={period} onOpen={openStock} />
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">종목별로 보기</h2>
        <div className="flex w-full gap-2 sm:w-auto">
          <input
            type="search"
            aria-label="종목 이름이나 코드로 찾기"
            placeholder="종목 찾기"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value.slice(0, 40));
              setShown(PAGE);
            }}
            className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-base placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring sm:w-52 sm:flex-none sm:text-sm"
          />
          <select
            aria-label="정렬"
            value={sort}
            onChange={(e) => {
              const v = oneOf(e.target.value, SORTS.map((s) => s.id), "cap");
              setSort(v);
              setShown(PAGE);
              go({ s: v });
            }}
            className="h-11 rounded-lg border border-border bg-background px-2 text-base focus:outline-none focus:ring-2 focus:ring-ring sm:text-sm"
          >
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="mt-3 rounded-lg border border-border px-4 py-10 text-center text-sm">
          <p>&ldquo;{query.trim()}&rdquo;에 맞는 종목이 없습니다.</p>
          <p className="mt-1 text-muted-foreground">이 화면은 시가총액 상위 종목 위주로 {list.stocks.length}개만 다룹니다.</p>
          <button type="button" onClick={() => setQuery("")} className="mt-4 min-h-11 rounded-md border border-border px-5 font-semibold hover:bg-accent">
            검색 지우기
          </button>
        </div>
      ) : (
        <>
          {/* 휴대폰: 한 종목 두 줄 */}
          <ul className="mt-3 divide-y divide-border border-y border-border md:hidden">
            {rows.slice(0, shown).map((s) => {
              const c = s.changes[period];
              const note = mismatch(c);
              return (
                <li key={s.ticker}>
                  <button type="button" onClick={() => openStock(s.ticker)} className="flex w-full items-center gap-3 px-1 py-3 text-left active:bg-accent">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold">{s.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {s.idleSince && <span className="font-semibold text-foreground">거래 없음 · </span>}
                        {marketText(s)}
                        {s.rank && ` ${s.rank}위`}
                        {s.date !== list.lastDate && ` · ${dateText(s.date)} 값`}
                        {note && ` · ${note}`}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[15px] font-semibold tabular-nums">{s.ratio.toFixed(2)}%</span>
                      <span className="block text-xs">
                        <Diff v={c?.diff} unit />
                      </span>
                    </span>
                    <span className="w-[4.5rem] shrink-0 text-right">
                      <span className="block text-[11px] text-muted-foreground">순매수</span>
                      <span className={`block text-xs tabular-nums ${tone(c?.eok)}`}>{moneyText(c?.eok)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* PC: 표 */}
          <div className="mt-3 hidden overflow-x-auto rounded-lg border border-border md:block">
            <table className="w-full whitespace-nowrap text-sm">
              <caption className="sr-only">종목별 외국인 지분율과 기간별 변화. 변화 단위는 %p, 순매수는 최근 {label} 합계입니다.</caption>
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2.5 text-left font-medium">종목</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">지분율</th>
                  {PERIODS.map((p) => (
                    <th key={p.key} scope="col" className={`px-2 py-2.5 text-right font-medium ${p.key !== period && (p.key === "w1" || p.key === "y1") ? "hidden xl:table-cell" : ""} ${p.key === period ? "bg-accent text-foreground" : ""}`}>
                      {p.label} <span className="font-normal">%p</span>
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">{label} 순매수</th>
                  <th scope="col" className="hidden px-3 py-2.5 text-right font-medium xl:table-cell">1년 흐름</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map((s) => {
                  const note = mismatch(s.changes[period]);
                  return (
                    <tr key={s.ticker} onClick={() => openStock(s.ticker)} className="cursor-pointer border-t border-border hover:bg-accent/50">
                      <td className="max-w-[13rem] px-3 py-2">
                        <button type="button" onClick={(e) => { e.stopPropagation(); openStock(s.ticker); }} className="block max-w-full truncate rounded text-left font-semibold underline-offset-4 hover:underline focus-visible:outline-2">
                          {s.name}
                        </button>
                        <span className="block truncate text-xs text-muted-foreground">
                          {s.idleSince && <span className="font-semibold text-foreground">거래 없음 · </span>}
                          {s.ticker} · {marketText(s)}
                          {s.rank && ` ${s.rank}위`}
                          {s.date !== list.lastDate && ` · ${dateText(s.date)} 값`}
                          {note && ` · ${note}`}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{s.ratio.toFixed(2)}%</td>
                      {PERIODS.map((p) => (
                        <td key={p.key} className={`px-2 py-2 text-right ${p.key !== period && (p.key === "w1" || p.key === "y1") ? "hidden xl:table-cell" : ""} ${p.key === period ? "bg-accent/50 font-semibold" : ""}`}>
                          <Diff v={s.changes[p.key]?.diff} />
                        </td>
                      ))}
                      <td className={`px-3 py-2 text-right tabular-nums ${tone(s.changes[period]?.eok)}`}>{moneyText(s.changes[period]?.eok)}</td>
                      <td className="hidden px-3 py-2 xl:table-cell">
                        <Spark data={s.spark} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length > shown && (
            <button type="button" onClick={() => setShown((n) => n + PAGE)} className="mt-3 min-h-11 w-full rounded-lg border border-border text-sm font-semibold hover:bg-accent">
              더 보기 ({rows.length - shown}종목 남음)
            </button>
          )}
        </>
      )}

      <Guide list={list} samsung={samsung} />
      {selected && <StockDialog key={selected.ticker} stock={selected} initialPeriod={period} onClose={closeStock} />}
    </>
  );
}
