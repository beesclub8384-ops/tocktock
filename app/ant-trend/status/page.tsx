/**
 * 개미 동향 수집 상태 — 운영자용 (비밀번호 보호: proxy.ts). 예전에는 공개 화면 5번 섹션에 있었다.
 */
import Link from "next/link";
import { loadStatus } from "@/lib/ant-trend/page-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "개미 동향 수집 상태 | TockTock", robots: { index: false } };

const JOB: Record<string, string> = { collect: "수집", classify: "판정" };
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "실행 전";

export default async function AntTrendStatusPage() {
  const { sources, runs } = await loadStatus();
  const boards = runs?.find((r) => r.detail?.boards)?.detail?.boards ?? {};
  return (
    <div className="mx-auto max-w-[900px] px-4 pb-36 pt-12 sm:px-8 sm:pt-20">
      <Link href="/ant-trend" className="text-sm underline">
        ← 개미 동향
      </Link>
      <h1 className="mt-2 text-3xl font-bold tracking-tight">수집 상태</h1>
      <p className="mt-3 flex gap-4 text-sm">
        <Link href="/ant-trend/review" className="underline">주간 분류 검사</Link>
        <Link href="/ant-trend/label" className="underline">정답 달기</Link>
      </p>

      <h2 className="mt-10 text-xl font-bold">출처별 마지막 결과</h2>
      {!sources && <p className="mt-3 text-sm">출처 목록을 불러오지 못했습니다.</p>}
      <ul className="mt-3 divide-y rounded-lg border text-sm">
        {(sources ?? []).map((s) => {
          const b = boards[s.id];
          return (
            <li key={s.id} className="p-3">
              <div className="flex flex-wrap justify-between gap-x-4">
                <b>{s.name}</b>
                <span className={s.last_status === "error" ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}>
                  {s.last_status === "error" ? "실패" : s.last_status == null ? "실행 전" : `새 글 ${s.last_count ?? 0}개`} · {when(s.last_run_at)}
                </span>
              </div>
              {s.kind === "youtube" && <p className="text-muted-foreground">채널: {s.resolved_title ?? "아직 못 찾음"}</p>}
              {b && (
                <p className="text-muted-foreground">
                  지난 24시간 글 {b.total24h.toLocaleString("ko-KR")}개{b.complete ? "" : " 이상(끝까지 못 봄)"} 중 {b.saved}개 저장
                </p>
              )}
              {s.last_error && <p className="mt-1 break-all">{s.last_error}</p>}
            </li>
          );
        })}
      </ul>

      <h2 className="mt-10 text-xl font-bold">최근 실행</h2>
      {!runs && <p className="mt-3 text-sm">실행 기록을 불러오지 못했습니다.</p>}
      <ul className="mt-3 divide-y rounded-lg border text-sm">
        {(runs ?? []).map((r) => {
          const notes = Object.entries(r.detail?.notes ?? {}).map(([k, v]) => `${k}: ${v}`);
          return (
            <li key={`${r.job}${r.started_at}`} className="p-3">
              <div className="flex justify-between gap-4">
                <span>
                  {when(r.started_at)} · {JOB[r.job] ?? r.job}
                </span>
                <b className={r.ok ? "" : "text-red-600 dark:text-red-400"}>{r.ok ? "정상" : "문제 있음"}</b>
              </div>
              {r.detail?.fundsSource && (
                <p className="text-muted-foreground">
                  예탁금 출처: {r.detail.fundsSource}
                  {r.detail.freesisFundsError ? ` (FreeSIS 실패: ${r.detail.freesisFundsError})` : ""}
                </p>
              )}
              {[...(r.detail?.errors ?? []), ...notes].map((e, i) => (
                <p key={i} className="mt-1 break-all">
                  {e.slice(0, 400)}
                </p>
              ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
