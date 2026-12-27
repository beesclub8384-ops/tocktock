/**
 * 네이버 종목토론 글 제목 수집.
 *
 * ⚠ 2026-09-10 네이버가 finance.naver.com 을 stock.naver.com 으로 옮겼다.
 *   옛 item/board.naver 는 새 화면(SPA)으로 302 되어 HTML 표가 없다 → 옛 파서는 "0건".
 *   (2026-11-29 첫 실행에서 5종목 모두 0건으로 확인)
 *   지금은 m.stock.naver.com 의 JSON 창구를 쓴다. 같은 이관을 겪은 공개 저장소
 *   hoonnamkoong/stockbot (src/data/naver_api.py discussion_page)의 실측 형식을 따랐다.
 *
 * 응답: { result: { posts: [{ id, title, recommendCount, writtenAt:'YYYY-MM-DDTHH:MM:SS' }], lastOffset } }
 * - 최신순, 커서(offset) 방식이라 페이지를 차례로 따라간다.
 * - writtenAt 은 한국 시간(시간대 표시 없음)으로 본다.
 * - 응답 모양이 다르면 "0건"이 아니라 에러로 올린다 (조용히 비지 않게).
 */

import { cleanText } from "./text";

const BASE = "https://m.stock.naver.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36";
const PAGE_SIZE = 100;
/**
 * 지난 24시간 글을 끝까지 따라가되 이 쪽수에서 멈춘다(4,000개).
 * 예전에는 3쪽(300개)만 봐서 삼성전자·하이닉스는 저녁 2~4시간치 글만 들어왔다 (2026-12-27 점검).
 */
export const BOARD_MAX_PAGES = 40;
/** 종목 하나에서 저장할 글 수. 24시간 글 전체에서 고르게 뽑으므로 저장량은 예전과 같다. */
export const BOARD_SAMPLE = 300;

export interface BoardPost {
  id: string; // nv:<code>:<nid>
  text: string; // 글 제목
  publishedAt: string; // ISO (+09:00)
  kstDate: string;
  likeCount: number; // 공감 수
}

interface RawPost {
  id?: string | number;
  title?: string;
  recommendCount?: number | string;
  writtenAt?: string;
}

interface Page {
  posts: BoardPost[];
  next: string | null;
  rawCount: number; // 원자료 줄 수 (제목이 비어 버린 글 포함)
  lastAt: number | null; // 그 쪽 마지막 글의 시각
}

async function fetchPage(
  code: string,
  offset: string | null,
): Promise<Page> {
  const qs = new URLSearchParams({
    discussionType: "domesticStock",
    itemCode: code,
    isHolderOnly: "false",
    excludesItemNews: "true",
    isItemNewsOnly: "false",
    isCleanbotPassedOnly: "false",
    pageSize: String(PAGE_SIZE),
  });
  if (offset) qs.set("offset", offset);
  const res = await fetch(`${BASE}/front-api/discussion/list?${qs.toString()}`, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`종토방 HTTP ${res.status} (${code})`);
  const j = (await res.json().catch(() => null)) as {
    result?: { posts?: RawPost[]; lastOffset?: string | number | null };
  } | null;
  const raw = j?.result?.posts;
  if (!Array.isArray(raw)) throw new Error(`종토방 ${code}: 응답 모양이 다름 (posts 없음)`);

  const posts: BoardPost[] = [];
  for (const p of raw) {
    const nid = p.id != null ? String(p.id) : "";
    const at = String(p.writtenAt ?? "");
    const m = at.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2})?/);
    const title = cleanText((p.title ?? "").replace(/\s+/g, " ").trim(), 300);
    if (!nid || !m || !title) continue;
    posts.push({
      id: `nv:${code}:${nid}`,
      text: title,
      publishedAt: `${m[1]}T${m[2]}${m[3] ?? ":00"}+09:00`,
      kstDate: m[1],
      likeCount: Number(p.recommendCount ?? 0) || 0,
    });
  }
  const next = j?.result?.lastOffset != null ? String(j.result.lastOffset) : null;
  const lastRaw = String(raw.at(-1)?.writtenAt ?? "").slice(0, 19);
  const lastAt = Date.parse(`${lastRaw}+09:00`);
  return { posts, next, rawCount: raw.length, lastAt: Number.isFinite(lastAt) ? lastAt : null };
}

/** 글 번호로 만든 고정된 순서값. 같은 글은 언제 다시 돌려도 같은 값이라 표본이 흔들리지 않는다. */
export function sampleRank(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

export function samplePosts(posts: BoardPost[], n: number): BoardPost[] {
  if (posts.length <= n) return posts;
  return [...posts].sort((a, b) => sampleRank(a.id) - sampleRank(b.id)).slice(0, n);
}

export interface BoardResult {
  posts: BoardPost[]; // 저장할 표본
  total: number; // since 이후 실제로 본 글 수
  complete: boolean; // since 까지 다 봤는가 (쪽수 한도에 걸리면 false)
  oldest: string | null; // 본 글 중 가장 오래된 시각
}

/** since(시각) 이후 글을 끝까지 따라가 고르게 뽑은 표본을 돌려준다. */
export async function fetchBoardPosts(code: string, since: Date, deadlineMs: number): Promise<BoardResult> {
  if (!/^\d{6}$/.test(code)) throw new Error(`invalid code: ${code}`);
  const sinceMs = since.getTime();
  const all = new Map<string, BoardPost>();
  let offset: string | null = null;
  let complete = false;
  for (let p = 1; p <= BOARD_MAX_PAGES && Date.now() < deadlineMs; p++) {
    let page: Page;
    try {
      page = await fetchPage(code, offset);
    } catch (e) {
      if (p === 1) throw e;
      break; // 앞쪽에서 받은 글은 살린다. complete=false 로 남는다
    }
    for (const x of page.posts) all.set(x.id, x);
    // 맨 위에 고정된 옛 글이 섞일 수 있어 "그 쪽의 마지막 글"이 24시간을 넘었는지로 끝을 정한다
    if (page.rawCount === 0 || !page.next || (page.lastAt != null && page.lastAt < sinceMs)) {
      complete = true;
      break;
    }
    if (page.next === offset) break; // 같은 쪽이 되풀이되면 멈춘다
    offset = page.next;
    await new Promise((r) => setTimeout(r, 400)); // 서버 부담 줄이기
  }
  if (!complete && all.size === 0) throw new Error(`종토방 ${code}: 시간 부족으로 받지 못함`);
  const inWindow = [...all.values()].filter((x) => Date.parse(x.publishedAt) >= sinceMs);
  const oldest = inWindow.reduce<string | null>((m, x) => (m == null || x.publishedAt < m ? x.publishedAt : m), null);
  return { posts: samplePosts(inWindow, BOARD_SAMPLE), total: inWindow.length, complete, oldest };
}
