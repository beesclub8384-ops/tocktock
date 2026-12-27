"use client";

import { useCallback, useEffect, useState } from "react";
import { INDICATORS, MARKET_IDS, SECTIONS, type IndicatorDef } from "@/lib/global-indicators-catalog";
import type { GlobalIndicatorsResponse, LiveIndicatorData } from "@/lib/types/global-indicators";
import { DIR_COLOR, dirColor, formatChange, formatKst, resolve } from "./format";
import { IndicatorDialog } from "./indicator-dialog";

type Load = { state: "loading" | "ready" | "failed"; res: GlobalIndicatorsResponse | null };

const SUB = "text-zinc-600 dark:text-zinc-400";
const WARN = "text-amber-800 dark:text-amber-300";
const PANEL = "rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900";
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 focus-visible:ring-offset-background";

function Card({ def, d, wide, onOpen }: { def: IndicatorDef; d: LiveIndicatorData | undefined; wide: boolean; onOpen: () => void }) {
  const v = resolve(def, d);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      className={`${PANEL} ${FOCUS} flex min-h-[136px] w-full cursor-pointer flex-col p-3 text-left transition-colors hover:border-zinc-400 sm:p-4 dark:hover:border-zinc-600 ${wide ? "max-md:col-span-2" : ""}`}
    >
      <span className="text-sm font-semibold leading-snug">{def.name}</span>
      <span className={`mt-2 flex flex-wrap items-baseline gap-x-1 ${v.old ? SUB : ""}`}>
        <span className="text-2xl font-bold leading-none tabular-nums sm:text-[28px]">{v.shown}</span>
        {def.unit && v.shown !== "—" && <span className={`text-xs ${SUB}`}>{def.unit}</span>}
      </span>
      {v.change && (
        <span className={`mt-2 text-xs font-medium tabular-nums ${dirColor(v.change.dir)}`}>
          <span aria-hidden>
            {/* 시세의 비교 대상은 위 요약 상자에 적었다. 공식 통계는 저마다 달라 카드에 적는다 */}
            {def.dateKind !== "market" && v.change.dir !== null && <span className={`font-normal ${SUB}`}>{def.compare} </span>}
            <span className="whitespace-nowrap">{v.change.text}</span>
          </span>
          <span className="sr-only">
            {def.compare} {v.change.spoken}
          </span>
        </span>
      )}
      <span className="mt-auto flex flex-col gap-0.5 pt-2 text-xs">
        {v.notice && <span className={`font-medium ${WARN}`}>{v.notice}</span>}
        {v.date && <span className={SUB}>{v.date}</span>}
      </span>
    </button>
  );
}

function Skeleton({ wide }: { wide: boolean }) {
  return (
    <div className={`${PANEL} min-h-[136px] p-3 sm:p-4 ${wide ? "max-md:col-span-2" : ""}`}>
      <div className="animate-pulse motion-reduce:animate-none">
        <div className="h-4 w-2/3 rounded bg-zinc-200 dark:bg-zinc-800" />
        <div className="mt-3 h-7 w-1/2 rounded bg-zinc-200 dark:bg-zinc-800" />
        <div className="mt-3 h-3 w-2/5 rounded bg-zinc-200 dark:bg-zinc-800" />
      </div>
    </div>
  );
}

function Summary({ byId }: { byId: Map<string, LiveIndicatorData> }) {
  const groups: Record<"up" | "down" | "flat" | "none", string[]> = { up: [], down: [], flat: [], none: [] };
  for (const def of INDICATORS) {
    if (!MARKET_IDS.includes(def.id)) continue;
    const d = byId.get(def.id);
    const dir = d && d.value !== null ? formatChange(def, d).dir : null;
    groups[dir === 1 ? "up" : dir === -1 ? "down" : dir === 0 ? "flat" : "none"].push(def.name);
  }
  const rows = [
    { key: "up", label: "▲ 오름", color: DIR_COLOR.up },
    { key: "down", label: "▼ 내림", color: DIR_COLOR.down },
    { key: "flat", label: "변동 없음", color: DIR_COLOR.flat },
    { key: "none", label: "비교 못 함", color: DIR_COLOR.flat },
  ] as const;
  return (
    <section aria-labelledby="gi-summary" className={`${PANEL} mt-5 p-4`}>
      <h2 id="gi-summary" className="text-sm font-bold">
        시세 {MARKET_IDS.length}개, 마지막 거래에서 어떻게 움직였나
      </h2>
      <dl className="mt-3 space-y-1.5 text-sm">
        {rows
          .filter((r) => groups[r.key].length > 0)
          .map((r) => (
            <div key={r.key} className="flex gap-3">
              <dt className={`w-20 shrink-0 font-semibold ${r.color}`}>
                {r.label} {groups[r.key].length}
              </dt>
              <dd>{groups[r.key].join(", ")}</dd>
            </div>
          ))}
      </dl>
      <p className={`mt-3 text-xs leading-relaxed ${SUB}`}>
        환율은 마지막 시세의 24시간 전, 나머지는 직전 거래일과 비교했습니다. 쉬는 날에는 마지막 시세를 보여 줍니다. 빨강은 오름, 파랑은 내림일 뿐 좋고 나쁨을 뜻하지 않습니다.
      </p>
    </section>
  );
}

async function request(signal: AbortSignal): Promise<GlobalIndicatorsResponse> {
  const res = await fetch("/api/global-indicators", { signal });
  if (!res.ok) throw new Error(`global-indicators ${res.status}`);
  const json = (await res.json()) as GlobalIndicatorsResponse;
  if (!Array.isArray(json.data)) throw new Error("global-indicators 응답 형식 오류");
  return json;
}

export function IndicatorsView() {
  const [load, setLoad] = useState<Load>({ state: "loading", res: null });
  const [attempt, setAttempt] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    request(ctrl.signal)
      .then((res) => setLoad({ state: "ready", res }))
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        console.error("global-indicators fetch error:", err);
        setLoad((prev) => ({ state: "failed", res: prev.res }));
      });
    return () => ctrl.abort();
  }, [attempt]);

  const retry = () => {
    setLoad((prev) => ({ state: "loading", res: prev.res }));
    setAttempt((n) => n + 1);
  };
  const close = useCallback(() => setOpenId(null), []);

  const { state, res } = load;
  const byId = new Map((res?.data ?? []).map((d) => [d.id, d]));
  const first = state === "loading" && !res && attempt === 0;
  // 외부에서 받는 값이 하나도 오지 않았으면(응답은 왔어도) 전체 실패로 안내한다
  const allMissing = res !== null && res.data.every((d) => d.value === null || d.manual);
  const down = state === "failed" || (state === "ready" && allMissing);
  const missing = res ? INDICATORS.filter((d) => (byId.get(d.id)?.value ?? null) === null).length : 0;
  const openDef = INDICATORS.find((d) => d.id === openId);

  return (
    <div className="container mx-auto max-w-5xl break-keep px-4 py-6 pb-40 sm:px-6 sm:py-8 lg:pb-10">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">글로벌 지표</h1>
      <p className={`mt-2 text-sm leading-relaxed ${SUB}`}>
        환율, 미국 금리, 원자재, 미국 경제 숫자를 한곳에 모았습니다. 카드를 누르면 뜻과 출처를 볼 수 있습니다.
      </p>
      <p className={`mt-1 min-h-4 text-xs ${SUB}`} aria-live="polite">
        {first ? "불러오는 중입니다." : res && !down ? `${formatKst(res.fetchedAt)}에 모은 값입니다. 자료마다 기준일이 다릅니다.` : ""}
      </p>

      {(down || (state === "loading" && !first)) && (
        <div role="status" className={`${PANEL} mt-5 flex flex-wrap items-center justify-between gap-3 p-4 text-sm`}>
          <span>{state === "loading" ? "다시 불러오는 중입니다." : "지금은 새 자료를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요."}</span>
          <button
            type="button"
            onClick={state === "loading" ? undefined : retry}
            aria-disabled={state === "loading"}
            className={`${FOCUS} h-11 rounded-lg border border-zinc-300 px-4 font-semibold hover:bg-accent aria-disabled:opacity-50 dark:border-zinc-700`}
          >
            다시 불러오기
          </button>
        </div>
      )}
      {!down && missing > 0 && <p className={`mt-5 text-sm font-medium ${WARN}`}>{missing}개 지표는 새 값을 받지 못했습니다. 카드에 따로 표시했습니다.</p>}

      {first ? <div className={`${PANEL} mt-5 h-44 animate-pulse motion-reduce:animate-none`} /> : !down && res && <Summary byId={byId} />}

      {SECTIONS.map((s) => {
        const items = INDICATORS.filter((d) => d.section === s.id);
        return (
          <section key={s.id} aria-labelledby={`gi-${s.id}`} aria-busy={first} className="mt-8">
            <h2 id={`gi-${s.id}`} className="text-lg font-bold">
              {s.title}
            </h2>
            <p className={`mt-0.5 text-xs leading-relaxed ${SUB}`}>{s.desc}</p>
            <div className={`mt-3 grid grid-cols-2 gap-2 sm:gap-3 ${items.length % 4 === 0 ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
              {items.map((def, i) => {
                const wide = items.length % 2 === 1 && i === items.length - 1; // 휴대폰 2열에서 마지막 칸이 비지 않게
                return first ? (
                  <Skeleton key={def.id} wide={wide} />
                ) : (
                  <Card key={def.id} def={def} d={byId.get(def.id)} wide={wide} onOpen={() => setOpenId(def.id)} />
                );
              })}
            </div>
          </section>
        );
      })}

      <footer className={`mt-8 space-y-1.5 text-xs leading-relaxed ${SUB}`}>
        <p>
          출처: 시세는 Yahoo Finance(실시간이 아닐 수 있습니다), 10년물을 뺀 금리와 연준 자산·카드 연체율은 미국 연준 이사회, 물가·고용은 미국 노동통계국과 경제분석국입니다.
          상승률과 금리차는 TockTock이 계산했습니다.
        </p>
        <p>하이일드 스프레드는 저작권자의 승인이 필요해 싣지 않았습니다.</p>
        <p>투자 권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.</p>
        {res?.dataSource === "fred" && (
          // 출처를 FRED 로 되돌렸을 때만. 영어 문장은 FRED API 이용 약관 문구 그대로
          <p>
            This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.{" "}
            <a href="https://fred.stlouisfed.org/docs/api/terms_of_use.html" className="underline" target="_blank" rel="noreferrer">
              FRED® API Terms of Use
            </a>{" "}
            지금 이 페이지의 일부 값은 미국 세인트루이스 연방준비은행의 FRED® API로 받고 있습니다.
          </p>
        )}
      </footer>

      {openDef && <IndicatorDialog def={openDef} d={byId.get(openDef.id)} onClose={close} />}
    </div>
  );
}
