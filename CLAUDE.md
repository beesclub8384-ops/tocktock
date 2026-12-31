# TockTock 프로젝트 지침

## 프로젝트 기본 정보
- **프레임워크**: Next.js 15 (Turbopack)
- **배포**: Vercel (Hobby 플랜, maxDuration 최대 300초)
- **DB**: Upstash Redis (`@upstash/redis`)
- **언어**: TypeScript
- **브랜치**: `master` (main 아님)
- **배포 방법**: git push → Vercel 자동 배포. 안 될 경우 Deploy Hook 사용

## 🚀 Claude Code 실행 방법
항상 아래 명령으로 실행할 것:
claude --dangerously-skip-permissions

일반 claude 명령으로 실행하면 매번 확인 창이 떠서 작업 효율이 크게 떨어진다.

## 🔄 표준 작업 워크플로우

모든 작업은 아래 순서를 따른다.

1. `node scripts/plan-agent.mjs` — 계획서 작성 → CURRENT_TASK.md 생성
2. 클로드 코드로 작업 수행 — CURRENT_TASK.md의 계획서 기준으로 구현
3. `npx tsc --noEmit` — 타입 확인
4. `npm run lint` — 린트 확인
5. `npm run build` — 빌드 확인
6. `node scripts/review-agent.mjs` — 코드 리뷰 → review-result.md 생성
7. `node scripts/eval-agent.mjs` — 품질 평가 → eval-result.md 생성
8. `node scripts/monitor-agent.mjs` — 누적 패턴 분석 → logs/work-log.jsonl 기록

**새 대화 창에서 시작할 때:**
- CURRENT_TASK.md가 있으면 반드시 먼저 읽고 현재 상태 파악
- 어느 단계까지 완료됐는지 확인 후 이어서 진행

---

## 관측소 작업 규칙
- 관측소(`/observatory`) 작업은 `docs/observatory-mission-rules.md`를 따른다.

## 사이트 슬로건
- TockTock의 공식 슬로건: "내가 매매하는데 보려고 만든 사이트"
- 소개 문구, 메타 설명, 푸터, 페이지 설명 등 사이트를 소개할 때
  이 슬로건의 톤과 방향성을 유지할 것
- 톤: 꾸미지 않고 솔직하게, 개인 투자자 시각, 있어 보이려 하지 않음

---

## 🚫 절대 하지 말아야 할 것 (가드레일)

1. `data/krx-history/` 파일 절대 수정/삭제 금지 (243MB 로컬 전용 데이터)
2. `scripts/*.mjs` 파일 절대 삭제 금지 (untracked, 복구 불가)
3. `git push --force` 절대 금지
4. `git clean -fd` 실행 전 반드시 사용자 확인 받기
5. Redis 키 직접 삭제 전 반드시 사용자 확인 받기
6. 환경변수 값을 코드에 하드코딩 금지

---

## 📋 작업 시작 전 계획서 작성

코드를 작성하기 전에 아래 형식의 계획서를 먼저 작성한다.

**계획서 형식:**
1. **작업 목표**: 무엇을 달성하려는가
2. **구현 단계**: 순서대로 어떤 작업을 할 것인가
3. **변경될 파일 목록**: 어떤 파일을 생성/수정/삭제하는가
4. **완료 기준**: 어떤 상태가 되면 완료인가
5. **예상 위험 요소**: 무엇이 잘못될 수 있는가
6. **실수할 수 있는 부분**: 특히 주의할 점은 무엇인가

**규칙:**
- 관련 파일을 전체 읽기 전에 코드 작성 금지
- 확실하지 않으면 추측하지 말고 질문할 것
- 빠른 완료보다 정확한 완료를 우선할 것
- 사용자 OK 전에 코드 작성 금지
- 예상과 다른 상황이 생기면 멈추고 보고할 것
- 각 단계 완료 후 보고할 것

---

## 🗒️ 작업 상태 파일 (CURRENT_TASK.md)

작업 시작 시 프로젝트 루트에 `CURRENT_TASK.md` 파일을 생성하고 유지한다.
새 대화 창에서 작업을 이어받을 때 반드시 이 파일을 먼저 읽는다.

**형식:**
```markdown
# 현재 작업: [작업 제목]

## 완료된 단계
- [x] 1단계 설명
- [x] 2단계 설명
- [ ] 3단계 설명 (진행 중)
- [ ] 4단계 설명

## 현재 상태
[지금 어디까지 했는지, 다음에 뭘 해야 하는지]

## 주의사항
[이 작업에서 특히 주의할 점]
```

**규칙:**
- 각 단계 완료 시 즉시 업데이트
- 작업 완료 시 파일 삭제
- `.gitignore`에 추가하여 커밋하지 않음

---

## ⚠️ 코딩 전 반드시 확인할 체크리스트

코드를 작성하기 전에 아래를 순서대로 확인한다.

1. **파일 먼저 읽기**: 수정할 파일을 grep/read로 먼저 파악한 후 코드 작성
2. **Next.js 버전 확인**: params, fetch 등 버전별 문법 차이 있음
3. **환경변수 이름 확인**: NEXT_PUBLIC_ 접두사 필요 여부
4. **HTTP 메서드 확인**: Vercel Cron은 반드시 GET으로 처리
5. **단위 확인**: 금액 데이터는 반드시 원/억원/백만원 단위 명시
6. **데이터 출처 확인**: 동적 데이터는 Redis에 있음. 코드에서 찾지 말 것

---

## ⚠️ 반드시 지켜야 할 개발 규칙

### 1. Vercel Cron 핸들러는 반드시 GET
Vercel Cron은 등록된 경로에 GET 요청을 보낸다. POST로 작성하면 405 에러로 무음 실패한다.
```ts
// ❌ 잘못된 방법 - Cron이 한 번도 실행되지 않음
export async function POST() { ... }

// ✅ 올바른 방법
export async function GET() { ... }
```

### 2. 동적 라우트 params는 반드시 Promise로 처리
Next.js 15부터 `params`가 비동기(Promise)로 변경됨. 안 하면 404 오류.
```ts
// ❌ 잘못된 방법 (Next.js 14 이하 방식)
export default async function Page({ params }: { params: { id: string } }) {
  const { id } = params;
}

// ✅ 올바른 방법 (Next.js 15)
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
}
```

### 3. Upstash Redis 사용 시 JSON.stringify 금지
`@upstash/redis`는 자동으로 JSON 직렬화/역직렬화를 처리함. 직접 하면 이중 파싱 오류 발생.
```ts
// ❌ 잘못된 방법
await redis.set(key, JSON.stringify(data));
const raw = await redis.get<string>(key);
JSON.parse(raw);

// ✅ 올바른 방법
await redis.set(key, data);
const raw = await redis.get<MyType>(key);
```

### 4. 금액 단위 변환 주의
API마다 단위가 다름. 반드시 주석으로 단위 명시.

- KRX API: 백만원 단위
- 화면 표시: 억원 단위
- 조건 비교 상수: 원 단위 (예: 30,000,000,000 = 300억원)

### 5. vercel.json cron 표현식
day-of-month와 day-of-week 범위를 동시에 쓰면 Vercel이 거부함. 반드시 검증 후 작성.

---

## 🔍 데이터 진단 순서 (문제 발생 시)

데이터가 이상하거나 없을 때 아래 순서로 확인한다. 순서를 바꾸면 시간 낭비.

1. **업스트림 원본 데이터 확인**: 외부 API(FreeSIS, 공공데이터포털 등) 원본이 정상인가?
2. **Redis 확인**: `ai-trading:state` 등 해당 키에 값이 있는가?
3. **캐시 확인**: TTL이 만료됐는가? 무효화 조건이 올바른가?
4. **코드 확인**: 마지막에 코드를 본다

동적 콘텐츠(차트 데이터, 매매 기록 등)는 Redis에 저장됨. 코드에서 찾지 말 것.

---

## 🚨 무음 실패(Silent Failure) 주의

에러 없이 잘못된 결과를 내는 버그가 가장 위험하다. 아래 패턴에서 자주 발생:

- Cron이 405로 실패하는데 에러 로그가 안 보임 → **HTTP 메서드 확인**
- 단위 변환 오류로 조건 비교가 항상 false → **단위 주석 필수**
- Redis 이중 파싱으로 undefined 반환 → **JSON.stringify 금지**
- 캐시가 만료되지 않아 옛날 데이터 표시 → **캐시 무효화 조건 확인**

새 기능 추가 시 반드시 "이 기능이 조용히 실패할 수 있는 경우"를 먼저 생각할 것.

---

## ✅ 작업 완료 후 반드시 실행

코드 수정이 끝나면 아래를 순서대로 실행하고 결과를 확인한다.

1. `npx tsc --noEmit`              # 타입 오류 확인
2. `npm run lint`                  # 린트 오류 확인
3. `npm run build`                 # 빌드 성공 여부 확인
4. `node scripts/review-agent.mjs` # 리뷰어 클로드가 독립적으로 코드 검토 → review-result.md 확인

하나라도 오류가 나면 수정 후 다시 확인. "완료"라고 말하기 전에 반드시 통과해야 함.

---

## 🧹 Lint 정리 작업 가이드

여러 lint 에러가 누적된 상태를 정리할 때 아래 패턴을 따른다.

### 1. ESLint `react-hooks/set-state-in-effect` 룰의 특성

이 룰은 **한 useEffect 안의 첫 번째 setState만 보고**한다. 첫 번째를 fix하면 다음 setState가 새로 노출된다.

```ts
// 진단 시점: setUnmount(true) 1건만 잡힘
useEffect(() => {
  if (sessionStorage.getItem("x")) {
    setUnmount(true);  // ❌ 잡힘
    return;
  }
  setShow(true);       // (안 잡힘 - 첫 에러에 가려짐)
  setPageLoaded(true); // (안 잡힘)
}, []);
```

→ **진단 보고서의 에러 N건 ≠ 최종 수정 N건.** 매 수정 후 격리 lint를 즉시 재확인:

```bash
npx eslint <file>
```

진단 → 수정 → 재진단 사이클이 필수.

### 2. set-state-in-effect 대응 fix 패턴 (우선순위 순)

| 우선순위 | 패턴 | 예시 |
|---|---|---|
| 1 | **derived state로 변환** | `const fadeOut = a && b` (별도 state 제거) |
| 2 | **useState lazy initializer** | `useState(() => Math.random() * N)` |
| 3 | **`requestAnimationFrame` 감싸기** | `requestAnimationFrame(() => setShow(true))` |
| 4 | **이벤트 기반으로 전환** (useEffect 자체 제거) | `pathname` 변경 추적 → `Link onClick` 핸들러 |
| 5 | **`useSyncExternalStore`** | 외부 상태/sessionStorage 읽기 |

위에서부터 시도. 가능하면 1번이 가장 안전 (state 자체를 줄임).

### 3. 권장 워크플로우

**1단계 — 진단 (수정 X)**
```bash
npx eslint app/ components/ lib/ hooks/ -f json --output-file lint-report.json
```
- 룰별/위험도별로 카테고리화
- 임시 진단 파일(`lint-report.json` 등)은 작업 끝나면 정리

**2단계 — 배치 분리**
- 낮음/중간 위험도 → 한 커밋
- UX 민감 부분(splash screen, navbar 등) → 별도 커밋
- 사이트 전반 영향 큰 것은 마지막에

**3단계 — 각 파일 수정 후 격리 lint**
```bash
npx eslint <file>
```
- 새 에러 노출 시(룰 first-error 특성) 같은 사이클 반복

**4단계 — 전체 검증**
```bash
npx tsc --noEmit
npm run lint
npm run build
```

**5단계 — 푸시 전 보고**
- UX 영향 있는 항목은 변경 전후 동작 차이를 명시해 보고
- 시각적 회귀가 의심되면 `npm run dev`로 직접 확인 권장

---

## 🔄 교차검증이 필요한 작업

아래 작업은 반드시 검증 단계를 거친다.

### 데이터 관련
- 외부 API 데이터를 가공할 때: 원본값과 가공값을 console.log로 함께 출력해 비교
- 거래대금/시가총액 계산: 단위 변환 후 실제 종목 데이터와 손으로 교차검증
- 날짜/시간 처리: KST/UTC 변환 여부 명시, 장 마감 시간(15:30) 기준 처리

### 전략 관련
- 새 매매 조건 추가 시: 과거 데이터로 백테스트 후 적용
- 백테스트 결과: 반드시 전반부/후반부 분리 검증(과적합 방지)
- 수익률 계산: 슬리피지 + 수수료 비용 반영 여부 확인

### 배포 전
- Vercel 배포 후 실제 사이트에서 기능 동작 확인
- Cron 등록 시: vercel.json 경로와 실제 파일 경로 일치 여부 확인

---

## 🛠️ 환경변수 목록

| 변수명 | 용도 |
|---|---|
| `ANTHROPIC_API_KEY` | AI 호출 (서버·로컬 스크립트 전용) |
| `UPSTASH_REDIS_REST_URL` | Redis 연결 URL |
| `UPSTASH_REDIS_REST_TOKEN` | Redis 인증 토큰 |
| `SUPABASE_URL` | 개미 동향 저장소 (Supabase 프로젝트 tocktock) |
| `SUPABASE_SERVICE_ROLE_KEY` | 개미 동향 서버 전용 키 (NEXT_PUBLIC_ 금지) |
| `YOUTUBE_API_KEY` | 개미 동향 유튜브 댓글 수집 (YouTube Data API v3) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | 추세선 알림을 보낼 텔레그램 봇과 대화방 (서버 전용) |

⚠ **API 키에 `NEXT_PUBLIC_` 접두사를 붙이지 말 것.** 그 접두사가 붙은 변수는
Next.js 가 브라우저 번들에 값을 그대로 심는다 — 사이트를 여는 누구나 읽을 수 있다.
예전에 있던 `NEXT_PUBLIC_ANTHROPIC_API_KEY` 는 폐기했다. AI 호출은 서버 라우트나
로컬 스크립트에서 `ANTHROPIC_API_KEY` 로만 한다.

---

## 🗂️ 주요 파일 구조

- `data/krx-history/` — 243MB, 배포에서 제외 (gitignore)
- `scripts/*.mjs` — 백테스트 스크립트, untracked 파일. `git clean -fd` 금지
- `lib/ai-trading-store.ts` — Redis 저장/로드
- `lib/types/ai-trading.ts` — 타입 + 매수조건 상수

---

## 📋 구현된 페이지 및 기능

페이지: /(→ /sectors 로 이동), /news, /calendar, /credit, /daytrading, /foreign-ownership, /futures-trading, /global-indicators, /inflation, /investor-flow, /joint-buying, /liquidity/us, /liquidity/us/backtest, /liquidity/global, /market/tradevalue, /reports, /reports/login, /sectors, /sectors/history, /sectors/history/[sector], /sectors-us, /stock/[symbol], /superinvestor, /trend-buy, /trend-buy/[symbol], /virtual-trading, /ai-trading, /observatory, /observatory/[section], /observatory/{지표 20개 — lib/observatory-catalog.ts}

API(31개): /api/stock/[symbol]/quote|chart|trendlines|growth-score|search, /api/usd-krw, /api/oil-prices, /api/credit, /api/money-flow-data|analysis, /api/treasury-auction|bill-history, /api/global-indicators, /api/foreign-ownership, /api/liquidity/us|backtest, /api/market-events, /api/ai-trading, /api/virtual-trading

Cron(8개): refresh-credit(평일 01:00 UTC), virtual-trading-scan(평일 07:00), virtual-trading-trade(평일 00:05), ai-trading-scan(평일 07:00), ai-trading-trade(평일 00:05), update-fomc-dot-plot(분기), market-events 한국장(평일 07:30), 미국장(평일 22:30)

사이드바 위젯: 성장성점수, VIX, USD/KRW, 달러인덱스, 미국10년물, 국제유가

업종별 주가 흐름(/sector-flow, 예전 /rotation 은 이쪽으로 이동): 업종 20개의 몇 달 흐름을 사실만 보여 주는 화면(판단은 보는 사람이). 순환매(반도체↔조선·방산) 이야기는 아래쪽 접힌 "보는 법 예시"로만 두고 충족·미충족 같은 판정은 붙이지 않는다(2026-12-27). 섹터별 현황(/sectors)은 오늘 하루 전광판, 이 화면은 몇 달 흐름. cron `/api/cron/rotation`(평일 07:30 UTC = 16:30 KST, Redis 키 `rotation:data`).
- 계산 규칙은 `lib/rotation-core.ts`(순수 함수), 수집은 `lib/rotation.ts`(네이버 일별 시세가 주, 야후로 날짜별 대조. 순서: 같은 ETF 의 네이버 → 같은 ETF 의 야후 → 대표 종목).
- 계산 규칙을 바꾸면 `node scripts/verify-rotation.mjs` 를 반드시 돌린다(2026-11-26 기준 자료와 따로 계산한 기대값 대조). 기대값도 같이 다시 만든다.
- 업종 목록은 `lib/rotation.ts` 의 ROTATION_SERIES. 고르는 기준(최근 3년 주도 업종 + 시총 큰 업종, 20개 안팎)도 거기 주석에 있다.
- 늦게 들어온 자료는 앞 값으로 채우지 않는다(채우면 "0% 변동"으로 보인다). 빈칸과 위쪽 알림으로 보여 준다.
- 저장은 `shouldReplace` 를 통과해야 한다(기준일이 뒤로 가거나, 같은 날인데 문제가 늘면 저장하지 않음). 저장 형식을 바꾸면 ROTATION_VERSION 을 올리고 `isUsableSnapshot` 도 고친다. 업종이 5개 넘게 빠지거나 코스피가 출발선까지 닿지 않으면 아예 저장하지 않는다. 저장값이 없을 때만 화면이 자물쇠(`rotation:lock`)를 잡고 한 번 수집한다.
- 화면: `flow-board.tsx`(순위·업종 하나 보기·차트 고르기), `overlay-chart.tsx`, `flow-tables.tsx`(전체 숫자표), 표시 규칙은 `format.ts`. 숫자 계산은 `page.tsx` 와 lib 에서 끝낸다.
- 화면 확인용: `ROTATION_LOCAL_FILE=결과.json npm run dev` (Vercel 에서는 무시된다).
- 15:40 KST 전에는 당일 값을 쓰지 않는다(장중 값을 종가처럼 쓰지 않기 위해).
- 긴 흐름 차트의 0%(출발선)는 `lib/rotation.ts` 의 FLOW_BASE_DATE(2024-10-31)로 고정한다. 고른 근거(거래대금·예탁금·하루 등락 크기가 함께 가장 낮았던 달의 마지막 거래일)는 그 상수 주석에 있다. 날짜를 바꾸면 화면(`app/sector-flow/page.tsx`)의 "왜 ○○부터인가요" 설명도 같이 고친다.
- 네이버 siseJson 의 ETF 종가는 분배금 반영 수정주가다. 야후와 대조할 때는 `close` 가 아니라 `adjclose` 와 비교한다(2026-11-27 미리보기에서 확인).

---

개미 동향(/ant-trend): 개인투자자가 실제로 샀는지 팔았는지(행동)를 먼저 보여 주고, 댓글 분위기(말)는 자료가 있을 때만 보여 주는 화면(예측 없음). 2026-12-27 전면 점검, 기록은 `docs/ant-trend-audit-20261227.md`.
- 저장소는 Redis 가 아니라 **Supabase**(프로젝트 `tocktock`, 테이블 `ant_*`). 원문 댓글이 계속 쌓이고 나중에 다시 검산해야 해서 지워지지 않는 DB 를 쓴다. RLS 만 켜고 정책 없음 → 서버 키로만 읽고 쓴다.
- cron: `/api/cron/ant-trend-collect`(매일 10:00 UTC = 19:00 KST, 수집) → `/api/cron/ant-trend-classify`(11:30 UTC = 20:30 KST, 분류·판정·주간 검사 표본). Hobby cron 은 그 시간대 안 아무 때나 돌아서 두 작업을 다른 시간대에 둔다. 실행 결과는 `ant_runs`, 출처별 상태는 `ant_sources` 에 남고 비밀번호로 막은 `/ant-trend/status` 에서 본다. 공개 화면에는 운영 정보·오류 원문을 내보내지 않는다.
- 행동: KIS 시장별 투자자매매동향(일별, FHPTJ04040000, `lib/kis-client.ts`) 개인 순매수(백만원→억원). 빈칸은 0이 아니라 null. 개인+외국인+기관+기타 합이 ±100억을 넘는 날은 쓰지 않는다. 당일 저녁 값은 잠정치라 다음 날 바뀐다. 자금은 FreeSIS → 실패하면 공공데이터포털(실제로는 거의 매번 이쪽). 모두 억원 저장.
- 말: 유튜브 6채널(`ant_sources`, 박종훈 채널은 주식 영상만) + 네이버 종목토론 5종목 글 제목. ⚠ 2026-09-10 네이버가 finance.naver.com 을 stock.naver.com 으로 옮겨 옛 board.naver HTML 은 302(표 없음) → m.stock.naver.com `/front-api/discussion/list` JSON 을 쓴다(`lib/ant-trend/naver-board.ts`). 지난 24시간 글을 훑어 종목마다 300개를 고르게 뽑는다(2026-12-27 이전 자료는 저녁 몇 시간 글에 몰려 있어 그 뒤와 바로 비교하면 안 된다). 글자를 자를 때는 반드시 `lib/ant-trend/text.ts` 의 cleanText 를 쓴다(slice 는 이모지를 반으로 갈라 저장이 통째로 실패한다).
- 댓글 분류는 **긍정 / 부정 / 빼기 세 가지**(2026-11-29 태양님 결정, `ant_comments.sentiment`), 욕설은 따로 표시. 기준은 `lib/ant-trend/types.ts` 의 SENTIMENT_GUIDE — 태양님이 직접 단 정답(`ant_gold` 테이블)에서 뽑았다. 정답 원문을 AI 지시문에 넣지 말 것(맞히기 시험이 무의미해짐). 예전 11가지 유형(`category` 칸)은 기록용으로만 남아 있다.
- 판정 규칙(`lib/ant-trend/summary-core.ts`, 순수 함수): 행동 = 최근 5거래일 코스피+코스닥 개인 순매수 합의 부호, 말 = 긍정 개수 vs 부정 개수(빼기는 세지 않음, 합쳐 100개 미만이면 보류). 빠진 날은 0으로 채우지 않고 판정 보류. 평일인데 줄이 없으면 수집이 확인된 날만 휴장으로 본다. 화면 계산은 `lib/ant-trend/view.ts`. 규칙을 바꾸면 `npx tsx scripts/verify-ant-trend.ts` 를 돌린다.
- ⏸ AI 멈춤 스위치: `lib/ant-trend/classify.ts` 의 `AI_PAUSED`(2026-11-29 true, 태양님 요청). true 면 Claude 를 부르지 않는다(분류·박종훈 영상 판정 모두). 수집은 계속된다. 다시 켜면 최근 10일 댓글만 최신 날짜부터 나눈다. 돈 안 드는 방식(낱말 규칙·통계 19가지)은 2026-12-27 시험에서 합격선을 못 넘어 쓰지 않는다.
- 주간 검사(/ant-trend/review)·정답 달기(/ant-trend/label): `/reports` 와 같은 비밀번호 쿠키로 막는다(proxy.ts).
- 화면 확인용: `ANT_TREND_LOCAL_FILE=자료.json npm run dev`. Vercel 에서는 무시된다.

---

빚투(/credit): 신용융자 금액과 시가총액 대비 비율을 보여 주는 화면(2026-12-27 전면 개편).
- 자료는 `lib/credit-data.ts` 한 곳에서 모은다(API `/api/credit` 하나). 온전한 결과만 저장하고, 마지막 자료가 16일 넘게 낡았거나 0건이면 오류로 처리한다. 일부만 받은 응답은 저장하지 않는다.
- cron `/api/cron/refresh-credit` 은 자료를 직접 새로 받아 점검한다. `revalidatePath/Tag` 는 함수가 끝난 뒤 실행되므로, 비운 직후 자기 API 를 불러 점검하면 옛 값을 보게 된다.
- 요약 계산은 `lib/credit-summary.ts`(순수 함수). 바꾸면 `npx tsx scripts/verify-credit-summary.ts` 를 돌린다.
- 구간 이름(낮음/보통/높음/매우 높음)은 빌린 돈의 크기만 뜻한다. "하락 확률", "매수 신호" 같은 문구를 다시 넣지 말 것: 0.85%를 넘었던 날은 거의 모두 2020~2022년 한 시기에 몰려 있고, 고점·저점은 지나고 나서야 알 수 있다.
- 숫자를 손으로 적은 통계 표를 넣지 말 것(2026-02 에 멈춘 표가 열 달 동안 남아 있었다).

---

외국인 지분율(/foreign-ownership): 시총 상위 종목의 외국인 지분율 변화를 실제 순매수와 나란히 보여 주는 화면(2026-12-27 다시 만듦).
- 수집은 Vercel cron 두 번: `/api/cron/foreign-ownership`(평일 14:00 UTC = 23시대 KST, 순매수 수집 뒤), `/api/cron/foreign-ownership-morning`(평일 00:00 UTC = 09시대 KST). 하는 일은 같다. 네이버가 그날 값을 늦게 확정해서 두 번 돈다.
- 파일: 계산 규칙 `lib/foreign-ownership-core.ts`(순수 함수), 수집·읽기 `lib/foreign-ownership.ts`. 규칙을 바꾸면 `npx tsx scripts/verify-foreign-ownership.ts` 를 돌린다.
- 종목: 수집할 때마다 코스피·코스닥 보통주 시총 상위 50개씩 + 처음부터 보여 주던 39종목(ALWAYS_SHOW).
- ⚠ 네이버 siseJson 의 이름은 "외국인소진율"이지만 실제 값은 전체 주식 대비 지분율이다(한도 49% 인 SK텔레콤으로 확인). 한도를 곱하지 말 것.
- 순매수는 Supabase `investor_detail_daily`(한국투자증권, 2023-12부터). 지분율은 소각·증자로도 바뀌므로 순매수로 설명되지 않는 급변일(하루 0.7%p 이상, 그 절반 넘게)을 "매매 외"로 표시한다. 순매수 자료가 없어 못 가린 날은 "없음"이 아니라 "확인 불가"다.
- 순매수는 다음 날 저녁에 들어온다. 끝의 이틀까지 비는 것은 허용하고 들어온 날까지만 더해 `eokTo` 로 날짜를 남긴다(예전에는 낮 동안 전 종목 순매수가 비어 있었다, 2026-12-29).
- 외국인·기관·개인 순매수가 끝에서 이틀 이상 모두 0이면 "거래 없음"을 붙인다(엔켐, 2026-12-10부터 거래정지).
- 오류값 제거: 동떨어진 0%·100%, 매매 없이 1.5%p 이상 튀었다가 5거래일 안에 돌아온 구간. 뺀 날은 종목 창에 적는다.
- 네이버는 확정 전 날짜에 전날 값을 복사해 둔다. 35% 이상 종목이 전날과 같은 날, 70% 미만 종목에만 있는 날을 끝에서부터 이어서 뺀다.
- Redis: `foreign:v3:list`(목록 전체, 한 번에 교체), `foreign:v2:series:{종목}`(2015년부터), `foreign:v2:lock`(목록이 비었을 때만 화면 요청이 수집. 10분에 한 번). 옛 키 `foreign:{종목}` 등은 만료로 사라진다.

---

투자자 동향 추적(/investor-flow): 한 종목을 외국인·기관·개인·기타법인이 얼마나 사고팔았는지 주가와 함께 보여 주는 화면(2026-12-27 전면 점검, 기록 `docs/investor-flow-audit-20261227.md`).
- 과거는 Supabase `investor_detail_daily`(약 830종목, 2023-12-01부터, 금액 = 백만원), 최근 30거래일은 KIS 가 우선. 당일 값은 확정 전이라 쓰지 않는다. Redis 누적분(`investor-flow:archive:*`)은 Supabase 장애 때의 예비 + 조건 검색의 가장 최근 하루용.
- ⚠ 고른 기간보다 자료가 짧거나 중간이 비면 반드시 화면에 적는다(`shorter`, `missing`). 말없이 짧은 합계를 보여 주던 것이 이번에 고친 가장 큰 문제다.
- 기타법인 = 외국인+기관+개인 합의 반대쪽(계산값). 세 주체가 모두 0인 날은 거래정지·자료 없음이라 "순매수 0"으로 세지 않는다. 종가는 수정주가, 수량은 원래 수량이라 분할·무상증자가 있던 종목은 주식 수를 숨긴다(`sharesComparable`).
- 계산 규칙은 `lib/investor-flow-core.ts`(순수 함수). 바꾸면 `npx tsx scripts/test-investor-flow.ts` 를 돌린다.
- 조건 검색(외국인·기관은 사고 개인은 판 종목, `lib/accumulation-scan.ts`)은 이후 수익을 예측하지 못했다(위 기록의 과거 시험). "매집", "세력", "신호"라고 쓰지 않는다.
- cron: 대형주 21시대 → 중소형주 22시대 → 과거 채우기 `/api/cron/investor-detail-backfill` 23시대(월~토, KST). 마지막 것은 목록에서 빠져 멈춘 종목(4주까지는 중소형주 수집이 받는다)을 이어 받고, 새로 들어온 종목과 찾아본 종목(최대 150개)의 과거를 채운다. 상태는 Redis `investor-detail:backfill-status`.

---

외국인·투신·사모 동시 매수(/joint-buying): 셋이 같은 날 함께 순매수한 종목을 사실만 보여 주는 화면. 이후 수익 우위는 없었다(docs/investor-detail-backtest-20261203.md) — 수익을 암시하는 말을 쓰지 말 것.
- 수집: Vercel cron 두 개(대형 21시대, 중소형 22시대 KST, 월~토) → Supabase `investor_detail_daily`(금액 = 백만원). KIS 가 00:00~15:40 에는 조회를 막으므로 저녁에만 돈다. 당일 값은 저녁까지 바뀌어 저장하지 않는다.
- 계산: DB 함수 `investor_detail_screen_v2`. 바꾸면 `docs/investor-detail-screen-v2.sql` 도 같이 고친다. 거르지 않은 전체를 돌려주고, 함께 산 날·최소 금액 거르기는 화면(`lib/joint-buying.ts`)이 한다.
- ⚠ 날짜가 다 들어왔는지는 "바로 앞 10거래일 최댓값의 80%"로 본다. 더 긴 기간의 최댓값과 견주지 말 것(새 종목이 옛 날짜까지 채워져 최신 날짜가 빠진다).
- 갱신 멈춤은 Redis 수집 상태의 `lastOkAt` 으로 판단한다(자료 날짜로 보면 연휴마다 잘못 울린다).

---

글로벌 지표(/global-indicators): 시세 8개 + 미국 공식 통계 9개를 기준일과 함께 보여 주는 화면(2026-12-27 전면 정비).
- 목록·설명은 `lib/global-indicators-catalog.ts`, 계산 규칙은 `lib/global-indicators-core.ts`(순수 함수), 수집은 `lib/global-indicators.ts`. 규칙을 바꾸면 `npx tsx scripts/verify-global-indicators.ts` 를 돌린다.
- ⚠ 야후 `quote` 의 change 는 휴장일에 0 이 된다(VIX 실제 −5.5% 인데 0). 시세 변화는 일봉의 직전 거래일 종가와 비교한다. 환율 일봉은 종가가 시가와 거의 같아 못 쓴다 → 1시간봉으로 24시간 전과 비교한다.
- 변화 `null`(비교 자료 없음)과 0(변동 없음)을 섞지 말 것. 설명 문구에 지금 값을 적거나 근거 없는 기준선·인용·매수 표현을 넣지 말 것.
- 신용카드 연체율은 손으로 넣는다(`lib/global-indicators.ts` 의 MANUAL). 구인 건수는 BLS 공개 API 로 받고, 못 받으면 MANUAL 값을 쓴다. 기한이 지나면 화면에 "새 자료 확인 필요"가 붙는다.
- 일부라도 실패한 응답은 1분만, 모두 실패한 응답은 CDN 에 보관하지 않는다. 마지막 값은 Redis 해시 `global-indicators:last-good:v2`.

---

추세선 매수가(/trend-buy, /trend-buy/[symbol]): 한국 보통주 전체 + 미국 약 520종목에 터널(하단선·상단선)과 저점선을 긋는 화면(2026-12-28 태양님 방식으로 교체).
- 선 규칙은 `scripts/trend-buy/tunnel.py` 맨 위 설명이 기준이다: 주봉 종가·로그, 반등+하락 합계가 가장 많은 평행선 두 개, 같은 기울기로 내려 반등이 가장 많은 저점선. **합계 말고 다른 조건(두께, 안쪽 비율, 기울기 방향 등)을 더하지 말 것** — 태양님이 여러 번 바로잡은 기준이다. 자료 다듬기는 `core.py`.
- 단기선(2026-12-31): 장기로는 상승인데 단기로는 하락인 종목이 있어 두 선을 함께 보여 준다. `core.recent` = 최근 주봉 156개의 최고·최저 종가 중 나중 것(26주 이내면 이전 것)부터 지금까지 같은 `tunnel.fit`. 다른 점은 두 가지뿐이다: 두 점 최소 간격 = 주봉 수 ÷ 4, **방향 조건(태양님 승인, 단기선에만)** = 고점에서 시작하면 내려가는 터널만, 저점이면 올라가는 터널만. 장기선에는 이 조건을 쓰지 말 것. 과거 시험에서 수익 우위가 없어 매수가·상태·알림·순위에 쓰지 않는다(화면 문구 유지). `recent` 는 `touch` 를 다 구한 뒤에 계산해 알림 자료와 섞이지 않게 한다.
- 계산·저장은 GitHub Actions `.github/workflows/trend-buy.yml`(월~토 18:17 KST, 예비 21:41. GitHub 예약 실행은 몇 시간씩 늦는 일이 흔하다) → `scripts/trend-buy/build.py`. Vercel cron 이 아니다. 결과는 `/api/cron/trend-buy-ingest` 로 보내고, GitHub 신분 확인서(OIDC, `lib/github-oidc.ts`)로 인증한다 — GitHub 에 Redis 키나 텔레그램 토큰을 넣지 않는다. 실패하면 저장소에 이슈가 열린다.
- 가격 자료(2026-12-29~): 보관함의 보정 일봉. 일요일 이어 붙이기 작업(`price-history.yml` 의 series)이 `scripts/price-history/bars.py` 로 종목별 시·고·저·종 파일(`{시장}_bars/`)과 추세선용 묶음(`bars/base_*`, 목차 `bars/index_*`)을 만든다. 매일 계산은 그 뒤에 거래소 확정 일봉과 야후의 최근 값(잠정)을 잇는다(`scripts/trend-buy/stored.py`). 묶음에 없는 종목만 예전처럼 야후로 계산한다. 캔들과 선은 반드시 같은 자료로 만든다 — 한쪽만 바꾸면 어긋난다. 보관함은 master 에서 도는 작업만 읽는다.
- ⚠ 보관함의 큰 파일은 Vercel 을 지나가게 하지 말 것(2026-12-31). 서버는 몇 시간짜리 주소만 내주고(`op: links/uploads`) GitHub 작업이 보관함과 직접 주고받는다(`scripts/price-history/direct.py`). 12월 27~30일에 이 작업이 11GB 를 써서 Vercel 무료 전송량(월 10GB)을 넘었다. 주소는 비밀이라 기록에 출력하지 않는다. 바꾼 뒤에는 `gh workflow run price-history.yml -f probe=true` 로 시험한다.
- 차트: 창구 `/api/trend-buy/[symbol]/candles` 는 일봉만 보내고, 주봉·월봉은 `lib/candles.ts` 가 일봉을 묶어 만든다(야후의 주봉·월봉은 일봉과 달라 쓰지 않는다). 바꾸면 `npx tsx scripts/verify-candles.ts`. 선 값은 차트·목록·알림 모두 `linesAt`(날짜별 연속값) = `core.at_ms` 하나만 쓴다. 차트 도구 lightweight-charts 는 로고와 출처 문구를 지우지 말 것(사용 조건).
- 텔레그램 알림(`lib/trend-alert.ts`): 목록을 저장한 바로 뒤, 그날 저가가 저점선에 **닿은** 종목을 나라별로 한 통씩 보낸다(2026-12-29 태양님 결정. 5% 근접과 하단선 알림은 없앰). 견주는 선은 그 주가 시작하기 전에 있던 선이다(`core.touch_days`). 종가가 선 위 10% 를 넘게 올랐다 와야 다시 알린다. 내려가는 선은 뺀다. 확정된 날까지의 상태만 기억하고 잠정값은 매번 다시 판단하며, 확정값에서 뒤집히면 정정을 보낸다. 첫 실행은 기억만 한다. 기억은 Redis `trend-buy:touch:state`, 상태는 `trend-buy:alert:status`. 환경변수 `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`(Vercel Production). 규칙을 바꾸면 `npx tsx scripts/verify-trend-alert.ts` 를 돌리고 `backtest.py` 의 touches 도 같이 바꾼다.
- 저장 방식: 상세는 실행마다 새 해시 `trend-buy:detail:{실행번호}` 에 담고, 목록이 오면 `trend-buy:list` 와 `trend-buy:current`(지금 쓰는 해시 이름)를 한 번에 바꾼다. 옛 해시는 이틀 뒤 만료. 이 순서를 깨지 말 것. 있던 칸을 바꾸면 `TREND_BUY_VERSION`(lib/trend-buy.ts)과 `VERSION`(build.py)을 같이 올린다. 끝에 덧붙이기만 하면 올리지 않는다(올리면 새 계산 전까지 화면이 빈다. 옮겨 담은 옛 행에는 새 칸이 없으니 화면이 견뎌야 한다).
- ⚠ 야후 한국 자료는 시장 전체가 멈추거나(거래량 0) 빠진 날(2022-01-03, 2025-09-19)이 있다. 이것을 감자로 오해하면 과거가 잘린다(`core.calm_days`, `KR_MISSING`). 끊겨 보이는 종목은 네이버 수정주가로 잇는다(`core.repair`). 야후로 계산한 종목은 차트도 같은 보정(`cut`, `fix`)을 쓴다.
- 화면의 선은 지금까지의 자료로 그은 것이라 과거에 잘 맞아 보이는 것이 당연하다. 이 말을 화면에서 빼지 말 것. 과거 성적은 그때까지의 자료로만 다시 그은 `backtest.py` 결과(`data/trend-buy/backtest-summary.json`)만 쓴다. 비교 기준은 "산 날과 같은 날짜의 같은 나라 종목"이다. "같은 종목 아무 날"이나 "같은 달 첫날"과 비교하면 가짜 주가에서도 우위가 나온다.
- 저장 없이 시험: `gh workflow run trend-buy.yml --ref <브랜치> -f save=false`. 과거 시험: 거기에 `-f backtest=true`(결과는 기록의 "요약" 줄). 계산 규칙 점검은 `scripts/trend-buy/selftest.py`(매일 갱신 전에도 돈다).
- 종목별 매수 가격이라 `/reports` 와 같은 비밀번호로 막아 둔다(proxy.ts). 일반 공개는 법률 확인 뒤 태양님이 결정한다. 임의로 풀지 말 것.
- 화면 확인용: `TREND_BUY_LOCAL_FILE=결과.json TREND_BUY_LOCAL_BARS=일봉폴더 npm run dev` (build.py --no-save --out 결과.json). Vercel 에서는 무시된다.

---

## 🔁 Git 복구 패턴

잘못된 커밋을 되돌릴 때:
```bash
git reset HEAD~1       # 마지막 커밋 취소 (파일은 유지)
git checkout -- .      # 변경사항 전부 되돌리기
# ⚠️ git push는 하지 말 것
```

untracked 파일(scripts/*.mjs 등)은 위 명령으로 삭제되지 않음. 별도 확인 필요.

---

## ✍️ 글쓰기 스타일 가이드

TockTock에 글(칼럼, 분석, 가이드 등)을 작성할 때 반드시 아래 스타일을 따릅니다.

### 1. 말투
- 존댓말 사용 (~합니다, ~입니다)
- 단, 딱딱하지 않게. "~인 것으로 판단됩니다" (X) → "~라고 볼 수 있습니다" (O)
- 독자에게 말을 거는 느낌: "이렇게 생각해보겠습니다", "한번 살펴보겠습니다"

### 2. 톤
- 친근하고 쉽게, 하지만 가볍지 않게
- 어려운 개념은 반드시 비유나 예시로 설명
- 전문 용어를 쓸 때는 바로 뒤에 쉬운 설명을 붙임
  - 예: "신용융자(증권사에서 돈을 빌려 주식을 사는 것)"
- 독자를 초보자로 가정하되, 무시하는 느낌은 절대 주지 않음

### 3. 문장 스타일
- 한 문장은 짧게 (40자 이내 권장)
- 한 문단은 3~5줄 이내
- 핵심 문장은 **볼드** 처리
- 나열할 때는 불릿(-)이나 번호(1, 2, 3) 사용

### 4. 구조
- 항상 "핵심 요약"을 글 상단에 배치
- 본문은 "왜? → 뭐가? → 그래서?" 순서
- 마무리에는 한 줄 정리 또는 TockTock만의 시사점

### 5. 금지 사항
- "~하겠사옵니다" 같은 과도한 존대 금지
- "ㅋㅋ", "ㅎㅎ", 이모티콘 금지 (이모지는 최소한으로만)
- "필자는", "본 칼럼에서는" 같은 논문체 금지
- 근거 없는 예측 금지 ("반드시 오릅니다" X)

### 6. TockTock 브랜드 표현
- 글의 주체는 항상 "TockTock" 또는 "저희"
- 독자 지표를 언급할 때: "TockTock 빚투 과열지수", "TockTock 성장성 종합점수"
- 데이터 출처는 항상 명시

### 7. 예시 - 같은 내용, 다른 스타일

**나쁜 예 (논문체, 딱딱함):**
"신용융자잔고의 증가는 반대매매 리스크의 확대를 시사하며, 이는 코스닥 시장에서 특히 두드러지는 현상으로 분석된다."

**좋은 예 (TockTock 스타일):**
"빚내서 투자하는 사람이 많아지고 있습니다. 특히 코스닥에서 이런 흐름이 뚜렷한데요. 이게 왜 위험하냐면, 주가가 조금만 떨어져도 증권사가 강제로 주식을 팔아버리는 '반대매매'가 연쇄적으로 터질 수 있기 때문입니다."

### 8. 구조 통일 규칙
- 섹션 제목은 ## 1. ## 2. ## 3. 번호 형식으로 통일
- 어려운 개념이 나오면 반드시 > 인용구로 대화형 예시 추가
  예: > 철수가 채권을 샀다면? → 이렇게 됩니다.
- 비교/정리는 반드시 표(|)로 작성
- 마지막 섹션은 항상 "핵심 한 문장"으로 마무리
  형식: > "요약 문장"

### 9. 카테고리별 톤 차이
- 연준과 금리: 분석적, 결론 먼저, 투자 시사점 포함
- 종목분석: 깊은 분석, 시나리오 제시, 표 적극 활용
- 톡톡 칼럼: 비유 중심, 교양 톤, 핵심 요약 상단 배치

### 10. 투자 관련 글 면책 문구
종목분석/연준과 금리 카테고리 글 마지막에 반드시 추가:
> 이 글은 투자 권유가 아닙니다. 모든 투자 판단은 본인의 책임입니다.
