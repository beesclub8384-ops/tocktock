# 수리 기록: 빚투 과열지수가 전부 0으로 보이던 문제 (2026-12-17)

## 무엇이 고장이었나

- `lib/fetch-market-index.ts`가 부르던 공공데이터포털 옛 주소가 응답하지 않습니다.
  - 주소: `apis.data.go.kr/1160100/service/GetMarketIndexInfoService/getStockMarketIndex`
  - 응답: HTTP 400, `NO_OPENAPI_SERVICE_ERROR`(코드 12, "해당 오픈API 서비스가 없거나 폐기됨")
- 그래서 `/api/credit-overheat`가 시가총액 계산에 실패했습니다. 실패하면 "지수 종가 근사" 계산으로 넘어가는데, 이 계산은 모든 날짜에서 0을 냅니다.
- 2026-12-17 19시 무렵 운영 사이트 `/api/credit-overheat` 응답:
  - `source: "indexClose"`
  - 6,343일 전부 `index: 0`, 현재값 0, 상태 "safe"
  - 즉 /credit 화면의 빚투 과열지수가 **전 기간 0, "안전"으로 보이고 있었습니다.** 에러 없이 틀린 값이 나온 무음 실패입니다.

## 언제부터였나

**확인 못함.**
- 이 화면은 Redis에 저장하지 않고, 요청 때마다 공공데이터포털을 부릅니다(1시간 캐시). 그래서 "마지막 정상 날짜"가 남는 저장소가 없습니다.
- Vercel 로그는 Hobby 플랜에서 1시간만 남습니다.
- 확인된 것은 이것뿐입니다: 2026-12-17 오후에 옛 주소가 코드 12를 냈습니다.

## 같은 계열 주소 점검 (2026-12-17 실제 호출)

| 주소 | 쓰는 곳 | 결과 |
|---|---|---|
| `/service/GetMarketIndexInfoService/getStockMarketIndex` | `lib/fetch-market-index.ts`, `scripts/analyze-overheat-vs-kospi.mjs` | **고장**(코드 12) → 고침 |
| `/service/GetKofiaStatisticsInfoService/getGrantingOfCreditBalanceInfo` | `lib/fetch-credit-balance.ts`, 같은 스크립트 | 정상(최신 2026-12-15) → 그대로 둠 |
| `/service/GetKofiaStatisticsInfoService/getSecuritiesMarketTotalCapitalInfo` | `lib/fetch-credit-balance.ts`(개미 동향) | 정상(최신 2026-12-15) → 그대로 둠 |

## 고친 것

- 주소를 공식 활용가이드(data.go.kr/data/15094807)의 현재 주소로 바꿨습니다.
  - 새 주소: `apis.data.go.kr/1160100/GetMarketIndexInfoService_V3/getStockMarketIndex_V3`
- 응답 칸 대조:
  - `basDt`, `idxNm`, `lstgMrktTotAmt`(지수에 포함된 종목의 시가총액)의 이름은 그대로입니다.
  - 단위도 원 그대로입니다. 예: 2026-12-16 코스피 4,132,647,095,456,760원 = 4,132.6조원.
- 고친 함수를 직접 불러 확인했습니다.
  - 코스피·코스닥 각 1,708일, 2020-01-02 ~ 2026-12-16을 돌려줍니다.
  - 이 값으로 계산한 2026-12-15 과열지수는 0.560%입니다(신용융자 253,944억원 ÷ 시가총액).
- `scripts/analyze-overheat-vs-kospi.mjs`(분석 스크립트)의 같은 주소도 바꿨습니다.

## 빠진 날짜가 채워지는가

- 채워집니다. 이 API 라우트는 매번 2020-01-01부터 전체를 다시 받아 계산합니다. 저장해 둔 값을 이어 붙이는 구조가 아닙니다.
- 배포 뒤 첫 요청 때, 또는 `/api/cron/refresh-credit`(평일 01:00 UTC)이 캐시를 비운 뒤 전 기간이 다시 계산됩니다.
- 로컬에서 운영 Redis에는 아무것도 쓰지 않았습니다.

## 이번에 고치지 않은 것 (따로 확인 필요)

1. **"지수 종가 근사" 계산이 항상 0을 냅니다.**
   - `app/api/credit-overheat/route.ts`의 buildFromIndexClose입니다.
   - 융자잔고(억원) ÷ (지수 합 × 15,390,000) × 100을 소수 셋째 자리에서 반올림하면 0이 됩니다.
   - 시가총액 API가 다시 실패하면 같은 일이 생깁니다. 이 계산을 고치거나, 실패 시 0 대신 오류를 보여 주는 것이 좋겠습니다.
2. **신용융자 2021-11-09 ~ 2022-01-12가 빠집니다.**
   - 세 라우트가 `beginBasDt=20211101, numOfRows=1200`으로 부르는데, 그 기간 전체 건수는 1,247건입니다.
   - 응답은 최근 1,200건(2022-01-13 ~)만 오고, 과거 CSV는 2021-11-08에서 끝납니다.
   - 주소 문제와 별개라 이번에는 건드리지 않았습니다.

## NEXT_PUBLIC_ANTHROPIC_API_KEY

- 코드(`app`, `components`, `lib`, `scripts` 등)에서 이 이름을 쓰는 곳: 없음. CLAUDE.md의 "폐기했다" 문장뿐입니다.
- 로컬 빌드 결과물 `.next`(파일 2,908개, cache 제외)에서 이 값을 검색: 0건. Next.js는 코드에서 쓰는 `NEXT_PUBLIC_` 변수만 번들에 넣으므로, 쓰지 않는 이상 들어가지 않습니다.
- `.env.vercel.local`(Vercel에서 받은 목록)에는 이 이름이 없습니다.
- `.env.local`의 줄은 지시대로 지우지 않았습니다. 쓰는 곳이 없으니 지워도 됩니다.
