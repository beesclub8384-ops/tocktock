"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { InvestmentQuoteBanner } from "@/components/investment-quote-banner";
import {
  OBSERVATORY_SECTIONS,
  sectionHref,
  sectionTitle,
} from "@/lib/observatory-catalog";

const navLinks = [
  // 관측소는 관측소도 지표도 계속 늘어난다. 모바일은 평면 세로 목록이라 다
  // 나열하면 목록이 무너지므로, 목록 페이지 한 줄로 보내고 거기서 관측소를
  // 고르게 한다 (3층 구조: 목록 → 관측소 → 지표).
  { href: "/observatory", label: "관측소" },
  { href: "/sectors", label: "섹터별 현황" },
  { href: "/sector-flow", label: "업종별 주가 흐름" },
  { href: "/trend-buy", label: "추세선 매수가" },
  { href: "/market/tradevalue", label: "거래대금" },
  { href: "/daytrading", label: "실전 단타 기록" },
  { href: "/news", label: "뉴스" },
  { href: "/calendar", label: "주요 일정" },
  { href: "/credit", label: "빚투" },
  { href: "/economics", label: "경제공부" },
  { href: "/reports", label: "보고서 자동 수집" },
  { href: "/foreign-ownership", label: "외국인 지분율" },
  { href: "/investor-flow", label: "투자자 동향 추적" },
  { href: "/joint-buying", label: "외국인·투신·사모 동시 매수" },
  { href: "/ant-trend", label: "개미 동향" },
  { href: "/global-indicators", label: "글로벌 지표" },
  { href: "/liquidity/us", label: "미국 유동성" },
  { href: "/liquidity/global", label: "글로벌 유동성" },
  { href: "/inflation", label: "미국 인플레이션" },
  { href: "/superinvestor", label: "슈퍼투자자" },
  { href: "/ken-fisher", label: "켄 피셔 · S&P × Nasdaq" },
  { href: "/ken-fisher/earnings-yield-vs-bond", label: "켄 피셔 · 이익수익률 vs 금리" },
  { href: "/ken-fisher/korea-market", label: "켄 피셔 · 한국 시장 매력도" },
  { href: "/ken-fisher/dcf-calculator", label: "켄 피셔 · DCF 계산기" },
  { href: "/virtual-trading", label: "자동매매" },
  { href: "/ai-trading", label: "AI 자동매매" },
  { href: "/futures-trading", label: "선물매매 검증" },
];

// PC 가로 메뉴 순서 (드롭다운 그룹 포함)
type DropdownItem = {
  href: string;
  label: string;
  /** 1이면 한 단계 들여쓴다 (관측소 아래 지표들) */
  depth?: number;
};

type NavItem =
  | { type: "link"; href: string; label: string }
  | { type: "dropdown"; label: string; id: string; items: DropdownItem[] };

/**
 * 관측소 드롭다운 항목을 카탈로그에서 만든다.
 *
 * 관측소가 늘어도 여기를 고칠 일이 없다 — 카탈로그에 섹션을 추가하면
 * 드롭다운도 같이 늘어난다.
 *
 * ⚠ 관측소가 세 곳 이상이 되면 지표를 접고 섹션 링크만 남긴다.
 *   관측소 6곳 × 지표 5개면 30줄이 넘어 드롭다운이 화면 밖으로 나간다.
 *   접힌 뒤에도 지표는 각 섹션 페이지에서 고르면 된다.
 *   "전체 보기"는 접히든 말든 **항상 첫 줄**에 남는다 — 목록으로 돌아가는
 *   길이 사라지면 안 된다.
 */
const OBSERVATORY_COLLAPSE_AT = 3;

function buildObservatoryItems(): DropdownItem[] {
  const items: DropdownItem[] = [{ href: "/observatory", label: "전체 보기" }];
  const collapsed = OBSERVATORY_SECTIONS.length >= OBSERVATORY_COLLAPSE_AT;

  for (const section of OBSERVATORY_SECTIONS) {
    items.push({ href: sectionHref(section), label: sectionTitle(section) });
    if (collapsed) continue;
    // 경보 사슬 순서대로 (섹션 페이지 카드 배열과 같은 순서)
    for (const ind of section.indicators) {
      items.push({ href: ind.href, label: ind.name, depth: 1 });
    }
  }
  return items;
}

const pcNavItems: NavItem[] = [
  {
    type: "dropdown",
    label: "관측소",
    id: "observatory",
    items: buildObservatoryItems(),
  },
  { type: "link", href: "/sectors", label: "섹터별 현황" },
  { type: "link", href: "/sector-flow", label: "업종별 주가 흐름" },
  // 비밀번호로 잠긴 페이지 (proxy.ts)
  { type: "link", href: "/trend-buy", label: "추세선 매수가" },
  { type: "link", href: "/market/tradevalue", label: "거래대금" },
  { type: "link", href: "/daytrading", label: "실전 단타 기록" },
  { type: "link", href: "/news", label: "뉴스" },
  { type: "link", href: "/calendar", label: "주요 일정" },
  { type: "link", href: "/credit", label: "빚투" },
  { type: "link", href: "/economics", label: "경제공부" },
  // 비밀번호로 잠긴 개인용 페이지 — 메뉴는 보이고, 들어가면 /reports/login 으로 간다
  { type: "link", href: "/reports", label: "보고서 자동 수집" },
  { type: "link", href: "/foreign-ownership", label: "외국인 지분율" },
  { type: "link", href: "/investor-flow", label: "투자자 동향 추적" },
  { type: "link", href: "/joint-buying", label: "외국인·투신·사모 동시 매수" },
  { type: "link", href: "/ant-trend", label: "개미 동향" },
  { type: "link", href: "/global-indicators", label: "글로벌 지표" },
  {
    type: "dropdown",
    label: "유동성",
    id: "liquidity",
    items: [
      { href: "/liquidity/us", label: "미국 유동성" },
      { href: "/liquidity/global", label: "글로벌 유동성" },
    ],
  },
  {
    type: "dropdown",
    label: "인플레이션",
    id: "inflation",
    items: [
      { href: "/inflation", label: "미국 인플레이션" },
    ],
  },
  { type: "link", href: "/superinvestor", label: "슈퍼투자자" },
  {
    type: "dropdown",
    label: "켄 피셔",
    id: "ken-fisher",
    items: [
      { href: "/ken-fisher", label: "S&P × Nasdaq · 가격 vs PER" },
      { href: "/ken-fisher/earnings-yield-vs-bond", label: "이익수익률 vs 10년물" },
      { href: "/ken-fisher/korea-market", label: "한국 시장 매력도" },
      { href: "/ken-fisher/dcf-calculator", label: "DCF 가치 계산기 (참고용)" },
    ],
  },
  {
    type: "dropdown",
    label: "자동매매",
    id: "trading",
    items: [
      { href: "/virtual-trading", label: "자동매매" },
      { href: "/ai-trading", label: "AI 자동매매" },
      { href: "/futures-trading", label: "선물매매 검증" },
    ],
  },
];

// 현재 경로가 메뉴 항목과 일치하는지 (섹터별 현황은 한국/미국 탭 둘 다 활성)
function isActivePath(pathname: string, href: string): boolean {
  if (href === "/sectors") return pathname === "/sectors" || pathname === "/sectors-us";
  return pathname === href;
}

/**
 * 모바일 목록처럼 그룹을 링크 하나로 접어둔 항목의 활성 판정.
 *
 * 하위 경로에 있어도 부모가 활성으로 보여야 한다 (/observatory/rrp → "관측소").
 * 데스크탑 드롭다운은 이걸 쓰지 않는다 — 거기서는 "전체 보기" 항목이
 * 하위 페이지에 있을 때까지 활성으로 보이면 어느 지표를 보고 있는지 흐려진다.
 */
function isActiveSection(pathname: string, href: string): boolean {
  return isActivePath(pathname, href) || pathname.startsWith(`${href}/`);
}

// 활성/비활성 알약 스타일 (데스크탑 가로 메뉴·드롭다운 버튼 공용)
const ACTIVE_PILL =
  "rounded-full bg-primary/10 font-semibold text-primary hover:bg-primary/15 hover:text-primary";
const INACTIVE_PILL = "text-muted-foreground";

function NavDropdown({
  label,
  items,
  openId,
  id,
  onToggle,
  pathname,
}: {
  label: string;
  items: DropdownItem[];
  openId: string | null;
  id: string;
  onToggle: (id: string) => void;
  pathname: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const isOpen = openId === id;
  const groupActive = items.some((it) => isActivePath(pathname, it.href));

  return (
    <div ref={ref} className="relative">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onToggle(id)}
        className={`whitespace-nowrap ${groupActive ? ACTIVE_PILL : ""}`}
      >
        {label} ▾
      </Button>
      {isOpen && (
        <div className="absolute left-0 top-full mt-1 min-w-max rounded-md border border-border bg-background shadow-lg z-50">
          {items.map(({ href, label: itemLabel, depth }) => (
            <Link
              key={href}
              href={href}
              // 들여쓴 항목은 상위 항목보다 한 단계 약하게 보이게 한다
              className={`block py-2 pr-4 text-sm transition-colors hover:bg-accent whitespace-nowrap ${
                depth ? "pl-8 text-muted-foreground" : "pl-4"
              } ${
                isActivePath(pathname, href) ? "bg-primary/10 font-semibold text-primary" : ""
              }`}
              onClick={() => onToggle("")}
            >
              {itemLabel}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function Navbar() {
  const [isOpen, setIsOpen] = useState(false);
  const [visible, setVisible] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const pcNavRef = useRef<HTMLElement>(null);
  const pathname = usePathname() ?? "";

  const toggleDropdown = useCallback((id: string) => {
    setOpenDropdown((prev) => (prev === id ? null : id));
  }, []);

  // 드롭다운 바깥 클릭 시 닫기
  useEffect(() => {
    if (!openDropdown) return;
    const handler = (e: MouseEvent) => {
      if (pcNavRef.current && !pcNavRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [openDropdown]);

  // data-menu-open 속성 + body 스크롤 잠금
  useEffect(() => {
    if (isOpen) {
      document.documentElement.setAttribute("data-menu-open", "");
      document.body.style.overflow = "hidden";
      requestAnimationFrame(() => setVisible(true));
    } else {
      document.documentElement.removeAttribute("data-menu-open");
      document.body.style.overflow = "";
      requestAnimationFrame(() => setVisible(false));
    }
    return () => {
      document.documentElement.removeAttribute("data-menu-open");
      document.body.style.overflow = "";
    };
  }, [isOpen]);

  return (
    <>
      <header className="fixed top-0 left-0 right-0 z-50 border-b border-border/40 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <InvestmentQuoteBanner />
        <div className="flex items-center px-6 gap-4" style={{ height: 56 }}>
          <Link href="/" className="shrink-0">
            <img src="/logo.png" alt="TockTock" style={{ height: 40 }} />
          </Link>

          {/* PC: 가로 메뉴 */}
          <nav ref={pcNavRef} className="hidden md:flex items-center gap-1 flex-1 min-w-0">
            {pcNavItems.map((item) =>
              item.type === "link" ? (
                <Button
                  key={item.href}
                  variant="ghost"
                  size="sm"
                  asChild
                  className={isActivePath(pathname, item.href) ? ACTIVE_PILL : INACTIVE_PILL}
                >
                  <Link href={item.href}>{item.label}</Link>
                </Button>
              ) : (
                <NavDropdown
                  key={item.id}
                  id={item.id}
                  label={item.label}
                  items={item.items}
                  openId={openDropdown}
                  onToggle={toggleDropdown}
                  pathname={pathname}
                />
              )
            )}
          </nav>

          {/* 모바일: 햄버거 버튼 */}
          <button
            className="md:hidden ml-auto flex-shrink-0 flex items-center justify-center"
            style={{ width: 44, height: 44 }}
            onClick={() => setIsOpen(!isOpen)}
            aria-label={isOpen ? "메뉴 닫기" : "메뉴 열기"}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="4" y1="6" x2="20" y2="6" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="18" x2="20" y2="18" />
            </svg>
          </button>
        </div>
      </header>

      {/* 모바일: 풀스크린 메뉴 */}
      {isOpen && (
        <div
          className={`md:hidden fixed inset-0 z-[100] bg-white dark:bg-zinc-950 flex flex-col transition-opacity duration-200 ${
            visible ? "opacity-100" : "opacity-0"
          }`}
        >
          {/* 상단: 로고 + X 버튼 */}
          <div className="flex items-center justify-between px-6 shrink-0" style={{ height: 88 }}>
            <Link href="/" className="shrink-0" onClick={() => setIsOpen(false)}>
              <img src="/logo.png" alt="TockTock" style={{ height: 40 }} />
            </Link>
            <button
              className="flex items-center justify-center"
              style={{ width: 44, height: 44 }}
              onClick={() => setIsOpen(false)}
              aria-label="메뉴 닫기"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="6" y1="6" x2="18" y2="18" />
                <line x1="18" y1="6" x2="6" y2="18" />
              </svg>
            </button>
          </div>

          {/* 링크 목록 */}
          <nav className="flex-1 overflow-y-auto">
            {navLinks.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                className={`block border-b border-zinc-100 px-6 py-4 text-base transition-colors dark:border-zinc-800 ${
                  isActiveSection(pathname, href)
                    ? "bg-primary/10 font-semibold text-primary"
                    : "font-medium hover:bg-zinc-50 active:text-blue-600 dark:hover:bg-zinc-900 dark:active:text-blue-400"
                }`}
                onClick={() => setIsOpen(false)}
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>
      )}
    </>
  );
}
