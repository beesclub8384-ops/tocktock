/**
 * 개미 동향 — 개인투자자의 말(댓글)과 행동(실제 돈)을 나란히 본다.
 *
 * 데이터: Supabase (ant_* 테이블). cron 두 개가 매일 채운다.
 *   /api/cron/ant-trend-collect  (KST 19:00) 수집
 *   /api/cron/ant-trend-classify (KST 19:30) 분류·판정
 * 예측은 하지 않는다. 지금 상태와 지나온 기록만 보여 준다.
 */
import Link from "next/link";
import { antTrendDb } from "@/lib/ant-trend/supabase";
import { AI_PAUSED } from "@/lib/ant-trend/classify";
import {
  QUADRANT_LABEL,
  SENTIMENT_GUIDE,
  SENTIMENT_LABEL,
  type Sentiment,
  type FundsDailyRow,
  type MarketDailyRow,
  type Quadrant,
  type SummaryRow,
} from "@/lib/ant-trend/types";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "개미 동향 | TockTock",
  description: "개인투자자의 댓글(말)과 실제 매매(행동)를 나란히 놓고 지금 상태를 봅니다.",
};

const fmtEok = (v: number | null | undefined) =>
  v == null ? "—" : `${v > 0 ? "+" : ""}${Math.round(v).toLocaleString("ko-KR")}억`;
const fmtJo = (v: number | null | undefined) =>
  v == null ? "—" : `${(v / 10000).toFixed(1)}조`;
const fmtPct = (v: number | null | undefined) =>
  v == null ? "—" : `${v > 0 ? "+" : ""}${Number(v).toFixed(2)}%`;
const signColor = (v: number | null | undefined) =>
  v == null ? "" : v > 0 ? "text-red-600" : v < 0 ? "text-blue-600" : "";

interface SourceRow {
  id: string;
  kind: string;
  name: string;
  resolved_title: string | null;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
  last_count: number | null;
}

async function load() {
  const db = antTrendDb();
  if (!db) return null;
  const [summary, market, funds, sources, runs] = await Promise.all([
    db.from("ant_daily_summary").select("*").order("date", { ascending: false }).limit(10),
    db.from("ant_market_daily").select("*").order("date", { ascending: false }).limit(15),
    db.from("ant_funds_daily").select("*").order("date", { ascending: false }).limit(15),
    db.from("ant_sources").select("id,kind,name,resolved_title,last_run_at,last_status,last_error,last_count").order("id"),
    db.from("ant_runs").select("job,started_at,ok,detail").order("started_at", { ascending: false }).limit(4),
  ]);
  return {
    summary: (summary.data ?? []) as SummaryRow[],
    market: (market.data ?? []) as MarketDailyRow[],
    funds: (funds.data ?? []) as FundsDailyRow[],
    sources: (sources.data ?? []) as SourceRow[],
    runs: (runs.data ?? []) as { job: string; started_at: string; ok: boolean | null; detail: { errors?: string[] } | null }[],
    error: summary.error?.message ?? market.error?.message ?? null,
  };
}

function QuadrantGrid({ active }: { active: Quadrant | null }) {
  const cell = (q: Quadrant) => {
    const on = q === active;
    const mismatch = q === "bright_sell" || q === "dark_buy";
    return (
      <div
        className={`rounded-lg border p-4 ${on ? "border-2 border-foreground bg-muted" : "opacity-60"}`}
      >
        <div className="font-semibold">
          {QUADRANT_LABEL[q].title} {on && <span className="ml-1 text-sm">◀ 지금</span>}
        </div>
        <div className="mt-1 text-sm text-muted-foreground">{QUADRANT_LABEL[q].desc}</div>
        {mismatch && <div className="mt-1 text-xs text-muted-foreground">말과 행동이 어긋남</div>}
      </div>
    );
  };
  return (
    <div className="grid grid-cols-[auto_1fr_1fr] gap-2 text-sm">
      <div />
      <div className="text-center text-muted-foreground">행동: 판다 (순매도)</div>
      <div className="text-center text-muted-foreground">행동: 산다 (순매수)</div>
      <div className="self-center pr-2 text-muted-foreground">말: 긍정 많음</div>
      {cell("bright_sell")}
      {cell("bright_buy")}
      <div className="self-center pr-2 text-muted-foreground">말: 부정 많음</div>
      {cell("dark_sell")}
      {cell("dark_buy")}
    </div>
  );
}

const SHOWN: Sentiment[] = ["positive", "negative"];

function CategoryBars({ s }: { s: SummaryRow }) {
  const total = s.total_comments || 0; // 긍정 + 부정
  return (
    <div className="space-y-2">
      {SHOWN.map((c) => {
        const n = s.category_counts?.[c] ?? 0;
        const pct = total ? (n / total) * 100 : 0;
        const tone = c === "positive" ? "bg-red-400" : "bg-blue-400";
        return (
          <div key={c} className="flex items-center gap-3 text-sm">
            <div className="w-24 shrink-0">{SENTIMENT_LABEL[c]}</div>
            <div className="h-3 flex-1 rounded bg-muted">
              <div className={`h-3 rounded ${tone}`} style={{ width: `${pct}%` }} />
            </div>
            <div className="w-24 shrink-0 text-right tabular-nums">
              {pct.toFixed(0)}% ({n})
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default async function AntTrendPage() {
  const data = await load();

  return (
    <div className="max-w-4xl px-4 sm:px-8 py-20">
      <header className="mb-12">
        <h1 className="text-4xl font-bold tracking-tight">개미 동향</h1>
        <p className="mt-2 text-muted-foreground">
          개인투자자가 <b>말로는</b> 어떻고 <b>돈으로는</b> 어떻게 움직이는지 나란히 봅니다. 예측은 하지 않습니다.
        </p>
        {AI_PAUSED && (
          <p className="mt-3 rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-800">
            지금은 AI 분류를 멈춰 두었습니다. 댓글 수집은 계속되지만 새 댓글은 긍정·부정으로 나뉘지 않아 판정에 들어가지 않습니다.
          </p>
        )}
      </header>

      {!data ? (
        <div className="rounded-lg border p-6">
          Supabase 설정이 아직 없습니다. Vercel 환경변수에 <code>SUPABASE_URL</code>,{" "}
          <code>SUPABASE_SERVICE_ROLE_KEY</code> 를 넣어 주세요.
        </div>
      ) : (
        <Body data={data} />
      )}
    </div>
  );
}

function Body({ data }: { data: NonNullable<Awaited<ReturnType<typeof load>>> }) {
  const latest = data.summary.find((s) => s.total_comments > 0) ?? data.summary[0] ?? null;
  const marketAsc = [...data.market].sort((a, b) => a.date.localeCompare(b.date));
  const fundsAsc = [...data.funds].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="space-y-14">
      {data.error && (
        <div className="rounded-lg border border-red-300 p-4 text-sm text-red-700">읽기 오류: {data.error}</div>
      )}

      {/* 1. 지금 상태 */}
      <section>
        <h2 className="mb-2 text-xl font-semibold">1. 지금 개인은 어느 칸에 있나</h2>
        {latest ? (
          <p className="mb-4 text-sm text-muted-foreground">
            {latest.date} 기준 · 행동은 최근 5거래일 코스피+코스닥 개인 순매수 합{" "}
            <b className={signColor(latest.indiv_net_5d_eok)}>{fmtEok(latest.indiv_net_5d_eok)}</b> · 말은 긍정 댓글{" "}
            {latest.bright_count}개 vs 부정 댓글 {latest.dark_count}개
            {latest.quadrant == null && " · 판정 보류(자료 부족 또는 긍정·부정 동률)"}
          </p>
        ) : (
          <p className="mb-4 text-sm text-muted-foreground">아직 판정이 없습니다. 첫 수집 후 생깁니다.</p>
        )}
        <QuadrantGrid active={latest?.quadrant ?? null} />
        <p className="mt-3 text-xs text-muted-foreground">
          긍정 = {SENTIMENT_GUIDE.positive}. 부정 = {SENTIMENT_GUIDE.negative}. 빼기(시장 방향과 관계없는 글)는 세지 않습니다.
        </p>
      </section>

      {/* 2. 말 */}
      {latest && latest.total_comments > 0 && (
        <section>
          <h2 className="mb-2 text-xl font-semibold">2. 말: 댓글은 긍정인가 부정인가 ({latest.date})</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            긍정·부정 댓글 {latest.total_comments}개 (빼기 {latest.category_counts?.exclude ?? 0}개는 제외) · 욕설 섞인 댓글{" "}
            {latest.total_comments ? Math.round((latest.profanity_count / latest.total_comments) * 100) : 0}%
          </p>
          <CategoryBars s={latest} />
          <div className="mt-8 space-y-5">
            {SHOWN.filter((c) => (latest.samples?.[c]?.length ?? 0) > 0).map((c) => (
              <div key={c}>
                <div className="mb-1 text-sm font-semibold">{SENTIMENT_LABEL[c]} — 대표 댓글 원문</div>
                <ul className="space-y-1 text-sm">
                  {latest.samples[c]!.map((x, i) => (
                    <li key={i} className="border-l-2 pl-3">
                      “{x.text}” <span className="text-xs text-muted-foreground">· {x.source}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3. 행동 */}
      <section>
        <h2 className="mb-2 text-xl font-semibold">3. 행동: 실제 돈은 어떻게 움직였나</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          개인 순매수(억원, 매수=+). 개인은 내린 날 사는 경향이 강해서, 순매수는 그날 지수 방향과 같이 읽습니다.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 text-left">날짜</th>
                <th className="text-right">코스피</th>
                <th className="text-right">개인(코스피)</th>
                <th className="text-right">코스닥</th>
                <th className="text-right">개인(코스닥)</th>
              </tr>
            </thead>
            <tbody>
              {[...marketAsc].reverse().slice(0, 10).map((m) => (
                <tr key={m.date} className="border-b">
                  <td className="py-1.5">{m.date}</td>
                  <td className={`text-right ${signColor(m.kospi_chg_pct)}`}>{fmtPct(m.kospi_chg_pct)}</td>
                  <td className={`text-right ${signColor(m.kospi_indiv_net_eok)}`}>{fmtEok(m.kospi_indiv_net_eok)}</td>
                  <td className={`text-right ${signColor(m.kosdaq_chg_pct)}`}>{fmtPct(m.kosdaq_chg_pct)}</td>
                  <td className={`text-right ${signColor(m.kosdaq_indiv_net_eok)}`}>{fmtEok(m.kosdaq_indiv_net_eok)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">출처: 한국투자증권 Open API 시장별 투자자매매동향(일별)</p>

        <div className="mt-8 overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 text-left">기준일</th>
                <th className="text-right">예탁금</th>
                <th className="text-right">신용융자</th>
                <th className="text-right" title="강제로 팔린 것과 스스로 갚은 것이 섞여 있음">신용 증감*</th>
                <th className="text-right">미수금</th>
                <th className="text-right">반대매매**</th>
              </tr>
            </thead>
            <tbody>
              {fundsAsc
                .map((f, i) => ({
                  f,
                  creditChg:
                    i > 0 && f.credit_total_eok != null && fundsAsc[i - 1].credit_total_eok != null
                      ? f.credit_total_eok - fundsAsc[i - 1].credit_total_eok!
                      : null,
                }))
                .reverse()
                .slice(0, 10)
                .map(({ f, creditChg }) => (
                  <tr key={f.date} className="border-b">
                    <td className="py-1.5">{f.date}</td>
                    <td className="text-right">{fmtJo(f.deposit_eok)}</td>
                    <td className="text-right">{fmtJo(f.credit_total_eok)}</td>
                    <td className={`text-right ${signColor(creditChg)}`}>{fmtEok(creditChg)}</td>
                    <td className="text-right">{fmtEok(f.unpaid_eok)}</td>
                    <td className="text-right">{f.forced_sale_eok == null ? "—" : `${f.forced_sale_eok.toLocaleString("ko-KR")}억`}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          출처: 금융투자협회 FreeSIS (기준일 다음 영업일 공표). *신용 증감은 강제 매도와 자발적 상환이 섞여 있어 나눌 수 없습니다.
          **반대매매는 미수거래분만입니다. 신용융자 반대매매는 공식 집계가 없습니다.
        </p>
      </section>

      {/* 4. 최근 판정 기록 */}
      <section>
        <h2 className="mb-4 text-xl font-semibold">4. 최근 판정 기록</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 text-left">날짜</th>
                <th className="text-left">칸</th>
                <th className="text-right">5일 개인 순매수</th>
                <th className="text-right">긍정/부정</th>
                <th className="text-right">빼기</th>
                <th className="text-right">댓글 수</th>
              </tr>
            </thead>
            <tbody>
              {data.summary.map((s) => {
                return (
                  <tr key={s.date} className="border-b">
                    <td className="py-1.5">{s.date}</td>
                    <td>{s.quadrant ? QUADRANT_LABEL[s.quadrant].title : "판정 보류"}</td>
                    <td className={`text-right ${signColor(s.indiv_net_5d_eok)}`}>{fmtEok(s.indiv_net_5d_eok)}</td>
                    <td className="text-right">
                      {s.bright_count}/{s.dark_count}
                    </td>
                    <td className="text-right">{s.category_counts?.exclude ?? 0}</td>
                    <td className="text-right">{s.total_comments}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 5. 수집 상태 */}
      <section>
        <h2 className="mb-2 text-xl font-semibold">5. 수집 상태</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          채널 이름이 의도한 채널과 다르면 알려 주세요. 오류가 있으면 그 출처는 오늘 빠졌다는 뜻입니다.{" "}
          <Link href="/ant-trend/review" className="underline">
            주간 분류 검사 하러 가기 →
          </Link>
          {" · "}
          <Link href="/ant-trend/label" className="underline">
            정답 달기 →
          </Link>
        </p>
        <table className="w-full text-sm">
          <thead className="text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 text-left">출처</th>
              <th className="text-left">찾은 채널</th>
              <th className="text-left">마지막 결과</th>
            </tr>
          </thead>
          <tbody>
            {data.sources.map((s) => (
              <tr key={s.id} className="border-b align-top">
                <td className="py-1.5">{s.name}</td>
                <td className="text-muted-foreground">{s.kind === "youtube" ? s.resolved_title ?? "아직 못 찾음" : "—"}</td>
                <td className={s.last_status === "error" ? "text-red-600" : ""}>
                  {s.last_status == null
                    ? "아직 실행 전"
                    : s.last_status === "ok"
                      ? `정상 · 새 댓글 ${s.last_count ?? 0}개`
                      : `오류: ${s.last_error ?? ""}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data.runs.length > 0 && (
          <ul className="mt-4 space-y-1 text-xs text-muted-foreground">
            {data.runs.map((r, i) => (
              <li key={i}>
                {new Date(r.started_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} · {r.job} ·{" "}
                {r.ok ? "정상" : `문제 있음: ${(r.detail?.errors ?? []).join(" / ").slice(0, 300)}`}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 6. 한계 */}
      <section className="text-sm text-muted-foreground">
        <h2 className="mb-2 text-xl font-semibold text-foreground">6. 이 화면이 알려 주지 못하는 것</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>댓글을 쓰는 사람은 개인투자자의 일부입니다. 그래서 말은 반드시 돈의 움직임과 같이 봅니다.</li>
          <li>통계의 &quot;개인&quot;에는 큰손 개인도 섞여 있습니다.</li>
          <li>개인이 산 만큼 누군가는 팔았습니다. 순매수 하나로 심리를 단정하지 않습니다.</li>
          <li>댓글의 긍정·부정·빼기는 AI가 나눕니다. 매주 50개를 사람이 검사해 틀린 비율을 기록합니다.</li>
          <li>종목토론방은 글 제목만 읽습니다.</li>
        </ul>
      </section>
    </div>
  );
}
