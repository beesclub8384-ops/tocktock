import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "비밀번호 확인 | TockTock",
  robots: { index: false, follow: false },
};

/** /reports 비밀번호 입력 화면 — 이미 로그인했으면 proxy.ts 가 /reports 로 돌려보낸다 */
export default async function ReportsLoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return <LoginForm next={typeof next === "string" ? next : undefined} />;
}
