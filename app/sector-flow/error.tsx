"use client";

/** 이 화면에서 예상 못 한 오류가 나도 사이트 전체가 멈추지 않게 받아 준다 */
export default function SectorFlowError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-[1100px] px-4 py-10 sm:px-8 sm:py-20">
      <h1 className="text-3xl font-bold tracking-tight">업종별 주가 흐름</h1>
      <p className="mt-4 text-sm text-muted-foreground">화면을 그리는 중에 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.</p>
      <button type="button" onClick={reset} className="mt-4 min-h-11 rounded-lg border border-border px-4 text-sm font-bold">
        다시 시도
      </button>
    </div>
  );
}
