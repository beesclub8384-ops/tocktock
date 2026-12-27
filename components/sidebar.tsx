"use client";

import { usePathname } from "next/navigation";
import { useState, useEffect } from "react";
import { BarChart3, X } from "lucide-react";
import { GrowthScorePanel } from "@/components/growth-score-panel";
import { DollarIndexWidget } from "@/components/dollar-index-widget";
import { UsTreasury10yWidget } from "@/components/us-treasury-10y-widget";
import { OilPriceWidget } from "@/components/oil-price-widget";
import { UsdKrwWidget } from "@/components/usd-krw";

export function Sidebar() {
  const [open, setOpen] = useState(false);
  // 추세선 매수가·업종별 주가 흐름·빚투·글로벌 지표 화면에서는 휴대폰의 여는 버튼이 차트와 숫자를 가려서 띄우지 않는다
  const pathname = usePathname() ?? "";
  const hideToggle = pathname === "/credit" || pathname === "/global-indicators" || pathname.startsWith("/trend-buy") || pathname.startsWith("/sector-flow");

  // 사이드바 내부 링크 클릭 시 모바일 사이드바 닫기
  const handleAsideClick = (e: React.MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("a")) setOpen(false);
  };

  // 모바일 사이드바 열릴 때 배경 스크롤 방지 + data attribute 설정
  useEffect(() => {
    if (open) {
      document.body.style.overflow = "hidden";
      document.documentElement.setAttribute("data-sidebar-open", "");
    } else {
      document.body.style.overflow = "";
      document.documentElement.removeAttribute("data-sidebar-open");
    }
    return () => {
      document.body.style.overflow = "";
      document.documentElement.removeAttribute("data-sidebar-open");
    };
  }, [open]);

  return (
    <>
      {/* 모바일 토글 버튼 */}
      {!hideToggle && <button
        onClick={() => setOpen(true)}
        className="fixed bottom-5 left-5 z-40 flex h-12 w-12 items-center justify-center rounded-full border-2 border-blue-500 bg-white text-blue-600 shadow-lg transition-colors hover:bg-blue-50 lg:hidden"
        aria-label="성장 점수 패널 열기"
      >
        <BarChart3 size={20} />
      </button>}

      {/* 모바일 오버레이 */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      {/* 사이드바 */}
      <aside
        onClick={handleAsideClick}
        className={`
          fixed top-[88px] left-0 z-40 h-[calc(100vh-88px)] max-h-[calc(100vh-88px)] w-[13rem] shrink-0 overflow-y-auto border-r border-border/40 bg-background p-1.5 transition-transform duration-200
          ${open ? "translate-x-0" : "-translate-x-full"}
          lg:sticky lg:translate-x-0 lg:transition-none
        `}
      >
        {/* 모바일 닫기 버튼 */}
        <button
          onClick={() => setOpen(false)}
          className="mb-2 ml-auto flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground lg:hidden"
          aria-label="닫기"
        >
          <X size={18} />
        </button>

        <GrowthScorePanel />
        <div className="mt-3">
          <UsdKrwWidget />
          <div className="mt-1.5">
            <DollarIndexWidget />
          </div>
          <div className="mt-1.5">
            <UsTreasury10yWidget />
          </div>
          <div className="mt-1.5">
            <OilPriceWidget />
          </div>
        </div>
      </aside>
    </>
  );
}
