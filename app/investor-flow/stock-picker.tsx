"use client";

import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { StockHit } from "@/lib/investor-flow-names";

/** 이름이나 코드로 종목을 고른다 */
export function StockPicker({ onPick }: { onPick: (code: string) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<{ q: string; hits: StockHit[] | null }>({ q: "", hits: [] });
  const [active, setActive] = useState(0);
  /** 결과가 오기 전에 Enter를 눌렀으면, 오는 대로 첫 종목을 고른다 */
  const waiting = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const text = q.trim();
  const ready = found.q === text;
  const hits = ready ? (found.hits ?? []) : [];

  const pick = (code: string, byKey = false) => {
    waiting.current = false;
    setQ("");
    setOpen(false);
    if (!byKey) input.current?.blur(); // 누른 경우에만 휴대폰 자판을 내린다. 키보드로 고르면 자리를 지킨다
    onPick(code);
  };
  const pickRef = useRef(pick);
  useEffect(() => {
    pickRef.current = pick;
  });

  useEffect(() => {
    if (!text) return;
    const ac = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/investor-flow/stocks?q=${encodeURIComponent(text)}`, { signal: ac.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((j: { stocks: StockHit[] }) => {
          setFound({ q: text, hits: j.stocks });
          setActive(0);
          if (waiting.current && j.stocks[0]) pickRef.current(j.stocks[0].code, true);
          waiting.current = false;
        })
        .catch((e: Error) => {
          if (e.name !== "AbortError") setFound({ q: text, hits: null });
        });
    }, 180);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [text]);

  const show = open && text !== "";
  return (
    <div className="relative w-full sm:max-w-md">
      <Search size={18} aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label="종목 찾기"
        aria-expanded={show}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={show && hits[active] ? `${id}-${active}` : undefined}
        autoComplete="off"
        placeholder="종목 이름이나 코드 (예: 삼성전자)"
        value={q}
        onChange={(e) => {
          waiting.current = false;
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) return setOpen(true);
            if (hits.length) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (hits[active]) pick(hits[active].code, true);
            else if (text && !ready) waiting.current = true;
          } else if (e.key === "Escape") setOpen(false);
        }}
        className="h-12 w-full rounded-xl border border-border bg-card pl-11 pr-4 text-base outline-none placeholder:text-muted-foreground focus:border-foreground"
      />
      {show && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="찾은 종목"
          className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-border bg-popover py-1 shadow-lg"
        >
          {hits.map((h, i) => (
            <li
              key={h.code}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown 에서 막아야 입력칸이 먼저 닫히지 않는다
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(h.code)}
              onMouseEnter={() => setActive(i)}
              className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 ${i === active ? "bg-muted" : ""}`}
            >
              <span className="truncate">{h.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-foreground/70">
                {h.code} · {h.market === "KOSPI" ? "코스피" : "코스닥"}
              </span>
            </li>
          ))}
          {hits.length === 0 && (
            <li className="px-4 py-3 text-sm text-muted-foreground" role="option" aria-selected={false} aria-disabled>
              {!ready ? "찾고 있습니다." : found.hits === null ? "검색이 되지 않습니다. 잠시 후 다시 시도해 주세요." : "찾는 종목이 없습니다. 이름이나 코드를 확인해 주세요."}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
