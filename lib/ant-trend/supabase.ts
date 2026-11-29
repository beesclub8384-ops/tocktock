import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * 개미 동향 전용 Supabase 클라이언트 (서버 전용).
 *
 * - 서버 키(SUPABASE_SERVICE_ROLE_KEY)로만 접속한다. 테이블에는 RLS 만 켜고
 *   정책을 두지 않았으므로, 브라우저 키로는 아무것도 읽을 수 없다.
 * - ⚠ NEXT_PUBLIC_ 접두사를 붙이지 말 것 (브라우저 번들에 키가 박힌다).
 * - 설정이 없으면 null 을 돌려준다. 호출하는 쪽이 "설정 필요"를 화면/로그에 드러낸다
 *   (조용히 빈 화면이 되지 않게).
 */
let cached: SupabaseClient | null = null;

export function antTrendDb(): SupabaseClient | null {
  if (cached) return cached;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}

export function requireDb(): SupabaseClient {
  const db = antTrendDb();
  if (!db) {
    throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 환경변수가 없습니다");
  }
  return db;
}

/** 실행 기록을 남긴다. 실패해도 본 작업은 막지 않는다. */
export async function logRun(
  job: string,
  startedAt: Date,
  ok: boolean,
  detail: unknown,
): Promise<void> {
  const db = antTrendDb();
  if (!db) return;
  const { error } = await db.from("ant_runs").insert({
    job,
    started_at: startedAt.toISOString(),
    finished_at: new Date().toISOString(),
    ok,
    detail,
  });
  if (error) console.warn("[ant-trend] run log 실패:", error.message);
}
