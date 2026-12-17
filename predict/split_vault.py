"""원자료(날짜별 gzip JSON)를 개발 구간·금고 구간 파일로 나눠 저장한다.

실행: predict/.venv/Scripts/python -m predict.split_vault
- 개발: 2020-01-02 ~ 2025-12-31 → data/predict/dev_prices.parquet
- 금고: 2026-01-01 ~ 2026-12-16 → data/predict/vault_prices.parquet
- 금고 쪽은 날짜 수와 줄 수만 출력한다(그 밖의 통계 금지).
단위: 가격(clpr, vs, mkp, hipr, lopr) 원, fltRt %, trqu 주, trPrc 원, lstgStCnt 주, mrktTotAmt 원.
"""
import gzip
import json

import pandas as pd

from predict.config import RAW_DIR, OUT_DIR, DEV_FILE, VAULT_FILE, DEV_END, VAULT_START, VAULT_END

NUM = ["clpr", "vs", "fltRt", "mkp", "hipr", "lopr", "trqu", "trPrc", "lstgStCnt", "mrktTotAmt"]


def read_raw() -> pd.DataFrame:
    frames = []
    for f in sorted(RAW_DIR.glob("*.json.gz")):
        with gzip.open(f, "rt", encoding="utf-8") as fh:
            j = json.load(fh)
        frames.append(pd.DataFrame(j["items"]))
    df = pd.concat(frames, ignore_index=True)
    for c in NUM:
        df[c] = pd.to_numeric(df[c])
    df["basDt"] = df["basDt"].astype(str)
    return df[["basDt", "srtnCd", "isinCd", "itmsNm", "mrktCtg"] + NUM]


def main() -> None:
    df = read_raw()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    dev = df[df["basDt"] <= DEV_END].reset_index(drop=True)
    vault = df[(df["basDt"] >= VAULT_START) & (df["basDt"] <= VAULT_END)].reset_index(drop=True)
    assert len(dev) + len(vault) == len(df), "구간 밖 자료가 있음"
    dev.to_parquet(DEV_FILE, index=False)
    vault.to_parquet(VAULT_FILE, index=False)
    print(f"개발: {dev['basDt'].nunique()}일 {len(dev):,}줄 ({dev['basDt'].min()}~{dev['basDt'].max()})")
    print(f"금고: {vault['basDt'].nunique()}일 {len(vault):,}줄")  # 금고는 세기만 한다


if __name__ == "__main__":
    main()
