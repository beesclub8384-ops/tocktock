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

const BASE = "https://m.stock.naver.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36";
const PAGE_SIZE = 100;
export const BOARD_PAGES = 3;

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

async function fetchPage(
  code: string,
  offset: string | null,
): Promise<{ posts: BoardPost[]; next: string | null }> {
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
    const title = (p.title ?? "").replace(/\s+/g, " ").trim();
    if (!nid || !m || !title) continue;
    posts.push({
      id: `nv:${code}:${nid}`,
      text: title.slice(0, 300),
      publishedAt: `${m[1]}T${m[2]}${m[3] ?? ":00"}+09:00`,
      kstDate: m[1],
      likeCount: Number(p.recommendCount ?? 0) || 0,
    });
  }
  const next = j?.result?.lastOffset != null ? String(j.result.lastOffset) : null;
  return { posts, next };
}

/** sinceKstDate(YYYY-MM-DD) 이후 글 제목만 돌려준다. */
export async function fetchBoardPosts(code: string, sinceKstDate: string): Promise<BoardPost[]> {
  if (!/^\d{6}$/.test(code)) throw new Error(`invalid code: ${code}`);
  const all: BoardPost[] = [];
  let offset: string | null = null;
  for (let p = 1; p <= BOARD_PAGES; p++) {
    const { posts, next } = await fetchPage(code, offset);
    all.push(...posts);
    const reachedOld = posts.some((x) => x.kstDate < sinceKstDate);
    if (reachedOld || posts.length === 0 || !next) break;
    offset = next;
    await new Promise((r) => setTimeout(r, 600)); // 서버 부담 줄이기
  }
  const seen = new Set<string>();
  return all.filter((x) => {
    if (x.kstDate < sinceKstDate || seen.has(x.id)) return false;
    seen.add(x.id);
    return true;
  });
}
