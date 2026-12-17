"""자료 읽기 — 날짜 상한이 걸려 있다.

- load_prices(until=...) 는 until(포함) 이하만 돌려준다. 기본 상한은 개발 구간 끝(DEV_END).
- 상한이 DEV_END 를 넘으면(금고를 건드리면) 환경변수 PREDICT_ALLOW_VAULT=1 이 없을 때 VaultLockedError.
"""
import os

import pandas as pd

from predict.config import DEV_FILE, VAULT_FILE, DEV_END, VAULT_ENV


class VaultLockedError(PermissionError):
    """금고 구간을 허락 없이 읽으려 함."""


def vault_allowed() -> bool:
    return os.environ.get(VAULT_ENV) == "1"


def load_prices(until: str = DEV_END) -> pd.DataFrame:
    if not (len(until) == 8 and until.isdigit()):
        raise ValueError(f"until 은 YYYYMMDD: {until!r}")
    if until > DEV_END:
        if not vault_allowed():
            raise VaultLockedError(f"{until} 은 개발 구간 끝({DEV_END})을 넘습니다. 금고는 {VAULT_ENV}=1 일 때만 읽힙니다.")
        df = pd.concat([pd.read_parquet(DEV_FILE), pd.read_parquet(VAULT_FILE)], ignore_index=True)
    else:
        df = pd.read_parquet(DEV_FILE)
    df = df[df["basDt"] <= until]
    # 이중 안전장치: 허락 없이 금고 날짜가 섞여 있으면 실패
    if not vault_allowed() and (df["basDt"] > DEV_END).any():
        raise VaultLockedError("개발 파일 안에 금고 날짜가 섞여 있습니다.")
    return df.reset_index(drop=True)
