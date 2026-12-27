# 추세선 매수가 — 이어서 할 일 (2026-12-27 16:07 중단 지점)

브랜치: `feat/trend-buy` (master 에는 아직 아무것도 반영하지 않음)

## 된 것
- 계산 규칙 `scripts/trend-buy/core.py`, 매일 갱신 `build.py`, 과거 시험 `backtest.py`
- 자동 실행 `.github/workflows/trend-buy.yml` (아직 한 번도 돌리지 않음)
- 화면 `/trend-buy`, `/trend-buy/[symbol]`, 가격 API, 메뉴, 비밀번호 잠금(`proxy.ts`, 로그인 뒤 `?next=` 복귀)
- 타입 검사·빌드 통과. 가격 3,012종목으로 전체 계산 1회 성공(매수선 1,474개: 한국 993, 미국 481)

## 남은 것 (순서대로)
1. 화면을 휴대폰·PC 크기로 열어 확인하고 고치기
2. 계산 검증 담당 결과 받기(중단됨 → 다시 시작). 지적 사항 반영
3. `data/trend-buy/backtest-summary.json` 의 headline·note 는 임시 문구 → 검증 뒤 확정
4. 코드·화면 검증 담당 붙이기
5. 워크플로 첫 실행(Redis 저장, 네이버 대조 확인) → 미리보기 확인 → master 반영 → 실제 사이트 확인
6. CLAUDE.md 의 페이지·자동 실행 목록에 추가, 이 파일 삭제

## 정한 것
- 종목별 매수 가격이라 일반 공개는 사람이 결정한다. 그전까지 `/reports` 와 같은 비밀번호로 막는다.
- 규칙은 과거 시험 결과를 보고 바꾸지 않는다.
