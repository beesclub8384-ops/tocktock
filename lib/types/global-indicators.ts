/** 글로벌 지표 API 응답 (2026-12-27 전면 정비) */

export interface LiveIndicatorData {
  id: string;
  /** 못 받았으면 null (화면은 lastGood 을 날짜와 함께 보여 준다) */
  value: number | null;
  /** 비교 대상과의 차이. 비교 자료가 없으면 null — 0(변동 없음)과 다르다 */
  change: number | null;
  /** 차이(%) — 금리·물가처럼 값 자체가 %인 지표는 null */
  changePct: number | null;
  /** 자료 기준일 YYYY-MM-DD (시세는 현지 날짜, 월간은 그달 1일, 분기는 그 분기 첫날) */
  date: string | null;
  /** 시세 시각(ISO) — 시세 지표만 */
  time?: string;
  /** 다음 발표가 나왔을 만큼 오래된 자료 */
  stale?: boolean;
  /** 손으로 확인해 넣은 값 */
  manual?: boolean;
  lastGood?: LastGoodValue;
}

export interface LastGoodValue {
  value: number;
  date: string | null;
  change?: number | null;
  /** 받은 날짜(KST) */
  receivedOn: string;
}

export interface GlobalIndicatorsResponse {
  data: LiveIndicatorData[];
  /** "origin" = 원출처(연준 이사회·BLS·BEA), "fred" = FRED 경유 */
  dataSource: "origin" | "fred";
  fetchedAt: string;
}
