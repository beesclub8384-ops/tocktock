/**
 * Claude 로 댓글 유형을 나눈다.
 *
 * - 긍정/부정 점수가 아니라 "상태 유형" 9가지 + 상승·하락 전망 2가지 + 주식과 무관(unrelated).
 * - 욕설 여부는 유형과 따로 표시한다 (욕은 어느 유형에나 섞일 수 있어서).
 * - 답이 형식에 안 맞는 댓글은 분류하지 않고 남겨 둔다 → 다음 실행 때 다시 시도.
 *   (틀린 값을 억지로 채우는 것보다 비워 두는 게 낫다)
 */
import Anthropic from "@anthropic-ai/sdk";
import { CATEGORIES, CATEGORY_GUIDE, CATEGORY_LABEL, type Category } from "./types";

/** TockTock 의 다른 기능(futures-claude-analyzer)에서 이미 쓰는 모델. 바꾸려면 ANT_TREND_MODEL. */
export const MODEL = process.env.ANT_TREND_MODEL || "claude-sonnet-4-5-20250929";

function client(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY 환경변수가 없습니다");
  return new Anthropic({ apiKey });
}

function extractJson(text: string): unknown {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) throw new Error("JSON 배열을 찾지 못함");
  return JSON.parse(text.slice(start, end + 1));
}

const GUIDE_LINES = CATEGORIES.map(
  (c) => `- ${c} (${CATEGORY_LABEL[c]}): ${CATEGORY_GUIDE[c]}`,
).join("\n");

export interface ClassifyInput {
  id: string;
  text: string;
  context?: string; // 예: "종토방 삼성전자", "유튜브 삼프로TV: 영상 제목"
}

export interface ClassifyOutput {
  id: string;
  category: Category;
  profanity: boolean;
}

export async function classifyComments(items: ClassifyInput[]): Promise<ClassifyOutput[]> {
  if (items.length === 0) return [];
  const list = items
    .map((it, i) => `${i}\t[${it.context ?? ""}]\t${it.text.replace(/\s+/g, " ").slice(0, 400)}`)
    .join("\n");

  const prompt = `한국 주식 개인투자자의 댓글을 "지금 어떤 상태인가" 기준으로 나눕니다.
긍정/부정 점수가 아니라, 아래 유형 중 정확히 하나를 고릅니다.

${GUIDE_LINES}

규칙:
- 댓글을 쓴 사람 본인의 상태를 고릅니다. 남의 말을 옮긴 것이면 그 말투가 아니라 쓴 사람의 태도를 봅니다.
- 반어·비꼼은 실제 뜻으로 판단합니다. ("이제 바닥이다 ㅋㅋ" 가 비꼬는 말이면 냉소)
- 시장이나 종목이 어디로 갈지에 대한 판단·예상은 bull_view(오른다) / bear_view(내린다)로 고릅니다.
  감정만 있고 판단이 없으면(끝났다, 다 틀렸다) despair 입니다.
- "폭등이냐 폭락이냐"처럼 방향 없이 묻는 글은 wait 입니다.
- 광고, 정치·사회 잡담, 출연자 칭찬, 뜻을 알 수 없는 짧은 글만 unrelated 입니다.
- profanity: 욕설·비속어(초성 욕 포함)가 있으면 true.

각 줄은 "번호<TAB>[출처]<TAB>댓글" 입니다.
${list}

JSON 배열만 답하세요. 형식: [{"i":0,"c":"hold","p":false}, ...] — 모든 번호를 한 번씩.`;

  const res = await client().messages.create({
    model: MODEL,
    max_tokens: 4096,
    messages: [{ role: "user", content: prompt }],
  });
  const text = res.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("");
  const arr = extractJson(text);
  if (!Array.isArray(arr)) throw new Error("분류 결과가 배열이 아님");

  const allowed = new Set<string>(CATEGORIES);
  const out: ClassifyOutput[] = [];
  const seen = new Set<number>();
  for (const r of arr as { i?: unknown; c?: unknown; p?: unknown }[]) {
    const i = typeof r.i === "number" ? r.i : -1;
    if (i < 0 || i >= items.length || seen.has(i)) continue;
    if (typeof r.c !== "string" || !allowed.has(r.c)) continue;
    seen.add(i);
    out.push({ id: items[i].id, category: r.c as Category, profanity: r.p === true });
  }
  return out;
}

/**
 * "주식을 다룬 영상만" 채널(박종훈의 지식한방)용.
 * 애매하면 false (태양님 결정: 애매한 영상은 뺀다).
 */
export async function judgeStockVideos(
  videos: { id: string; title: string; description: string }[],
): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  if (videos.length === 0) return result;
  const list = videos
    .map((v, i) => `${i}\t${v.title}\t${v.description.replace(/\s+/g, " ").slice(0, 200)}`)
    .join("\n");
  const prompt = `아래 유튜브 영상이 "주식·주식시장"을 주제로 다루는지 판단합니다.
- 주가, 증시, 종목, 코스피·나스닥, 폭락·폭등, 투자 판단이 중심이면 true.
- 환율·금리·정치·국제정세·부동산·산업 일반이 중심이고 주식은 곁가지면 false.
- 애매하면 false.

각 줄은 "번호<TAB>제목<TAB>설명" 입니다.
${list}

JSON 배열만 답하세요. 형식: [{"i":0,"s":true}, ...]`;

  const res = await client().messages.create({
    model: MODEL,
    max_tokens: 1024,
    messages: [{ role: "user", content: prompt }],
  });
  const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const arr = extractJson(text);
  if (Array.isArray(arr)) {
    for (const r of arr as { i?: unknown; s?: unknown }[]) {
      const i = typeof r.i === "number" ? r.i : -1;
      if (i >= 0 && i < videos.length) result.set(videos[i].id, r.s === true);
    }
  }
  return result;
}
