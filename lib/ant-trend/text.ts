/**
 * 댓글·제목 글자 다듬기 (순수 함수).
 *
 * 이모지 하나는 자바스크립트에서 두 칸을 차지한다. slice(0, n) 으로 자르면 이모지가 반으로
 * 갈라질 수 있고, 그런 글이 한 개라도 섞이면 Supabase 가 묶음 전체를 거절한다
 * ("invalid input syntax for type json", 2026-12-24·25 삼프로TV 수집 실패).
 * → 글자(코드포인트) 단위로 자르고, 짝 잃은 반쪽과 NUL 문자는 지운다.
 */
export function cleanText(s: string | null | undefined, max: number): string {
  const safe = (s ?? "").replace(/\u0000/g, "").replace(/\p{Surrogate}/gu, "");
  return Array.from(safe).slice(0, max).join("");
}
