/**
 * 유튜브 댓글 수집 (YouTube Data API v3).
 *
 * 하루 기본 한도 10,000 단위. 영상 검색(search.list)은 1회 100단위라 쓰지 않는다.
 * 채널 ID 는 처음 한 번만 찾아서 ant_sources 에 저장한다
 * (찾은 채널 이름 resolved_title 을 화면에 보여 줘서 사람이 맞는지 확인).
 *
 * 비용(단위): 채널 찾기 100(검색) 또는 1(핸들) — 처음 한 번
 *            업로드 목록 1, 댓글 100개 1페이지 1
 */
import { kstDate } from "./summary-core";
import { cleanText } from "./text";

const API = "https://www.googleapis.com/youtube/v3";

/** 최근 며칠 안에 올라온 영상만 본다 */
export const VIDEO_LOOKBACK_DAYS = 3;
/** 채널 하나에서 한 번에 모을 최대 댓글 수 (분류 시간과 한도를 지키려고) */
export const MAX_COMMENTS_PER_CHANNEL = 80;

function key(): string {
  const k = process.env.YOUTUBE_API_KEY;
  if (!k) throw new Error("YOUTUBE_API_KEY 환경변수가 없습니다");
  return k;
}

/** 유튜브 쪽 일시 오류(processingFailure, 5xx, 시간 초과)는 2초 뒤 한 번 더 시도한다 */
async function yt<T>(path: string, params: Record<string, string>): Promise<T> {
  try {
    return await ytOnce<T>(path, params);
  } catch (e) {
    const { reason, status } = e as { reason?: string; status?: number };
    const temporary = status == null || status >= 500 || reason === "processingFailure";
    if (!temporary) throw e;
    await new Promise((r) => setTimeout(r, 2000));
    return ytOnce<T>(path, params);
  }
}

async function ytOnce<T>(path: string, params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ ...params, key: key() });
  const res = await fetch(`${API}/${path}?${qs.toString()}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  const j = (await res.json()) as T & { error?: { message?: string; errors?: { reason?: string }[] } };
  if (!res.ok || j.error) {
    const reason = j.error?.errors?.[0]?.reason ?? "";
    const err = new Error(`YouTube ${path} ${res.status} ${reason} ${j.error?.message ?? ""}`.trim());
    Object.assign(err, { reason, status: res.status });
    throw err;
  }
  return j;
}

export interface ResolvedChannel {
  channelId: string;
  title: string;
  uploadsPlaylistId: string;
}

/** 검색어(또는 @핸들)로 채널을 찾는다. */
export async function resolveChannel(query: string): Promise<ResolvedChannel> {
  let channelId: string | undefined;
  if (query.startsWith("@")) {
    const r = await yt<{ items?: { id: string }[] }>("channels", {
      part: "id",
      forHandle: query.slice(1),
    });
    channelId = r.items?.[0]?.id;
  } else {
    const r = await yt<{ items?: { id?: { channelId?: string } }[] }>("search", {
      part: "snippet",
      type: "channel",
      q: query,
      maxResults: "1",
      regionCode: "KR",
    });
    channelId = r.items?.[0]?.id?.channelId;
  }
  if (!channelId) throw new Error(`채널을 찾지 못했습니다: ${query}`);

  const c = await yt<{
    items?: { snippet?: { title?: string }; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[];
  }>("channels", { part: "snippet,contentDetails", id: channelId });
  const item = c.items?.[0];
  const uploads = item?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) throw new Error(`업로드 목록이 없습니다: ${channelId}`);
  return { channelId, title: item?.snippet?.title ?? "", uploadsPlaylistId: uploads };
}

export interface RecentVideo {
  videoId: string;
  title: string;
  description: string;
  publishedAt: string;
}

export async function recentVideos(uploadsPlaylistId: string): Promise<RecentVideo[]> {
  const r = await yt<{
    items?: {
      snippet?: { title?: string; description?: string; publishedAt?: string };
      contentDetails?: { videoId?: string; videoPublishedAt?: string };
    }[];
  }>("playlistItems", {
    part: "snippet,contentDetails",
    playlistId: uploadsPlaylistId,
    maxResults: "15",
  });
  const cutoff = Date.now() - VIDEO_LOOKBACK_DAYS * 86400 * 1000;
  const out: RecentVideo[] = [];
  for (const it of r.items ?? []) {
    const id = it.contentDetails?.videoId;
    const pub = it.contentDetails?.videoPublishedAt ?? it.snippet?.publishedAt;
    if (!id || !pub) continue;
    if (Date.parse(pub) < cutoff) continue;
    out.push({
      videoId: id,
      title: cleanText(it.snippet?.title, 300),
      description: cleanText(it.snippet?.description, 500),
      publishedAt: pub,
    });
  }
  return out;
}

export interface YtComment {
  id: string; // yt:<commentId>
  videoId: string;
  text: string;
  publishedAt: string;
  kstDate: string;
  likeCount: number;
}

/** 영상의 최신 최상위 댓글(답글 제외). 댓글이 막힌 영상은 빈 배열. */
export async function videoComments(videoId: string, max: number): Promise<YtComment[]> {
  try {
    const r = await yt<{
      items?: {
        snippet?: {
          topLevelComment?: {
            id?: string;
            snippet?: { textOriginal?: string; publishedAt?: string; likeCount?: number };
          };
        };
      }[];
    }>("commentThreads", {
      part: "snippet",
      videoId,
      order: "time",
      textFormat: "plainText",
      maxResults: String(Math.min(100, Math.max(1, max))),
    });
    const out: YtComment[] = [];
    for (const it of r.items ?? []) {
      const c = it.snippet?.topLevelComment;
      const text = c?.snippet?.textOriginal?.trim();
      const pub = c?.snippet?.publishedAt;
      if (!c?.id || !text || !pub) continue;
      out.push({
        id: `yt:${c.id}`,
        videoId,
        text: cleanText(text, 1000),
        publishedAt: pub,
        kstDate: kstDate(pub),
        likeCount: c.snippet?.likeCount ?? 0,
      });
    }
    return out;
  } catch (e) {
    const reason = (e as Error & { reason?: string }).reason;
    if (reason === "commentsDisabled") return [];
    throw e;
  }
}
