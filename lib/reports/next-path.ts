/**
 * 로그인 뒤 돌아갈 경로 — 정해 둔 화면만 허용한다(다른 사이트로 보내는 데 쓰이지 않게).
 */
export function safeNextPath(path: string | null | undefined): string | null {
  return path &&
    /^(\/trend-buy(\/[A-Za-z0-9][A-Za-z0-9.%\-]{0,23})?|\/trend-buy\?m=(KR|US)&f=[a-z]{2,7}|\/ant-trend\/(review|label|status))$/.test(path)
    ? path
    : null;
}
