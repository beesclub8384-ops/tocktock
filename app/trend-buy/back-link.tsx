"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

export const LIST_URL_KEY = "trend-buy:list-url";

/** 보던 검색·정렬 그대로 목록으로 돌아간다 */
export function BackLink() {
  const router = useRouter();
  return (
    <Link
      href="/trend-buy"
      onClick={(e) => {
        let to: string | null = null;
        try {
          to = sessionStorage.getItem(LIST_URL_KEY);
        } catch {
          // 저장소를 못 쓰면 처음 화면으로 간다
        }
        if (!to?.startsWith("/trend-buy?")) return;
        e.preventDefault();
        router.push(to);
      }}
      className="inline-block py-1 text-sm text-muted-foreground underline-offset-2 hover:underline"
    >
      ← 목록으로
    </Link>
  );
}
