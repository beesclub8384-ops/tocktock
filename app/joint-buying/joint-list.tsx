"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { flushSync } from "react-dom";
import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  capPctText,
  capText,
  DEFAULT_MIN_EOK,
  defaultMinJoint,
  defaultSort,
  EOK_OPTIONS,
  eokText,
  isSearching,
  JOINT_PERIODS,
  jointOptions,
  parsePeriod,
  parseView,
  pctText,
  selectRows,
  type JointMarket,
  type JointPeriod,
  type JointResult,
  type JointRow,
  type JointSort,
  type JointView,
} from "@/lib/joint-buying";
import { DayDetail, type DetailState } from "./day-detail";

const PAGE = 50;
const SORT_LABEL: Record<JointSort, string> = {
  joint: "함께 산 날 많은 순",
  cap: "시총 대비 큰 순",
  total: "합계 큰 순",
  streak: "연속일 긴 순",
  change: "많이 오른 순",
};
const MARKET_LABEL: Record<JointMarket, string> = { all: "코스피·코스닥", KOSPI: "코스피만", KOSDAQ: "코스닥만" };
const PERIOD_LABEL: Record<JointPeriod, string> = { 1: "하루", 5: "5일", 20: "20일" };
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export const toneOf = (v: number | null) =>
  !v ? "" : v > 0 ? "text-red-600 dark:text-red-400" : "text-blue-600 dark:text-blue-400";

function urlOf(period: JointPeriod, v: JointView): string {
  const p = new URLSearchParams({ days: String(period) });
  if (period !== 1 && v.minJoint !== defaultMinJoint(period)) p.set("j", String(v.minJoint));
  if (v.minEok !== DEFAULT_MIN_EOK) p.set("a", String(v.minEok));
  if (v.market !== "all") p.set("m", v.market);
  if (v.sort !== defaultSort(period)) p.set("sort", v.sort);
  if (v.query.trim()) p.set("q", v.query.trim());
  return `/joint-buying?${p}`;
}

/** 하루에 한 칸, 오른쪽이 최근. 뜻은 옆의 숫자로도 적으므로 그림은 읽어 주지 않는다 */
function DayCells({ mask }: { mask: string }) {
  const long = mask.length > 5;
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 gap-[2px]">
      {[...mask].map((c, i) => (
        <span
          key={i}
          className={`${long ? "h-3 w-[5px]" : "h-3 w-3"} rounded-[2px] ${
            c === "1" ? "bg-red-600 dark:bg-red-400" : c === "0" ? "border border-foreground/30" : ""
          }`}
        />
      ))}
    </span>
  );
}

const jointText = (r: JointRow) => `${r.joint}/${r.days}일`;
/** 이틀 넘게 이어졌을 때만 적는다 */
const streakText = (r: JointRow) => (r.streak >= 2 ? `${r.streak}일 연속` : "");

/** 기간을 바꾸면 목록이 새로 만들어지므로, 눌렀던 버튼에 초점을 돌려준다 */
let refocusPeriod = false;
const markRefocus = (on: boolean) => {
  refocusPeriod = on;
};

export function JointList({ data }: { data: JointResult }) {
  const { period, rows } = data;
  const router = useRouter();
  const sp = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [view, setView] = useState<JointView>(() => parseView(period, (k) => sp.get(k)));
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, DetailState>>({});
  const asked = useRef(new Set<string>());

  const written = useRef<string | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const periodRef = useRef<HTMLButtonElement>(null);

  // 메뉴를 다시 누르거나 뒤로 가서 주소가 바깥에서 바뀌면 화면도 그 주소에 맞춘다
  useEffect(() => {
    if (written.current === null || location.pathname !== "/joint-buying") return;
    if (location.pathname + location.search === written.current) return;
    const p = new URLSearchParams(location.search);
    if (parsePeriod(p.get("days")) !== period) return;
    requestAnimationFrame(() => {
      setView(parseView(period, (k) => p.get(k)));
      setShown(PAGE);
      setOpen(null);
    });
  }, [sp, period]);
  // 다시 열거나 주소를 보내도 같은 화면이 나오게 한다
  useEffect(() => {
    const url = urlOf(period, view);
    if (location.pathname !== "/joint-buying") return;
    if (location.pathname + location.search !== url) window.history.replaceState(null, "", url);
    written.current = url;
  }, [period, view]);
  useEffect(() => {
    if (refocusPeriod) periodRef.current?.focus({ preventScroll: true });
    refocusPeriod = false;
  }, []);

  const change = (part: Partial<JointView>) => {
    markRefocus(false); // 기간을 바꾸는 사이 다른 칸을 쓰기 시작했으면 초점을 뺏지 않는다
    setView((v) => ({ ...v, ...part }));
    setShown(PAGE);
    setOpen(null);
  };
  const goPeriod = (p: JointPeriod) => {
    if (p === period || pending) return;
    markRefocus(true);
    const next: JointView = {
      ...view,
      minJoint: defaultMinJoint(p),
      sort: view.sort === defaultSort(period) ? defaultSort(p) : view.sort,
    };
    startTransition(() => router.push(urlOf(p, next), { scroll: false }));
  };
  const detailDays = period === 20 ? 20 : 10;
  const showMore = () => {
    const first = shown;
    flushSync(() => setShown(shown + PAGE));
    // 표와 줄 목록 가운데 보이는 쪽의, 새로 나온 첫 종목으로 초점을 옮긴다
    const all = [...(listRef.current?.querySelectorAll<HTMLElement>(`[data-i="${first}"]`) ?? [])];
    all.find((el) => el.offsetParent !== null)?.focus({ preventScroll: true });
  };
  const load = (code: string) => {
    if (asked.current.has(code)) return;
    asked.current.add(code);
    setDetails((d) => ({ ...d, [code]: "loading" }));
    fetch(`/api/investor-detail?code=${code}&days=${detailDays}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => setDetails((d) => ({ ...d, [code]: j.days })))
      .catch(() => {
        asked.current.delete(code); // 접었다 펴면 다시 받는다
        setDetails((d) => ({ ...d, [code]: "error" }));
      });
  };
  const toggle = (code: string) => {
    if (open === code) return setOpen(null);
    setOpen(code);
    load(code);
  };

  const list = useMemo(() => selectRows(rows, view), [rows, view]);
  const searching = isSearching(view);
  const base: JointView = { minJoint: defaultMinJoint(period), minEok: DEFAULT_MIN_EOK, market: "all", sort: defaultSort(period), query: "" };
  const changed = view.minJoint !== base.minJoint || view.minEok !== base.minEok || view.market !== base.market;
  const sorts = (Object.keys(SORT_LABEL) as JointSort[]).filter((s) => period !== 1 || s !== "joint");

  const select = `h-11 w-full min-w-0 rounded-lg border border-foreground/25 bg-background px-2 text-base md:w-auto md:text-sm ${FOCUS}`;
  const filters = (
    <>
      {period !== 1 && (
        <select aria-label="함께 산 날" value={view.minJoint} onChange={(e) => change({ minJoint: Number(e.target.value) })} className={select}>
          {jointOptions(period).map((o) => (
            <option key={o.v} value={o.v}>{o.t}</option>
          ))}
        </select>
      )}
      <select aria-label="최소 금액" value={view.minEok} onChange={(e) => change({ minEok: Number(e.target.value) })} className={select}>
        {EOK_OPTIONS.map((o) => (
          <option key={o.v} value={o.v}>{o.t}</option>
        ))}
      </select>
      <select aria-label="시장" value={view.market} onChange={(e) => change({ market: e.target.value as JointMarket })} className={select}>
        {(Object.keys(MARKET_LABEL) as JointMarket[]).map((m) => (
          <option key={m} value={m}>{MARKET_LABEL[m]}</option>
        ))}
      </select>
    </>
  );
  const filterText = [
    period === 1 ? "" : view.minJoint === 0 ? "합계만 양수도" : `${view.minJoint}일 이상`,
    view.minEok === 0 ? "금액 제한 없음" : `${view.minEok}억원 이상`,
    view.market === "all" ? "" : MARKET_LABEL[view.market],
  ]
    .filter(Boolean)
    .join(", ");
  const resetButton = (
    <button type="button" onClick={() => {
        change({ ...base, sort: view.sort });
        resultRef.current?.focus({ preventScroll: true });
      }} className={`h-11 rounded-lg px-2 text-sm font-semibold underline underline-offset-4 ${FOCUS}`}>
      처음 조건으로
    </button>
  );

  // 걸린 조건을 모두 적는다 (개수가 무엇을 센 것인지 헷갈리지 않게)
  const head =
    period === 1
      ? ["하루 동안 함께 산", "하루 동안 함께 샀고"]
      : view.minJoint === 0
        ? [`최근 ${period}거래일 합계가 셋 다 순매수인`, `최근 ${period}거래일 합계가 셋 다 순매수이고`]
        : view.minJoint === period
          ? [`최근 ${period}거래일 내내 함께 산`, `최근 ${period}거래일 내내 함께 샀고`]
          : [`최근 ${period}거래일 중 ${view.minJoint}일 이상 함께 산`, `최근 ${period}거래일 중 ${view.minJoint}일 이상 함께 샀고`];
  const what = `${view.minEok === 0 ? head[0] : `${head[1]}, 셋이 각각 ${view.minEok}억원 이상 산`} ${view.market === "all" ? "" : view.market === "KOSPI" ? "코스피 " : "코스닥 "}종목은`;
  const mixed = " 같은 날 산 적이 없는 종목도 들어 있습니다.";
  const count = <b className="whitespace-nowrap text-foreground">{list.length}개</b>;
  const sentence = searching ? (
    <>
      기간 합계가 셋 다 순매수인 {rows.length}종목에서 찾은 종목은 {count}입니다.
      {list.some((r) => r.joint === 0) && mixed}
    </>
  ) : (
    <>
      {what} {count}입니다.
      {view.minJoint === 0 && mixed}
    </>
  );

  return (
    <section className="mt-6" aria-busy={pending}>
      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
        <div role="group" aria-label="기간" className="grid grid-cols-3 overflow-hidden rounded-lg border border-foreground/25 text-sm md:inline-grid md:w-52">
          {JOINT_PERIODS.map((p) => (
            <button
              key={p}
              ref={p === period ? periodRef : undefined}
              type="button"
              aria-pressed={p === period}
              aria-disabled={pending}
              onClick={() => goPeriod(p)}
              className={`h-11 ${FOCUS} focus-visible:ring-inset ${p === period ? "bg-foreground font-bold text-background" : "text-muted-foreground"}`}
            >
              {PERIOD_LABEL[p]}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={view.query}
          onChange={(e) => change({ query: e.target.value.slice(0, 40) })}
          placeholder="종목 이름이나 코드"
          aria-label="종목 찾기"
          className={`h-11 w-full min-w-0 rounded-lg border border-foreground/25 bg-background px-3 text-base md:w-48 md:text-sm ${FOCUS}`}
        />
        <select aria-label="정렬" value={view.sort} onChange={(e) => change({ sort: e.target.value as JointSort })} className={select}>
          {sorts.map((s) => (
            <option key={s} value={s}>{SORT_LABEL[s]}</option>
          ))}
        </select>
        {!searching && (
          <>
            <div className="hidden gap-2 md:flex">{filters}</div>
            <details className="group/f rounded-lg border border-foreground/25 md:hidden">
              <summary className={`flex h-11 cursor-pointer items-center px-3 text-sm ${FOCUS}`}>
                거르기 <span className="ml-2 min-w-0 flex-1 truncate text-muted-foreground">{filterText}</span>
                <span className="group-open/f:rotate-180"><Chevron on={false} /></span>
              </summary>
              <div className="flex flex-col gap-2 px-3 pb-3">{filters}</div>
            </details>
          </>
        )}
      </div>

      <div className="mt-3 flex min-h-11 flex-wrap items-center gap-x-3 text-[15px] text-muted-foreground">
        <p ref={resultRef} tabIndex={-1} aria-live="polite" className="outline-none">{pending ? "불러오고 있습니다." : sentence}</p>
        {changed && !searching && resetButton}
      </div>

      <div ref={listRef} className={`@container ${pending ? "opacity-50" : ""}`}>
        {list.length === 0 ? (
          <div className="rounded-lg bg-muted/50 px-4 py-8 text-center text-sm leading-relaxed">
            {rows.length === 0 ? (
              <p>이 기간에는 셋이 모두 순매수한 종목이 없습니다.</p>
            ) : searching ? (
              <p>
                이 기간에 셋 다 순매수한 종목 중에는 &apos;{view.query.trim()}&apos;이(가) 없습니다.
                <br />
                살펴보는 {data.universe.toLocaleString("ko-KR")}종목에 들어 있지 않을 수도 있습니다.
              </p>
            ) : (
              <>
                <p>조건에 맞는 종목이 없습니다. 함께 산 날이나 최소 금액을 낮춰 보세요.</p>
                {changed && resetButton}
              </>
            )}
          </div>
        ) : (
          <>
            {period !== 1 && (
              <p className="mb-2 text-xs text-muted-foreground">
                <span aria-hidden="true" className="mr-1 inline-block h-2.5 w-2.5 rounded-[2px] bg-red-600 align-[-1px] dark:bg-red-400" />
                칠한 칸은 셋이 함께 산 날이며, 오른쪽이 최근입니다. 종목을 누르면 하루하루 숫자가 나옵니다.
              </p>
            )}
            <DesktopTable period={period} rows={list.slice(0, shown)} open={open} details={details} onToggle={toggle} />
            <MobileList period={period} rows={list.slice(0, shown)} open={open} details={details} onToggle={toggle} />
            {list.length > shown && (
              <button type="button" onClick={showMore} className={`mt-4 h-11 w-full rounded-lg border border-border text-sm font-semibold ${FOCUS}`}>
                더 보기 ({shown} / {list.length})
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

interface ListProps {
  period: JointPeriod;
  rows: JointRow[];
  open: string | null;
  details: Record<string, DetailState>;
  onToggle: (code: string) => void;
}

const marketText = (r: JointRow) => (r.market === "KOSPI" ? "코스피" : r.market === "KOSDAQ" ? "코스닥" : null);
const subText = (r: JointRow) => [r.name === r.code ? null : r.code, marketText(r), r.cap ? `시총 ${capText(r.cap)}` : null].filter(Boolean).join(" · ");
const NewNote = ({ r, period }: { r: JointRow; period: JointPeriod }) =>
  r.days < period ? <span className="block text-xs text-amber-700 dark:text-amber-400">자료 {r.days}일치뿐</span> : null;

function Chevron({ on }: { on: boolean }) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" className={`shrink-0 text-muted-foreground ${on ? "rotate-180" : ""}`}>
      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DesktopTable({ period, rows, open, details, onToggle }: ListProps) {
  const th = "py-2 pl-3 font-normal";
  return (
    <table className="hidden w-full text-sm tabular-nums @min-[820px]:table">
      <caption className="sr-only">외국인, 투신, 사모가 함께 순매수한 종목과 기간 합계 금액</caption>
      <thead>
        <tr className="border-b border-border text-right text-xs text-muted-foreground">
          <th scope="col" className="py-2 text-left font-normal">종목</th>
          <th scope="col" className={`${th} text-left`}>{period === 1 ? "연속" : "함께 산 날"}</th>
          <th scope="col" className={th}>외국인</th>
          <th scope="col" className={th}>투신</th>
          <th scope="col" className={th}>사모</th>
          <th scope="col" className={th}>셋 합계</th>
          <th scope="col" className={th}>{period === 1 ? "하루 등락" : "기간 등락"}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const on = open === r.code;
          return (
            <Fragment key={r.code}>
              <tr className={`text-right align-top ${on ? "" : "border-b border-border/60"}`}>
                <th scope="row" className="py-1.5 text-left font-normal">
                  <button
                    type="button"
                    data-i={i}
                    aria-expanded={on}
                    aria-controls={on ? `d-${r.code}` : undefined}
                    onClick={() => onToggle(r.code)}
                    className={`group flex min-h-11 w-full items-start gap-1 rounded-md py-1 text-left ${FOCUS}`}
                  >
                    <span className="mt-0.5"><Chevron on={on} /></span>
                    <span className="min-w-0">
                      <span className="block font-semibold underline-offset-2 group-hover:underline">{r.name}</span>
                      <span className="block whitespace-nowrap text-xs text-muted-foreground">{subText(r)}</span>
                      <NewNote r={r} period={period} />
                    </span>
                  </button>
                </th>
                <td className="whitespace-nowrap py-2.5 pl-3 text-left">
                  {period === 1 ? (
                    streakText(r) || <span className="text-muted-foreground">하루</span>
                  ) : (
                    <>
                      <span className="flex items-center gap-2"><DayCells mask={r.mask} /> {jointText(r)}</span>
                      {streakText(r) && <span className="block text-xs text-muted-foreground">최근까지 {streakText(r)}</span>}
                    </>
                  )}
                </td>
                <td className="whitespace-nowrap py-2.5 pl-3">{eokText(r.foreign)}</td>
                <td className="whitespace-nowrap py-2.5 pl-3">{eokText(r.trust)}</td>
                <td className="whitespace-nowrap py-2.5 pl-3">{eokText(r.priv)}</td>
                <td className="whitespace-nowrap py-2.5 pl-3">
                  <span className="block font-semibold">{eokText(r.total)}</span>
                  {r.capPct != null && <span className="block text-xs text-muted-foreground">시총의 {capPctText(r.capPct)}</span>}
                </td>
                <td className={`whitespace-nowrap py-2.5 pl-3 ${toneOf(r.changePct)}`}>{pctText(r.changePct)}</td>
              </tr>
              {on && (
                <tr className="border-b border-border/60">
                  <td colSpan={7} id={`d-${r.code}`} className="pb-4 pl-5">
                    <DayDetail code={r.code} name={r.name} state={details[r.code]} />
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function MobileList({ period, rows, open, details, onToggle }: ListProps) {
  return (
    <ul className="border-t border-border tabular-nums @min-[820px]:hidden">
      {rows.map((r, i) => {
        const on = open === r.code;
        return (
          <li key={r.code} className="border-b border-border/60">
            <button
              type="button"
              data-i={i}
              aria-expanded={on}
              aria-controls={on ? `m-${r.code}` : undefined}
              onClick={() => onToggle(r.code)}
              className={`block min-h-11 w-full py-3 text-left ${FOCUS}`}
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words text-[15px] font-semibold">
                  {r.name} <span className="text-xs font-normal text-muted-foreground">{marketText(r)}</span>
                </span>
                <span className="shrink-0 text-[15px] font-semibold"><span className="text-xs font-normal text-muted-foreground">셋 합계 </span>{eokText(r.total)}</span>
              </span>
              <span className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px]">
                <span className="flex flex-wrap items-center gap-x-2">
                  {period !== 1 && <DayCells mask={r.mask} />}
                  <span>{[period === 1 ? "" : jointText(r), streakText(r)].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="text-muted-foreground">{r.capPct != null && `시총의 ${capPctText(r.capPct)}`}</span>
              </span>
              <span className="mt-1 flex items-end justify-between gap-3 text-[13px] text-muted-foreground">
                <span className="flex min-w-0 flex-wrap gap-x-2.5">
                  <span className="whitespace-nowrap">외국인 {eokText(r.foreign)}</span>
                  <span className="whitespace-nowrap">투신 {eokText(r.trust)}</span>
                  <span className="whitespace-nowrap">사모 {eokText(r.priv)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className="whitespace-nowrap">{period === 1 ? "하루 등락" : "기간 등락"} <span className={toneOf(r.changePct)}>{pctText(r.changePct)}</span></span>
                  <Chevron on={on} />
                </span>
              </span>
              <NewNote r={r} period={period} />
            </button>
            {on && (
              <div id={`m-${r.code}`} className="pb-4">
                <DayDetail code={r.code} name={r.name} state={details[r.code]} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
