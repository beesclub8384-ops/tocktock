/**
 * Claude 로 댓글을 긍정 / 부정 / 빼기 세 가지로 나눈다. (2026-11-29 태양님 결정)
 *
 * - 기준은 태양님이 직접 단 정답(ant_gold)에서 뽑은 규칙. 정답 원문은 지시문에 넣지 않는다
 *   (넣으면 정답 맞추기 시험이 의미가 없어진다).
 * - 욕설 여부는 따로 표시한다.
 * - 답이 형식에 안 맞는 댓글은 비워 두고 다음 실행 때 다시 시도한다.
 */
import Anthropic from "@anthropic-ai/sdk";
import { cleanText } from "./text";
import { SENTIMENTS, SENTIMENT_GUIDE, SENTIMENT_LABEL, SENTIMENT_RULES, type Sentiment } from "./types";

/** TockTock 의 다른 기능(futures-claude-analyzer)에서 이미 쓰는 모델. 바꾸려면 ANT_TREND_MODEL. */
export const MODEL = process.env.ANT_TREND_MODEL || "claude-sonnet-4-5-20250929";

/**
 * AI 멈춤 스위치 (2026-11-29 태양님 요청: AI 사용료가 안 나가게 멈춰 두기).
 * true 이면 개미 동향은 Claude 를 한 번도 부르지 않는다. 수집(무료)은 계속되고,
 * 분류 안 된 댓글은 쌓여 있다가 false 로 바꾸면 그때 분류된다.
 */
export const AI_PAUSED = true;

function client(): Anthropic {
  if (AI_PAUSED) throw new Error("개미 동향 AI 멈춤 중 (AI_PAUSED)");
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

const GUIDE_LINES = SENTIMENTS.map(
  (c) => `- ${c} (${SENTIMENT_LABEL[c]}): ${SENTIMENT_GUIDE[c]}`,
).join("\n");

const RULE_LINES = SENTIMENT_RULES.map((r) => `- ${r}`).join("\n");

export interface ClassifyInput {
  id: string;
  text: string;
  context?: string; // 예: "종토방 삼성전자", "유튜브 삼프로TV: 영상 제목"
  date?: string; // 댓글 날짜 KST (YYYY-MM-DD)
}

export interface ClassifyOutput {
  id: string;
  sentiment: Sentiment;
  profanity: boolean;
}

/**
 * priceNote: 날짜별 참고 가격(직전 종가). 없으면 가격 비교 규칙을 못 쓰니 부르는 쪽에서 기록을 남긴다.
 */
export async function classifyComments(items: ClassifyInput[], priceNote = ""): Promise<ClassifyOutput[]> {
  if (items.length === 0) return [];
  const list = items
    .map((it, i) => `${i}\t[${it.date ?? ""} ${it.context ?? ""}]\t${cleanText(it.text.replace(/\s+/g, " "), 400)}`)
    .join("\n");

  const prompt = `한국 주식 개인투자자의 댓글을 세 가지로 나눕니다.
기준은 "이 글을 쓴 사람이 시장·종목을 좋게 보나, 나쁘게 보나" 입니다.

${GUIDE_LINES}

규칙:
${RULE_LINES}
- 좋은 소식(전쟁 끝, 금리 인하 등)을 기대하는 말은 positive.
- 비트코인·미국 증시·은행 등 다른 시장 이야기도 우리 주식시장에 좋은지 나쁜지로 판단합니다.
- 반어·비꼼은 겉말이 아니라 실제 뜻으로 판단합니다.
- profanity: 욕설·비속어(초성 욕 포함)가 있으면 true.

참고 가격 (댓글 날짜 기준 직전 거래일 종가):
${priceNote || "(가격 정보 없음)"}

각 줄은 "번호<TAB>[날짜 출처]<TAB>댓글" 입니다.
${list}

JSON 배열만 답하세요. 형식: [{"i":0,"s":"positive","p":false}, ...] — 모든 번호를 한 번씩.`;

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

  const allowed = new Set<string>(SENTIMENTS);
  const out: ClassifyOutput[] = [];
  const seen = new Set<number>();
  for (const r of arr as { i?: unknown; s?: unknown; p?: unknown }[]) {
    const i = typeof r.i === "number" ? r.i : -1;
    if (i < 0 || i >= items.length || seen.has(i)) continue;
    if (typeof r.s !== "string" || !allowed.has(r.s)) continue;
    seen.add(i);
    out.push({ id: items[i].id, sentiment: r.s as Sentiment, profanity: r.p === true });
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
    .map((v, i) => `${i}\t${v.title}\t${cleanText(v.description.replace(/\s+/g, " "), 200)}`)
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
