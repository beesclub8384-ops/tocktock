/**
 * 순환매 점검 계산(lib/rotation-core.ts) 검증.
 *
 *   node scripts/verify-rotation.mjs
 *
 * 1) 2026-11-26 기준 자료(scripts/fixtures/rotation-2026-11-26.json)를 넣어,
 *    파이썬으로 따로 계산해 둔 기대값(…expected.json)과 전부 대조한다.
 *    기대값에는 가로 PDF 에 인쇄된 숫자(소수 첫째 자리)도 들어 있다.
 * 2) 일별 자료 → 월말·최근 거래일 표 변환(toCoreInput)을 작은 가짜 자료로 확인한다.
 * 3) 네이버 응답 해석, 장 마감 시각 판단(15:40 KST), 두 출처 대조 규칙을 확인한다.
 * 4) 출발선부터의 긴 흐름(buildSinceChart)을 실제 코스피·코스닥 일별 종가(2024-09~2025-02)에 돌려,
 *    파이썬으로 따로 계산한 기대값(index-daily-…expected.json)과 대조한다.
 *
 * 5) 2026-12-27 감사에서 나온 약점: 늦게 들어온 자료, 대조 규칙의 빈틈, 저장 규칙, 갱신 멈춤 판단, 3개월·1년 최고.
 *
 * Node 22.18 이상(타입 제거 기본 지원)에서 .ts 를 바로 읽는다.
 * 외부 접속·Redis 를 쓰지 않는다. 실패하면 종료 코드 1.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSinceChart, closedThrough, computeExtras, computeRotation, crossCheck, impossibleJumps, kstDate, missedRuns, missingDays, monthsBefore, parseSiseJson, shouldReplace, toCoreInput, weekFinished, weekKey } from "../lib/rotation-core.ts";

const here = dirname(fileURLToPath(import.meta.url));
const load = (f) => JSON.parse(readFileSync(join(here, "fixtures", f), "utf8"));
const fx = load("rotation-2026-11-26.json");
const ex = load("rotation-2026-11-26.expected.json");

let checks = 0;
const fails = [];
const near = (a, b, tol) => (a === null || b === null ? a === b : Math.abs(a - b) <= tol);
function eq(name, got, want, tol = 1e-9) {
  checks += 1;
  const ok = typeof want === "number" || want === null ? near(got ?? null, want, tol) : got === want;
  if (!ok) fails.push(`${name}: 계산 ${got} ≠ 기대 ${want}`);
}

const res = computeRotation(fx, fx.options);
const row = (k) => res.rows.find((r) => r.key === k);

// ── 1) 파이썬 독립 계산과 대조 ──
eq("asOf", res.asOf, ex.asOf);
eq("windowBase", res.windowBase, ex.windowBase);
eq("주 수", res.weeks.length, ex.weekEnds.length);
res.weeks.forEach((w, j) => {
  eq(`주 ${j} 끝`, w.end, ex.weekEnds[j]);
  eq(`주 ${j} 거래일 수`, w.tradingDays, ex.weekDays[j]);
  eq(`주 ${j} 반도체 하락`, w.baseDown, ex.baseDown[j]);
});
eq("반도체 하락 주 수", res.baseDownWeeks, ex.baseDownWeeks);
eq("반도체 고점 월", res.months[res.basePeakIdx], ex.basePeakMonth);
for (const [k, e] of Object.entries(ex.rows)) {
  const r = row(k);
  eq(`${k} 월간 개수`, r.monthlyRet.length, e.monthlyRet.length);
  e.monthlyRet.forEach((v, i) => eq(`${k} 월간[${i}]`, r.monthlyRet[i], v));
  eq(`${k} 고점 인덱스`, r.peakIdx, e.peakIdx);
  for (const f of ["fromPeak", "preBasePeak", "sinceBasePeak", "cum8w", "mtd"]) eq(`${k} ${f}`, r[f], e[f]);
  e.weekly.forEach((v, i) => eq(`${k} 주간[${i}]`, r.weekly[i], v));
  eq(`${k} 반도체 하락 주에 오른 횟수`, r.upsOnBaseDown, e.upsOnBaseDown);
}
for (const [k, e] of Object.entries(ex.verdicts)) {
  const v = res.verdicts.find((x) => x.key === k);
  for (const f of ["q1", "q2", "q3", "overall", "streak", "leadTargetRet", "leadBaseRet"]) eq(`판정 ${k} ${f}`, v[f], e[f]);
}
eq("오른 곳 개수", res.risers.length, ex.risers.length);
ex.risers.forEach(([k, c], i) => {
  eq(`오른 곳 ${i} 이름`, res.risers[i]?.key, k);
  eq(`오른 곳 ${i} 누적`, res.risers[i]?.cum8w, c);
});

// ── PDF 에 인쇄된 값과 대조 (소수 첫째 자리 반올림 오차 0.05) ──
const p = ex.pdf;
for (const [k, m] of Object.entries(p.peakMonth)) eq(`PDF 고점 월 ${k}`, res.months[row(k).peakIdx], m);
for (const f of ["fromPeak", "preBasePeak", "mtd"]) for (const [k, v] of Object.entries(p[f])) eq(`PDF ${f} ${k}`, row(k)[f], v, 0.0501);
for (const [k, v] of Object.entries(p.weeklyLast)) eq(`PDF 마지막 주 ${k}`, row(k).weekly.at(-1), v, 0.0501);
for (const [k, v] of Object.entries(p.ups)) eq(`PDF 오른 주 수 ${k}`, row(k).upsOnBaseDown, v);
eq("PDF 반도체 하락 주 수", res.baseDownWeeks, p.baseDownWeeks);

// 차트 자료: 첫 값 100, 길이
const c12 = res.chart12m.series.find((s) => s.key === "반도체");
eq("12개월 차트 길이", res.chart12m.labels.length, 12);
eq("12개월 차트 첫 값", c12.values[0], 100);
eq("12개월 차트 끝 값", c12.values.at(-1), (81200 / 61300) * 100);
const c8 = res.chart8w.series.find((s) => s.key === "조선");
eq("8주 차트 첫 날", res.chart8w.labels[0], ex.windowBase);
eq("8주 차트 첫 값", c8.values[0], 100);
eq("8주 차트 끝 값", c8.values.at(-1), 100 + ex.rows["조선"].cum8w);

// ── 2) 일별 → 표 변환 ──
eq("주 키(목)", weekKey("2026-11-26"), "2026-11-23");
eq("주 키(월)", weekKey("2026-11-23"), "2026-11-23");
eq("주 키(일)", weekKey("2026-11-29"), "2026-11-23");
eq("주 키(해 넘김)", weekKey("2027-01-01"), "2026-12-28");
const cal = ["2026-08-28", "2026-08-31", "2026-09-01", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02", "2026-10-05"];
const series = {
  K: cal.map((d, i) => ({ date: d, close: 100 + i })),
  // A: 9월 1일 상장, 9월 30일 거래 없음(전날 값 유지), 10월 5일 값은 기준일 뒤라 버려야 함
  A: [
    { date: "2026-09-01", close: 10 },
    { date: "2026-09-29", close: 12 },
    { date: "2026-10-01", close: 13 },
    { date: "2026-10-02", close: 14 },
    { date: "2026-10-05", close: 99 },
  ],
};
const ci = toCoreInput(series, "K", "2026-10-02");
eq("변환 월 목록", ci.months.join(","), "2026-08,2026-09,2026-10");
eq("변환 K 월말", ci.monthEnd.K.join(","), "101,104,106");
eq("변환 A 8월(상장 전)", ci.monthEnd.A[0], null);
eq("변환 A 9월(전날 값 유지)", ci.monthEnd.A[1], 12);
eq("변환 A 10월(기준일까지)", ci.monthEnd.A[2], 14);
eq("변환 마지막 거래일", ci.days.at(-1), "2026-10-02");
eq("변환 A 일별", ci.recent.A.join(","), ",,10,12,12,13,14");
let threw = false;
try {
  toCoreInput(series, "K", "2026-10-03");
} catch {
  threw = true;
}
eq("기준일에 코스피 종가가 없으면 오류", threw, true);

// ── 3) 수집 쪽 도우미: 네이버 응답 해석, 장 마감 시각, 출처 대조 ──
const sise = `[['날짜', '시가', '고가', '저가', '종가', '거래량', '외국인소진율'],
["20261125", 80100, 81900, 79800, 80435, 1234567, 12.3],
["20261126", 80500, 82000, 80200, 81200, 1111111, 12.4],

["20261126", 80500, 82000, 80200, 81200, 1111111, 12.4],
["20261124", 88000, 89000, 87000, 88650, 999, 0],
["bad", 1, 1, 1, 1, 1, 0],
["20261123", 1, 1, 1, 0, 1, 0]
]`;
const parsed = parseSiseJson(sise);
eq("siseJson 행 수(중복·잘못된 행 제거)", parsed.length, 3);
eq("siseJson 정렬·날짜 형식", parsed.map((p) => p.date).join(","), "2026-11-24,2026-11-25,2026-11-26");
eq("siseJson 종가", parsed.at(-1).close, 81200);
eq("siseJson 지수(소수)", parseSiseJson(`[['날짜','시가','고가','저가','종가','거래량'],["20261126", 4700.1, 4720.5, 4690.2, 4711.21, 1]]`)[0].close, 4711.21);

// 2026-11-27 은 금요일. KST = UTC+9
const kst = (s) => new Date(`${s}+09:00`);
eq("KST 날짜", kstDate(new Date("2026-11-26T15:30:00Z")), "2026-11-27");
eq("금 09:00 → 목까지", closedThrough(kst("2026-11-27T09:00:00")), "2026-11-26");
eq("금 15:39 → 목까지", closedThrough(kst("2026-11-27T15:39:00")), "2026-11-26");
eq("금 15:40 → 금까지", closedThrough(kst("2026-11-27T15:40:00")), "2026-11-27");
eq("금 16:30(cron) → 금까지", closedThrough(kst("2026-11-27T16:30:00")), "2026-11-27");
eq("토 10:00 → 토(자료 없음, 자연히 금)", closedThrough(kst("2026-11-28T10:00:00")), "2026-11-28");
eq("월 00:10 → 일(자료 없음, 자연히 금)", closedThrough(kst("2026-11-30T00:10:00")), "2026-11-29");

const mk = (n, f) => Array.from({ length: n }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, "0")}`, close: f(i) }));
// 0.1% 이내(반올림 차이)는 일치, 넘으면 불일치
const same = crossCheck(mk(25, (i) => 1000 + i), mk(25, (i) => (1000 + i) * 1.0009), "2026-10-20");
eq("대조: 같으면 일치", same.status, "일치");
eq("대조: 비교한 날 수", same.compared, 25);
const diff = crossCheck(mk(25, (i) => 1000 + i), mk(25, (i) => (i === 3 || i === 22 ? (1000 + i) * 1.0011 : 1000 + i)), "2026-10-20");
eq("대조: 하루만 0.11% 다르면 조정 차이", diff.status, "조정 차이");
eq("대조: 수준이 다른 날 수", diff.mismatched, 2);
eq("대조: 등락이 다른 날 수", diff.returnMismatched, 0);
// 분배금 조정: 기준일(10/10) 전 값이 모두 0.5% 낮다 → 수준은 다르지만 등락은 기준일 하루만 0.5%p 차이
const adj = crossCheck(mk(25, (i) => 1000 + i), mk(25, (i) => (i < 9 ? (1000 + i) * 0.995 : 1000 + i)), "2026-10-20");
eq("대조: 분배금 조정 차이", adj.status, "조정 차이");
eq("대조: 분배금 조정 최대 차이", adj.maxDiffPct, 0.5025125628140703, 1e-9);
// 하루 가격이 3% 틀림 → 그날과 다음 날 등락이 둘 다 어긋난다
const bad = crossCheck(mk(25, (i) => 1000 + i), mk(25, (i) => (i === 21 ? (1000 + i) * 1.03 : 1000 + i)), "2026-10-20");
eq("대조: 가격이 틀린 날 → 불일치", bad.status, "불일치");
eq("대조: 등락이 다른 날 수", bad.returnMismatched, 2);
eq("대조: 최근 구간에서 등락이 다른 날 수", bad.recentMismatched, 2);
// 한쪽에만 있는 날은 건너뛰고 연결을 끊는다(이틀치 등락을 하루로 비교하지 않게)
const gapB = mk(25, (i) => 1000 + i).filter((_, i) => i !== 10);
const gapA = mk(25, (i) => (i === 10 ? 2000 : 1000 + i));
eq("대조: 한쪽에만 있는 날 건너뜀", crossCheck(gapA, gapB, "2026-10-20").status, "일치");
eq("대조: 겹치는 날이 적으면 판단 안 함", crossCheck(mk(10, (i) => i + 1), mk(10, (i) => i + 1), "2026-10-01").status, "대조 못 함");
eq("대조: 한쪽이 비면 판단 안 함", crossCheck(mk(25, (i) => i + 1), [], "2026-10-01").status, "대조 못 함");

// ── 4) 출발선부터의 긴 흐름 ──
const ix = load("index-daily-2024-09_2025-02.json");
const ixe = load("index-daily-2024-09_2025-02.expected.json");
const dropped = new Set(ixe.gappyDropped);
const sinceSeries = {
  kospi: ix.kospi,
  kosdaq: ix.kosdaq,
  // 거래일 몇 개가 빠진 시리즈(출발선 당일 포함) — 앞 종가로 채워야 한다
  gappy: ix.kosdaq.filter((p) => !dropped.has(p.date)),
  // 출발선 뒤에 시작하는 시리즈 — 전부 null 이어야 한다
  late: ix.kosdaq.filter((p) => p.date >= ixe.lateFrom),
};
const sc = buildSinceChart(sinceSeries, "kospi", ixe.base, ixe.asOf, ["kospi", "kosdaq", "gappy", "late"]);
eq("긴 흐름 출발선", sc.base, ixe.base);
eq("긴 흐름 점 개수", sc.labels.length, ixe.labels.length);
ixe.labels.forEach((d, i) => eq(`긴 흐름 날짜[${i}]`, sc.labels[i], d));
eq("긴 흐름 마지막 점 = 기준일", sc.labels.at(-1), ixe.asOf);
for (const k of ["kospi", "kosdaq", "gappy", "late"]) {
  const got = sc.series.find((x) => x.key === k).values;
  eq(`긴 흐름 ${k} 길이`, got.length, ixe.labels.length);
  // 소수 둘째 자리 반올림 방식 차이(파이썬·자바스크립트)만큼 허용
  ixe[k].forEach((v, i) => eq(`긴 흐름 ${k}[${i}]`, got[i], v, 0.0051));
}
eq("긴 흐름 첫 값 100", sc.series[0].values[0], 100);
// 손으로 확인: 2025-01-31 코스피 2517.37 / 2024-10-31 2556.15 = 98.48
eq("긴 흐름 코스피 2025-01-31", sc.series[0].values[sc.labels.indexOf("2025-01-31")], 98.48, 0.0051);
// 기준일을 주 중간(2025-02-26 수)으로 당기면 마지막 점이 그날이고, 그 뒤 값은 쓰지 않는다
const mid = buildSinceChart(sinceSeries, "kospi", ixe.base, "2025-02-26", ["kospi"]);
eq("긴 흐름 주 중간 기준일", mid.labels.at(-1), "2025-02-26");
eq("긴 흐름 주 중간 값", mid.series[0].values.at(-1), (2641.09 / 2556.15) * 100, 0.0051);
// 출발선이 휴일이면 그 전 마지막 거래일(2024-10-03 개천절 → 10-02)
eq("긴 흐름 휴일 출발선", buildSinceChart(sinceSeries, "kospi", "2024-10-03", ixe.asOf, ["kospi"]).base, "2024-10-02");
// 자료가 출발선까지 닿지 않으면 엉뚱한 날을 0% 로 삼지 않는다
const short = buildSinceChart({ kospi: ix.kospi.filter((p) => p.date >= "2024-11-04") }, "kospi", ixe.base, ixe.asOf, ["kospi"]);
eq("긴 흐름 자료 부족 → 출발선 없음", short.base, null);
eq("긴 흐름 자료 부족 → 점 없음", short.labels.length, 0);

// ── 5) 2026-12-27 감사 보강 ──
// 평일만 있는 가짜 달력
const biz = (from, n) => {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); out.length < n; t += 86400000) {
    const w = new Date(t).getUTCDay();
    if (w !== 0 && w !== 6) out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
};
const bd = biz("2023-01-02", 1000); // 약 46개월
const pts = (f) => bd.map((date, i) => ({ date, close: f(i) }));
const end = bd.at(-1);
const K = pts((i) => 1000 + i);
const S = pts((i) => (i < 900 ? 100 + i : 1000 - (i - 899)));
// 늦게 들어온 자료는 0% 가 아니라 빈칸
const late3 = S.slice(0, -3);
const li = toCoreInput({ K, S, late3 }, "K", end);
eq("보이는 달 수", li.months.length, 36);
eq("최근 거래일 수", li.days.length, 60);
eq("늦은 자료: 마지막 날 빈칸", li.recent.late3.at(-1), null);
eq("늦은 자료: 있는 날은 그대로", li.recent.late3.at(-4), S.at(-4).close);
eq("늦은 자료: 이번 달 빈칸", li.monthEnd.late3.at(-1), null);
const lr = computeRotation(li, { baseKey: "S", marketKey: "K", targetKeys: ["late3"], indexKeys: ["K"], order: ["K", "S", "late3"] });
const lrow = lr.rows.find((r) => r.key === "late3");
eq("늦은 자료: 이번 주 빈칸", lrow.weekly.at(-1), null);
eq("늦은 자료: 8주 빈칸", lrow.cum8w, null);
eq("늦은 자료: 이번 달 등락 빈칸", lrow.mtd, null);
eq("오른 곳에 지수 제외", lr.risers.some((r) => r.key === "K"), false);
eq("주 8개", lr.weeks.length, 8);
const ls = buildSinceChart({ K, late3 }, "K", bd[500], end, ["K", "late3"]);
eq("늦은 자료: 긴 흐름 마지막 점 빈칸", ls.series[1].values.at(-1), null);
// 판정 경계 (직접 만든 월말·일별 표)
const mini = (tMonth, tDay) => {
  const days = biz("2026-01-05", 45);
  return computeRotation(
    { months: ["2026-01", "2026-02", "2026-03"], monthEnd: { K: [1, 1, 1], B: [1, 3, 2], T: tMonth }, days, recent: { K: days.map(() => 1), B: days.map(() => 1), T: days.map(tDay) } },
    { baseKey: "B", marketKey: "K", targetKeys: ["T"], indexKeys: ["K"], order: ["K", "B", "T"] }
  );
};
eq("고점이 같은 달", mini([1, 3, 2], () => 1).verdicts[0].q1, "같은 달");
eq("같은 값의 고점은 앞선 달", mini([3, 3, 2], () => 1).rows[2].peakIdx, 0);
eq("8주 0% 는 올랐다고 하지 않음", mini([1, 3, 2], () => 1).verdicts[0].q2, "아니오");
eq("0% 는 오른 곳이 아님", mini([1, 3, 2], () => 1).risers.length, 0);
eq("두 주 연속이면 예", mini([1, 3, 2], (_, i) => (i < 35 ? 1 : i < 40 ? 1.1 : 1.2)).verdicts[0].q3, "예");
eq("한 주면 아직 짧음", mini([1, 3, 2], (_, i) => (i < 40 ? 1 : 1.1)).verdicts[0].q3, "아직 짧음");
// 대조 규칙의 빈틈
const A25 = mk(25, (i) => 1000 + i);
const noDay10 = (f) => mk(25, f).filter((_, i) => i !== 10);
const split = crossCheck(A25, noDay10((i) => (i < 10 ? (1000 + i) * 2 : 1000 + i)), "2026-10-20");
eq("대조: 빈 날 뒤에 숨은 분할", split.status, "불일치");
const drift = crossCheck(A25, mk(25, (i) => (1000 + i) * Math.pow(1.009, i)), "2026-10-20");
eq("대조: 조금씩 쌓인 차이", drift.status, "불일치");
eq("대조: 등락 2%p 차이", crossCheck(A25, mk(25, (i) => (i === 24 ? (1000 + i) * 1.012 : 1000 + i)), "2026-10-20").status, "불일치");
eq("대조: 마지막 날 있음", crossCheck(A25, A25, "2026-10-20").lastChecked, true);
eq("대조: 마지막 날 없음", crossCheck(A25, A25.slice(0, -1), "2026-10-20").lastChecked, false);
eq("빠진 거래일", missingDays(bd, K.filter((_, i) => i !== 980 && i !== 100), bd[950]).join(), bd[980]);
eq("빠진 거래일: 상장 전·마지막 날 뒤는 세지 않음", missingDays(bd, K.slice(960, 990), bd[950]).length, 0);
eq("가격제한폭 초과", impossibleJumps([{ date: "a", close: 100 }, { date: "b", close: 130 }, { date: "c", close: 65 }]).join(), "c");
// 저장 규칙
const st = (asOf, problems) => ({ asOf, problems });
eq("저장: 처음", shouldReplace(null, st("2026-12-24", 9)), true);
eq("저장: 뒤로 가면 거부", shouldReplace(st("2026-12-24", 0), st("2026-12-22", 0)), false);
eq("저장: 같은 날 나빠지면 거부", shouldReplace(st("2026-12-24", 0), st("2026-12-24", 3)), false);
eq("저장: 같은 날 같거나 나으면 허용", shouldReplace(st("2026-12-24", 3), st("2026-12-24", 3)), true);
eq("저장: 새 날짜면 허용", shouldReplace(st("2026-12-24", 0), st("2026-12-28", 3)), true);
// 주가 끝났나 (12/25 금요일은 휴장)
eq("목요일 저녁: 진행 중", weekFinished("2026-12-24", "2026-12-24"), false);
eq("휴장인 금요일 저녁: 끝남", weekFinished("2026-12-24", "2026-12-25"), true);
// 갱신 멈춤
eq("멈춤: 금 저녁 수집 → 월 16:00", missedRuns(kst("2026-12-25T17:12:00"), kst("2026-12-28T16:00:00")), 0);
eq("멈춤: 금 저녁 수집 → 월 18:00", missedRuns(kst("2026-12-25T17:12:00"), kst("2026-12-28T18:00:00")), 1);
eq("멈춤: 금 저녁 수집 → 화 18:00", missedRuns(kst("2026-12-25T17:12:00"), kst("2026-12-29T18:00:00")), 2);
eq("멈춤: 낮에 수집 → 그날 18:00", missedRuns(kst("2026-12-28T10:00:00"), kst("2026-12-28T18:00:00")), 1);
// 3개월·1년 최고
eq("3개월 전 말일", monthsBefore("2026-05-31", 3), "2026-02-28");
eq("3개월 전 해 넘김", monthsBefore("2027-01-04", 3), "2026-10-04");
eq("12개월 전", monthsBefore("2026-12-24", 12), "2025-12-24");
const xt = computeExtras({ K, S, late3, fresh: S.slice(-100) }, "K", end);
const b3 = bd.filter((d) => d <= monthsBefore(end, 3)).at(-1);
eq("3개월 시작일", xt.base3m, b3);
eq("3개월 등락", xt.byKey.K.ret3m, (K.at(-1).close / K[bd.indexOf(b3)].close - 1) * 100);
eq("1년 최고일", xt.byKey.S.peakDate, bd[899]);
eq("1년 최고 대비", xt.byKey.S.fromPeak, (S.at(-1).close / S[899].close - 1) * 100);
eq("상장 1년 미만은 최고 없음", xt.byKey.fresh.peakDate, null);
eq("늦은 자료는 3개월 없음", xt.byKey.late3.ret3m, null);

if (fails.length) {
  console.error(`실패 ${fails.length}건 / 확인 ${checks}건`);
  for (const f of fails.slice(0, 40)) console.error(" - " + f);
  process.exit(1);
}
console.log(`통과: ${checks}건 모두 일치 (기준일 ${res.asOf}, 8주 기준점 ${res.windowBase})`);
