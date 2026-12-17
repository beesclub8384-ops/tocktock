"""보통주(코스피·코스닥) 판별 — docs/predict/00b 의 방법.

- 시장구분이 KOSPI 또는 KOSDAQ (KONEX 제외)
- 단축코드 끝자리가 0 (0이 아니면 우선주 등)
- ISIN 이 KR 로 시작 (아니면 외국 기업)
- 이름에 스팩·리츠·REIT·인프라가 들어가면 제외 (이름 판별이라 오판 가능 — suspect_name_matches 로 센다)
"""
import re

import pandas as pd

EXCLUDE_NAME = re.compile(r"스팩|리츠|REIT|인프라", re.IGNORECASE)
# 오판 의심: 이름에 '스팩'/'리츠'가 들어가지만 흔한 모양(…스팩N호, …N호스팩, …리츠 로 끝남)이 아닌 것
SPAC_TYPICAL = re.compile(r"(스팩\d*호?$)|(\d+호스팩$)|(스팩\d+호$)|(^.*스팩$)")
REIT_TYPICAL = re.compile(r"(리츠\d*$)|(REIT)|(리츠\s*\S*$)", re.IGNORECASE)


def common_mask(df: pd.DataFrame) -> pd.Series:
    return (
        df["mrktCtg"].isin(["KOSPI", "KOSDAQ"])
        & df["srtnCd"].str.endswith("0")
        & df["isinCd"].str.startswith("KR")
        & ~df["itmsNm"].str.contains(EXCLUDE_NAME)
    )


def suspect_name_matches(df: pd.DataFrame) -> dict:
    """이름 때문에 빠졌지만 스팩·리츠가 아닐 수도 있는 종목(코드 기준)."""
    base = df["mrktCtg"].isin(["KOSPI", "KOSDAQ"]) & df["srtnCd"].str.endswith("0") & df["isinCd"].str.startswith("KR")
    names = df.loc[base, ["srtnCd", "itmsNm"]].drop_duplicates()
    spac = names[names["itmsNm"].str.contains("스팩")]
    reit = names[names["itmsNm"].str.contains("리츠|REIT", case=False)]
    infra = names[names["itmsNm"].str.contains("인프라")]
    spac_odd = spac[~spac["itmsNm"].str.contains(r"스팩\s*\d*호?$|\d+호\s*스팩$|스팩$|스팩제?\d+호", regex=True)]
    reit_odd = reit[~reit["itmsNm"].str.contains(r"리츠\s*$|리츠\d*호?$|REIT", regex=True, case=False)]
    return {
        "spac_codes": int(spac["srtnCd"].nunique()),
        "spac_odd": sorted(set(spac_odd["srtnCd"] + " " + spac_odd["itmsNm"])),
        "reit_codes": int(reit["srtnCd"].nunique()),
        "reit_odd": sorted(set(reit_odd["srtnCd"] + " " + reit_odd["itmsNm"])),
        "infra_codes": sorted(set(infra["srtnCd"] + " " + infra["itmsNm"])),
    }
