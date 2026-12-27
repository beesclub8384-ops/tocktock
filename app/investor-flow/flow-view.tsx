"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CODE_RE,

  HISTORY_START,
  isRealDate,
  kstDate,
  monthsBefore,
  streakOf,
  totalOf,
  type FlowTotal,
  type InvestorFlowData,
  type Subject,
} from "@/lib/investor-flow-core";
import { DailyTable } from "./daily-table";
import { FlowChart, type LineId } from "./flow-chart";
import { josa, md, pct, pill, price, shares, SUBJECT_LABEL, tone, won, wonAbs, ymd } from "./format";
import { StockPicker } from "./stock-picker";

const PERIODS = [
  { id: "1", label: "1개월" },
  { id: "3", label: "3개월" },
  { id: "6", label: "6개월" },
  { id: "12", label: "1년" },
  { id: "36", label: "3년" },
] as const;
const DEFAULT_CODE = "005930";
const LAST_KEY = "investor-flow:last";

function lastCode(): string {
  try {
    const v = localStorage.getItem(LAST_KEY);
    return v && CODE_RE.test(v) ? v : DEFAULT_CODE;
  } catch {
    return DEFAULT_CODE;
  }
}

/** 주소: ?code=005930&p=3 또는 ?code=005930&start=2026-09-01 */
export function FlowView() {
  const router = useRouter();
  const params = useSearchParams();
  const urlCode = (params.get("code") ?? "").toUpperCase();
  const urlStart = params.get("start") ?? "";
  const urlPeriod = params.get("p") ?? "";
  const valid = CODE_RE.test(urlCode);
  const custom = isRealDate(urlStart);
  const period = PERIODS.some((p) => p.id === urlPeriod) ? urlPeriod : "3";
  const [picking, setPicking] = useState(false);
  const [retry, setRetry] = useState(0);
  const [res, setRes] = useState<{ key: string; data?: InvestorFlowData; error?: string } | null>(null);

  const [lines, setLines] = useState<{ code: string; on: Record<LineId, boolean> } | null>(null);

  const go = useCallback(
    (code: string, when: { p?: string; start?: string }) => {
      const q = new URLSearchParams({ code });
      if (when.start) q.set("start", when.start);
      else q.set("p", when.p ?? "3");
      router.push(`/investor-flow?${q}`, { scroll: false });
    },
    [router]
  );

  // 주소에 종목이 없으면 마지막에 본 종목으로 시작한다
  useEffect(() => {
    if (!valid) router.replace(`/investor-flow?code=${lastCode()}&p=${period}`, { scroll: false });
  }, [valid, period, router]);

  const key = `${urlCode}|${custom ? urlStart : period}|${retry}`;
  useEffect(() => {
    if (!valid) return;
    const ac = new AbortController();
    const raw = custom ? urlStart : monthsBefore(kstDate(-1), Number(period));
    const start = raw < HISTORY_START ? HISTORY_START : raw;
    fetch(`/api/investor-flow?code=${urlCode}&start=${start}`, { signal: ac.signal })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as InvestorFlowData & { error?: string };
        if (!r.ok) return setRes({ key, error: j.error ?? "자료를 받지 못했습니다. 잠시 후 다시 시도해 주세요." });
        setRes({ key, data: j });
        try {
          localStorage.setItem(LAST_KEY, urlCode);
        } catch {}
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setRes({ key, error: "자료를 받지 못했습니다. 인터넷 연결을 확인해 주세요." });
      });
    return () => ac.abort(); // 늦게 온 앞 종목의 응답이 뒤 종목을 덮지 않게 한다
  }, [key, valid, custom, urlCode, urlStart, period]);

  const now = res?.key === key ? res : null;
  const when = custom ? { start: urlStart } : { p: period };
  return (
    <div>
      <div className="mt-5">
        <StockPicker onPick={(code) => go(code, when)} />
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="기간">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={!custom && period === p.id}
              className={pill(!custom && period === p.id)}
              onClick={() => {
                setPicking(false);
                go(urlCode, { p: p.id });
              }}
            >
              {p.label}
            </button>
          ))}
          <button type="button" aria-expanded={picking} className={pill(custom)} onClick={() => setPicking((v) => !v)}>
            {custom ? `${urlStart.replaceAll("-", ".")}부터` : "직접 고르기"}
          </button>
        </div>
        {picking && <StartDate key={urlStart} value={custom ? urlStart : ""} onPick={(start) => {
              setPicking(false);
              go(urlCode, { start });
            }} />}
      </div>

      <p role="status" className="sr-only">
        {!now ? "자료를 불러오고 있습니다." : now.data ? `${now.data.name ?? now.data.code} 자료를 열었습니다.` : ""}
      </p>
      <div aria-busy={!now}>
        {!now && <Loading />}
        {now?.error && (
          <div role="alert" className="mt-6 rounded-xl border border-amber-500/60 p-4 text-[15px]">
            <p>{now.error}</p>
            <button type="button" className={`${pill(false)} mt-3`} onClick={() => setRetry((n) => n + 1)}>
              다시 시도
            </button>
          </div>
        )}
        {now?.data && <Result key={now.data.code} data={now.data} chosen={lines?.code === urlCode ? lines.on : null} onChoose={(on) => setLines({ code: urlCode, on })} />}
      </div>
    </div>
  );
}

function StartDate({ value, onPick }: { value: string; onPick: (start: string) => void }) {
  const [v, setV] = useState(value);
  const ok = isRealDate(v) && v >= HISTORY_START && v <= kstDate(-1);
  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onPick(v);
      }}
    >
      <label htmlFor="flow-start" className="text-sm">
        시작일
      </label>
      <input
        id="flow-start"
        type="date"
        value={v}
        min={HISTORY_START}
        max={kstDate(-1)}
        onChange={(e) => setV(e.target.value)}
        className="h-10 rounded-lg border border-border bg-card px-3 text-base"
      />
      <button type="submit" disabled={!ok} className={`${pill(true)} disabled:opacity-40`}>
        보기
      </button>
      {v !== "" && !ok && <p className="w-full text-sm text-muted-foreground">2023년 12월 1일부터 어제까지 고를 수 있습니다.</p>}
    </form>
  );
}

function Loading() {
  return (
    <div className="mt-6 min-h-[1700px]" aria-hidden>
      <div className="h-8 w-56 animate-pulse rounded-lg bg-muted" />
      <div className="mt-3 h-5 w-full max-w-lg animate-pulse rounded bg-muted" />
      <div className="mt-6 h-64 animate-pulse rounded-xl bg-muted" />
      <div className="mt-6 h-96 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}

const MAIN = ["foreign", "institution", "individual", "other"] as const;
const DETAIL = ["trust", "private", "pension"] as const;

function Result({ data, chosen, onChoose }: { data: InvestorFlowData; chosen: Record<LineId, boolean> | null; onChoose: (on: Record<LineId, boolean>) => void }) {
  const { days } = data;
  const totals = useMemo(() => {
    const t = {} as Record<Subject, FlowTotal | null>;
    for (const s of [...MAIN, ...DETAIL]) t[s] = totalOf(days, s);
    return t;
  }, [days]);
  const title = data.name ?? data.code;
  const last = days.at(-1);
  if (!last)
    return (
      <p className="mt-6 rounded-xl border border-border p-4 text-[15px]">
        <b>{title}</b>: 고르신 기간에 거래 자료가 없습니다. 기간을 더 길게 골라 주세요.
      </p>
    );
  const close = days.findLast((d) => d.close)?.close ?? null;
  const base = data.baseClose ?? days.find((d) => d.close)?.close ?? null;
  const change = close && base ? (close / base - 1) * 100 : null;
  const latestFlow = days.findLast((d) => d.foreign);

  return (
    <div className="mt-7">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-2xl font-bold tracking-tight">{title}</h2>
        <span className="text-sm tabular-nums text-muted-foreground">
          {data.code}
          {data.market && ` · ${data.market === "KOSPI" ? "코스피" : "코스닥"}`}
        </span>
      </div>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2 tabular-nums">
        {close !== null && <b className="text-xl">{price(close)}</b>}
        {change !== null && (
          <span className="text-[15px]">
            이 기간 <b className={tone(change)}>{pct(change)}</b>
          </span>
        )}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {ymd(days[0].date)} ~ {ymd(last.date)} · {days.length.toLocaleString("ko-KR")}거래일
      </p>

      <Notices data={data} />
      {latestFlow ? (
        <>
          <Summary days={days} totals={totals} />
          <Totals totals={totals} comparable={data.sharesComparable} />
          <FlowChart days={days} totals={totals} name={title} chosen={chosen} onChoose={onChoose} />
          <DailyTable days={days} baseClose={data.baseClose} comparable={data.sharesComparable} />
        </>
      ) : (
        <p className="mt-6 text-[15px]">이 기간에는 투자자별 매매 자료가 없습니다. 거래가 정지된 기간일 수 있습니다.</p>
      )}
    </div>
  );
}

function Notices({ data }: { data: InvestorFlowData }) {
  const { days, shorter, missing, failed } = data;
  const list: string[] = [];
  if (failed.includes("history")) list.push(
      `지금은 과거 자료를 받지 못했습니다. ${ymd(data.requestedStart)}부터 고르셨지만 아래 합계는 ${ymd(days[0].date)}부터 더한 값이고, 중간에 빠진 날이 있을 수 있습니다. 잠시 후 다시 열어 주세요.`
    );
  if (failed.includes("recent")) list.push(`최근 자료를 받지 못해 ${md(days[days.length - 1].date)}까지만 보여 드립니다.`);
  if (shorter && !failed.includes("history"))
    list.push(
      `고르신 기간 가운데 ${ymd(days[0].date)}부터의 자료만 있습니다. 아래 합계도 그날부터 더했습니다. ` +
        (data.queued
          ? "이 종목은 과거 자료를 모으도록 차례에 올렸습니다. 보통 하루 이틀 밤 사이에 채워집니다."
          : "그 뒤에 상장했거나, 아직 과거 자료를 모으지 않은 종목입니다.")
    );
  if (missing.length > 0) {
    const [a, b] = [missing[0], missing[missing.length - 1]];
    list.push(`${a === b ? md(a) : `${ymd(a)}부터 ${ymd(b)} 사이`}에 자료가 없는 날이 ${missing.length}일 있습니다. 합계에서 빠져 있습니다.`);
  }
  if (list.length === 0) return null;
  return (
    <ul className="mt-4 max-w-3xl space-y-1.5 rounded-xl border border-amber-500/60 px-4 py-3 text-[15px] leading-relaxed">
      {list.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  );
}

/** 규칙으로 만든 사실 문장. 좋다·나쁘다는 말하지 않는다 */
function Summary({ days, totals }: { days: InvestorFlowData["days"]; totals: Record<Subject, FlowTotal | null> }) {
  const list = MAIN.map((s) => ({ s, t: totals[s] })).filter((x): x is { s: (typeof MAIN)[number]; t: FlowTotal } => !!x.t);
  const buy = list.filter((x) => x.t.value > 0).sort((a, b) => b.t.value - a.t.value)[0];
  const sell = list.filter((x) => x.t.value < 0).sort((a, b) => a.t.value - b.t.value)[0];
  const streaks = (["foreign", "institution"] as const).map((s) => ({ s, n: streakOf(days, s) })).filter((x) => Math.abs(x.n) >= 3);
  return (
    <div className="mt-5 max-w-3xl text-[17px] leading-relaxed">
      {buy && sell && (
        <p>
          가장 많이 산 쪽은 <b>{SUBJECT_LABEL[buy.s]}</b>(<b className={tone(1)}>{wonAbs(buy.t.value)}원</b> 순매수), 가장 많이 판 쪽은 <b>{SUBJECT_LABEL[sell.s]}</b>(
          <b className={tone(-1)}>{wonAbs(sell.t.value)}원</b> 순매도)입니다.
        </p>
      )}
      {streaks.length > 0 && (
        <p className="mt-1 text-[15px] text-muted-foreground">
          {streaks.map((x) => `${josa(SUBJECT_LABEL[x.s], "은는")} ${Math.abs(x.n)}거래일 연속 순${x.n > 0 ? "매수" : "매도"}`).join(", ")} 중입니다.
        </p>
      )}
    </div>
  );
}

function Totals({ totals, comparable }: { totals: Record<Subject, FlowTotal | null>; comparable: boolean }) {
  const [open, setOpen] = useState(false);
  const hasDetail = DETAIL.some((s) => totals[s]);
  const max = Math.max(1, ...MAIN.map((s) => Math.abs(totals[s]?.value ?? 0)), ...(open ? DETAIL.map((s) => Math.abs(totals[s]?.value ?? 0)) : []));
  const row = (s: Subject, sub = false) => {
    const t = totals[s];
    if (!t) return null;
    const w = (Math.abs(t.value) / max) * 50;
    return (
      <li key={s} className={`grid grid-cols-[4.5rem_1fr_7rem] items-center gap-x-3 px-4 py-3 sm:grid-cols-[6rem_1fr_9rem_10rem] ${sub ? "bg-muted/40" : ""}`}>
        <span className={sub ? "pl-2 text-sm text-muted-foreground" : "font-medium"}>{SUBJECT_LABEL[s]}</span>
        <span className="relative block h-3.5" aria-hidden>
          <span className="absolute inset-y-[-4px] left-1/2 w-px bg-border" />
          <span
            className={`absolute inset-y-0 ${t.value >= 0 ? "left-1/2 rounded-r bg-red-500/80" : "right-1/2 rounded-l bg-blue-500/80"}`}
            style={{ width: `${w}%` }}
          />
        </span>
        <span className="text-right tabular-nums">
          <b className={`whitespace-nowrap ${sub ? "text-[15px]" : "text-lg"} ${tone(t.value)}`}>
            {won(t.value)}
            {t.value !== 0 && "원"}
          </b>
          {comparable && <span className="block whitespace-nowrap text-xs text-muted-foreground">{shares(t.shares)}주</span>}
        </span>
        <span className="col-span-3 mt-0.5 whitespace-nowrap text-xs tabular-nums text-muted-foreground sm:col-span-1 sm:mt-0 sm:text-right">
          더 산 날 {t.buyDays} · 더 판 날 {t.sellDays}
        </span>
      </li>
    );
  };
  const inst = totals.institution;
  const late = DETAIL.map((s) => totals[s]).find((t) => t && inst && t.days < inst.days);
  return (
    <section className="mt-6" aria-label="투자자별 합계">
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {row("foreign")}
        {row("institution")}
        {open && DETAIL.map((s) => row(s, true))}
        {row("individual")}
        {row("other")}
      </ul>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>순매수 = 산 금액 - 판 금액</span>
        {hasDetail && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={pill(false)}>
            {open ? "기관 접기" : "기관 자세히 (투신·사모펀드·연기금)"}
          </button>
        )}
      </div>
      {open && late && inst && (
        <p className="mt-1 text-sm text-muted-foreground">
          투신·사모펀드·연기금은 {inst.days}거래일 중 {late.days}일치입니다. 세 곳을 더해도 기관 합계와 같지 않습니다(증권사·보험사·은행 등이 더 있습니다).
        </p>
      )}
      {open && !late && <p className="mt-1 text-sm text-muted-foreground">세 곳을 더해도 기관 합계와 같지 않습니다. 증권사·보험사·은행 등이 더 있습니다.</p>}
    </section>
  );
}

