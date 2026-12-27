import type { Metadata } from "next";
import { readForeignList } from "@/lib/foreign-ownership";
import { ForeignView } from "./foreign-view";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "외국인 지분율 - TockTock",
  description: "코스피·코스닥 시가총액 상위 종목의 외국인 지분율이 어떻게 바뀌었는지, 실제 순매수와 함께 봅니다.",
};

export default async function ForeignOwnershipPage() {
  const list = await readForeignList().catch((e: unknown) => {
    console.error("외국인 지분율 목록 읽기 실패:", e instanceof Error ? e.message : e);
    return null;
  });
  return (
    // [contain:inline-size]: 넓은 표가 휴대폰에서 본문 폭을 밀어내지 않게 한다
    <div className="mx-auto max-w-[1100px] px-4 pb-40 pt-8 [contain:inline-size] sm:px-8 sm:pt-12">
      <ForeignView initial={list} />
    </div>
  );
}
