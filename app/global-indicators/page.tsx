import type { Metadata } from "next";
import { IndicatorsView } from "./indicators-view";

export const metadata: Metadata = {
  title: "글로벌 지표 | TockTock",
  description: "환율, 미국 금리, 원자재, 미국 경제 숫자를 기준일과 함께 한곳에 모았습니다.",
};

export default function GlobalIndicatorsPage() {
  return <IndicatorsView />;
}
