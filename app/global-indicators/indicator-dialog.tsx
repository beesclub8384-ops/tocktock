"use client";

import { useEffect, useRef } from "react";
import { useDraggable } from "@/hooks/useDraggable";
import { useResizable } from "@/hooks/useResizable";
import type { IndicatorDef } from "@/lib/global-indicators-catalog";
import type { LiveIndicatorData } from "@/lib/types/global-indicators";
import { dirColor, formatKst, resolve } from "./format";

const SUB = "text-zinc-600 dark:text-zinc-400";

/**
 * 지표 설명 창. 브라우저 기본 <dialog> 를 쓴다 — 떠 있는 버튼보다 항상 위에 오고, Esc 닫기·초점 가두기·
 * 닫은 뒤 원래 카드로 초점 되돌리기가 기본으로 된다. 머리글을 잡아 옮길 수 있고(휴대폰 포함), PC 는 크기도 바꿀 수 있다.
 */
export function IndicatorDialog({ def, d, onClose }: { def: IndicatorDef; d: LiveIndicatorData | undefined; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  const { position, handleMouseDown, handleTouchStart } = useDraggable();
  const { size, handleResizeMouseDown } = useResizable();
  const v = resolve(def, d);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!el.open) el.showModal();
    // <html> 에 overflow-x 가 걸려 있어 body 만 막으면 뒤 화면이 계속 움직인다 → html 을 막고, 사라진 스크롤바 폭만큼 채운다
    const root = document.documentElement;
    const before = { overflow: root.style.overflow, pad: document.body.style.paddingRight };
    const bar = window.innerWidth - root.clientWidth;
    root.style.overflow = "hidden";
    if (bar > 0) document.body.style.paddingRight = `${bar}px`;
    return () => {
      root.style.overflow = before.overflow;
      document.body.style.paddingRight = before.pad;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      data-draggable-modal
      aria-labelledby="gi-dialog-title"
      onClose={onClose}
      // 창 바깥에서 누르고 바깥에서 뗐을 때만 닫는다 (크기를 바꾸다 손을 떼면 닫히던 문제)
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === ref.current;
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === ref.current) ref.current.close();
      }}
      style={{
        transform: `translate(${position.x}px, ${position.y}px)`,
        ...(size.width ? { width: size.width, height: size.height, maxWidth: "calc(100vw - 2rem)" } : {}),
      }}
      className="m-auto break-keep max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg overflow-hidden rounded-2xl border border-zinc-200 bg-white p-0 text-foreground shadow-2xl backdrop:bg-black/60 dark:border-zinc-700 dark:bg-zinc-900"
    >
      <div className="flex h-full max-h-[85dvh] flex-col">
        <div
          onMouseDown={handleMouseDown}
          onTouchStart={handleTouchStart}
          className="flex shrink-0 cursor-move touch-none select-none items-start justify-between gap-3 border-b border-zinc-200 py-2 pl-5 pr-2 dark:border-zinc-800"
        >
          <div className="py-2">
            <h2 id="gi-dialog-title" className="text-lg font-bold leading-snug">
              {def.name}
            </h2>
            <p className={`text-xs ${SUB}`}>{def.ticker}</p>
          </div>
          <button
            type="button"
            autoFocus
            onClick={() => ref.current?.close()}
            aria-label="닫기"
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-lg text-zinc-600 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-blue-600 dark:text-zinc-400"
          >
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8 pt-4 text-sm leading-relaxed">
          <p className="flex flex-wrap items-baseline gap-x-1.5">
            <span className={`text-3xl font-bold leading-none tabular-nums ${v.old ? SUB : ""}`}>{v.shown}</span>
            {def.unit && v.shown !== "—" && <span className={SUB}>{def.unit}</span>}
          </p>
          {v.change && (
            <p className="mt-2 tabular-nums">
              {def.compare} <span className={`font-semibold ${dirColor(v.change.dir)}`}>{v.change.text}</span>
            </p>
          )}
          {v.date && (
            <p className={`mt-1 text-xs ${SUB}`}>
              {v.date}
              {d?.time && d.value !== null ? ` (현지 날짜, 한국 시간으로 ${formatKst(d.time)})` : ""}
              {d?.manual ? " · 발표 자료를 보고 직접 넣은 값입니다" : ""}
            </p>
          )}
          {v.notice && <p className="mt-1 text-xs font-medium text-amber-800 dark:text-amber-300">{v.notice}</p>}

          <h3 className="mt-5 font-bold">무엇인가요</h3>
          <p className="mt-1">{def.what}</p>
          <h3 className="mt-4 font-bold">왜 보나요</h3>
          <p className="mt-1">{def.why}</p>
          <h3 className="mt-4 font-bold">알아 두면 좋은 점</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {def.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <h3 className="mt-4 font-bold">원래 자료 보기</h3>
          <ul className="mt-1 flex flex-wrap gap-2">
            {def.sources.map((s) => (
              <li key={s.url}>
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center rounded-lg border border-zinc-300 px-3 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-zinc-700"
                >
                  {s.name} ↗
                </a>
              </li>
            ))}
          </ul>
        </div>
        <div
          aria-hidden
          onMouseDown={handleResizeMouseDown}
          className={`absolute bottom-0 right-0 hidden cursor-se-resize select-none px-2 py-1 text-xs lg:block ${SUB}`}
        >
          ↔ 크기조절
        </div>
      </div>
    </dialog>
  );
}
