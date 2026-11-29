/**
 * 네이버 종목토론방 글 제목 수집 (크롤링).
 *
 * 페이지: https://finance.naver.com/item/board.naver?code={code}&page={page}
 * - 글 제목만 모은다 (본문은 글마다 따로 열어야 해서 서버 부담이 커진다).
 * - EUC-KR 인코딩 (TockTock 의 naver-investor-scraper 와 같은 방식으로 읽는다).
 * - 하루 한 번, 종목당 몇 페이지만 읽는다.
 *
 * ⚠ 무음 실패 주의: 화면 구조가 바뀌면 에러 없이 0개가 나온다.
 *   글이 하나도 안 읽히면 에러로 올려 ant_sources.last_status 에 남긴다.
 */
import * as cheerio from "cheerio";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36";

export const BOARD_PAGES = 3;

export interface BoardPost {
  id: string; // nv:<code>:<nid>
  text: string; // 글 제목
  publishedAt: string; // ISO (KST 시각을 +09:00 으로 표기)
  kstDate: string;
  likeCount: number; // 공감 수
}

function parseKst(raw: string): { iso: string; date: string } | null {
  const m = raw.trim().match(/^(\d{4})\.(\d{2})\.(\d{2})\s+(\d{2}):(\d{2})$/);
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  return { iso: `${date}T${m[4]}:${m[5]}:00+09:00`, date };
}

async function fetchPage(code: string, page: number): Promise<BoardPost[]> {
  const url = `https://finance.naver.com/item/board.naver?code=${code}&page=${page}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "ko-KR,ko;q=0.9",
      Referer: `https://finance.naver.com/item/main.naver?code=${code}`,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`종토방 HTTP ${res.status} (${code} p${page})`);
  const html = new TextDecoder("euc-kr").decode(Buffer.from(await res.arrayBuffer()));
  const $ = cheerio.load(html);

  const posts: BoardPost[] = [];
  // 견고하게: 모든 행에서 board_read 링크와 "YYYY.MM.DD HH:MM" 칸이 함께 있는 행만 쓴다.
  $("tr").each((_i, tr) => {
    const a = $(tr).find('a[href*="board_read"]').first();
    if (!a.length) return;
    const href = a.attr("href") ?? "";
    const nid = href.match(/nid=(\d+)/)?.[1];
    if (!nid) return;
    const title = (a.attr("title") ?? a.text()).replace(/\s+/g, " ").trim();
    if (!title) return;
    let when: { iso: string; date: string } | null = null;
    const tds = $(tr).find("td");
    tds.each((_j, td) => {
      if (!when) when = parseKst($(td).text());
    });
    if (!when) return;
    const w = when as { iso: string; date: string };
    // 공감 수: 숫자만 있는 칸 중 끝에서 두 번째(조회, 공감, 비공감 순)
    const nums = tds
      .toArray()
      .map((td) => $(td).text().trim())
      .filter((t) => /^\d[\d,]*$/.test(t))
      .map((t) => Number(t.replace(/,/g, "")));
    const like = nums.length >= 2 ? nums[nums.length - 2] : 0;
    posts.push({
      id: `nv:${code}:${nid}`,
      text: title.slice(0, 300),
      publishedAt: w.iso,
      kstDate: w.date,
      likeCount: like,
    });
  });
  return posts;
}

/** 최근 이틀(한국 날짜 기준) 글 제목만 돌려준다. */
export async function fetchBoardPosts(code: string, sinceKstDate: string): Promise<BoardPost[]> {
  if (!/^\d{6}$/.test(code)) throw new Error(`invalid code: ${code}`);
  const all: BoardPost[] = [];
  for (let p = 1; p <= BOARD_PAGES; p++) {
    const posts = await fetchPage(code, p);
    if (p === 1 && posts.length === 0) {
      throw new Error(`종토방 ${code}: 글을 하나도 읽지 못함 (화면 구조 변경 의심)`);
    }
    all.push(...posts);
    if (posts.length && posts.every((x) => x.kstDate < sinceKstDate)) break;
    await new Promise((r) => setTimeout(r, 800)); // 서버 부담 줄이기
  }
  const seen = new Set<string>();
  return all.filter((x) => {
    if (x.kstDate < sinceKstDate || seen.has(x.id)) return false;
    seen.add(x.id);
    return true;
  });
}
