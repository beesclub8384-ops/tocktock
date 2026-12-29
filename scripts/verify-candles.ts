/** 일봉 풀기와 주봉·월봉 묶기 점검: npx tsx scripts/verify-candles.ts [일봉파일.json.gz 정답.json] (네트워크를 쓰지 않는다) */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { decodeBars, futureDates, stillOpen, toFrame, weekNo, type DayRow } from "../lib/candles";

const d = (date: string, o: number | null, h: number, l: number, c: number, v = 1, f: 0 | 1 = 1): DayRow => [date, o, h, l, c, v, f];
const days = [d("2025-12-29", 10, 12, 9, 11), d("2025-12-30", 11, 15, 10, 14), d("2026-01-02", 14, 14, 7, 8), d("2026-01-05", 8, 9, 8, 9, 5, 0)];
const w = toFrame(days, "W");
assert.deepEqual(w.map((b) => [b.from, b.date, b.open, b.high, b.low, b.close, b.volume, b.tentative]), [["2025-12-29", "2026-01-02", 10, 15, 7, 8, 3, false], ["2026-01-05", "2026-01-05", 8, 9, 8, 9, 5, true]], "해를 넘긴 주도 한 봉");
assert.deepEqual(toFrame(days, "M").map((b) => [b.date, b.open, b.high, b.low, b.close]), [["2025-12-30", 10, 15, 9, 14], ["2026-01-05", 14, 14, 7, 9]]);
assert.equal(toFrame(days, "D").length, 4);
assert.equal(weekNo("2026-01-04") + 1, weekNo("2026-01-05"), "월요일에 바뀜");
assert.ok(stillOpen("2026-12-29", "W", "2026-12-29") && !stillOpen("2026-12-24", "W", "2026-12-26") && !stillOpen("2026-12-24", "W", "2026-12-28") && stillOpen("2026-12-29", "M", "2026-12-31") && !stillOpen("2026-12-31", "M", "2027-01-01"));
assert.deepEqual([futureDates("2026-12-29", "W")[0], futureDates("2026-12-29", "M")[0], futureDates("2027-01-01", "D")[0]], ["2027-01-08", "2027-01-31", "2027-01-04"]);
assert.ok((["D", "W", "M"] as const).every((f) => futureDates("2026-12-29", f).every((x, i, a) => x > (a[i - 1] ?? "2026-12-29"))));
// 원본 3일, 셋째 날 액면분할 5:1
const z = decodeBars({ v: 1, s: 1, d: [20000, 1, 3], c: [1000, 50, -840], o: [-10, null, 5], h: [20, 0, 10], l: [30, 5, 0], q: [100, 200, 300], k: [[0, 0.2], [2, 1]], u: [[0, 1]] });
assert.deepEqual(z, [["2024-10-04", 198, 204, 194, 200, 500, 1], ["2024-10-05", null, 210, 209, 210, 1000, 1], ["2024-10-08", 215, 220, 210, 210, 300, 1]]);
assert.equal(decodeBars({ v: 1, s: 1, d: [20000], c: [1000], o: [0], h: [0], l: [0], q: [10], k: [[0, 1]], u: [[0, 1]] }, 0.5)[0][4], 500);
if (process.argv[3]) {
  const got = decodeBars(JSON.parse(gunzipSync(readFileSync(process.argv[2])).toString("utf-8")));
  const want = JSON.parse(readFileSync(process.argv[3], "utf-8")) as Record<"D" | "W" | "M", [string, number | null, number, number, number, number][]>;
  for (const f of ["D", "W", "M"] as const) {
    const a = toFrame(got, f);
    assert.equal(a.length, want[f].length, `${f} 봉 수`);
    a.forEach((b, i) => [b.open, b.high, b.low, b.close].forEach((v, k) => { const x = want[f][i][k + 1] as number | null; assert.ok(b.date === want[f][i][0] && (v === null ? x === null : Math.abs(v / x! - 1) < 1e-6), `${f} ${b.date} ${v} ${x}`); }));
    console.log(f, a.length, "봉 모두 같음");
  }
}
console.log("모두 통과");
