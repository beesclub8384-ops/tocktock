import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

/**
 * GitHub Actions 가 발급한 신분 확인서(OIDC 토큰)를 검사한다.
 *
 * 공유 비밀번호를 GitHub 에 넣지 않고도 "우리 저장소의 정해진 워크플로가 보낸 것"만 받기 위해 쓴다.
 * 서명은 GitHub 공개 열쇠로 확인하고, 저장소 번호·브랜치·워크플로 파일·받는 곳이 모두 맞아야 통과한다.
 */
const ISSUER = "https://token.actions.githubusercontent.com";
const JWKS_URL = `${ISSUER}/.well-known/jwks`;
const CLOCK_SKEW_SECONDS = 60;

export interface ExpectedCaller {
  audience: string;
  repository: string;
  repositoryId: string;
  /** 예: "owner/repo/.github/workflows/x.yml@refs/heads/master" */
  workflowRef: string;
  ref: string;
}

type Jwk = JsonWebKey & { kid?: string };

function decode(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf-8")) as Record<string, unknown>;
}

/** 통과하면 null, 아니면 거절 이유 */
export async function rejectReason(token: string, want: ExpectedCaller): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return "토큰 형식이 아님";
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
  } catch {
    return "토큰을 읽을 수 없음";
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") return "서명 방식이 다름";

  // 내용부터 본다 — 아무 토큰에나 공개 열쇠를 받으러 가지 않게. 서명은 아래에서 반드시 확인한다
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_SECONDS < now) return "기한이 지남";
  if (typeof claims.nbf === "number" && claims.nbf - CLOCK_SKEW_SECONDS > now) return "아직 유효하지 않음";
  const must: [string, string][] = [
    ["iss", ISSUER],
    ["aud", want.audience],
    ["repository", want.repository],
    ["repository_id", want.repositoryId],
    ["workflow_ref", want.workflowRef],
    ["ref", want.ref],
  ];
  for (const [k, v] of must) if (claims[k] !== v) return `${k} 값이 다름`;

  const res = await fetch(JWKS_URL, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return `공개 열쇠를 받지 못함 (${res.status})`;
  const jwk = ((await res.json()) as { keys: Jwk[] }).keys.find((k) => k.kid === header.kid && k.kty === "RSA");
  if (!jwk) return "맞는 공개 열쇠가 없음";
  const good = verify(
    "RSA-SHA256",
    Buffer.from(`${parts[0]}.${parts[1]}`),
    createPublicKey({ key: jwk, format: "jwk" }),
    Buffer.from(parts[2], "base64url")
  );
  if (!good) return "서명이 맞지 않음";

  return null;
}
