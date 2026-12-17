"""금고 잠금과 정답 규칙 시험.

실행: predict/.venv/Scripts/python -m pytest predict/tests -q
"""
import pandas as pd
import pytest

from predict import data_access
from predict.config import DEV_END, VAULT_ENV, DEV_FILE, VAULT_FILE
from predict.data_access import VaultLockedError, load_prices
from predict.labels import build_labels

needs_data = pytest.mark.skipif(not DEV_FILE.exists(), reason="data/predict 가 없음(split_vault 먼저)")


def test_vault_locked_without_env(monkeypatch):
    monkeypatch.delenv(VAULT_ENV, raising=False)
    with pytest.raises(VaultLockedError):
        load_prices(until="20260102")


def test_vault_locked_with_wrong_env(monkeypatch):
    monkeypatch.setenv(VAULT_ENV, "yes")
    with pytest.raises(VaultLockedError):
        load_prices(until="20261216")


@needs_data
def test_default_stays_in_dev(monkeypatch):
    monkeypatch.delenv(VAULT_ENV, raising=False)
    df = load_prices()
    assert df["basDt"].max() <= DEV_END


@needs_data
def test_dev_file_has_no_vault_dates():
    df = pd.read_parquet(DEV_FILE)
    assert df["basDt"].max() <= DEV_END


@pytest.mark.skipif(not VAULT_FILE.exists(), reason="금고 파일 없음")
def test_vault_readable_only_with_env(monkeypatch):
    monkeypatch.setenv(VAULT_ENV, "1")
    df = load_prices(until="20260105")
    assert df["basDt"].max() > DEV_END


def _row(d, code, clpr, vs, trqu, name="테스트", isin=None):
    return {"basDt": d, "srtnCd": code, "isinCd": isin or f"KR7{code}003", "itmsNm": name, "mrktCtg": "KOSPI",
            "clpr": clpr, "vs": vs, "fltRt": round(vs / (clpr - vs) * 100, 2) if clpr - vs else 0.0,
            "mkp": clpr, "hipr": clpr, "lopr": clpr, "trqu": trqu, "trPrc": clpr * trqu, "lstgStCnt": 100, "mrktTotAmt": clpr * 100}


def test_label_rules():
    d = ["20200102", "20200103", "20200106", "20200107", "20200108"]
    rows = []
    # A: 보통 날 — 100 → 110(상승) → 99(하락) → 99(보합) → 끝
    for x, (c, v) in zip(d, [(100, 0), (110, 10), (99, -11), (99, 0), (100, 1)]):
        rows.append(_row(x, "000010", c, v, 10))
    # B: 둘째 날 기준가 재설정(100 → 기준가 20, 종가 21)
    for x, (c, v) in zip(d, [(100, 0), (21, 1), (22, 1), (23, 1), (24, 1)]):
        rows.append(_row(x, "000020", c, v, 10))
    # C: 둘째·셋째 날 정지(거래량 0, 종가 그대로) → 넷째 날 재개 105
    for x, (c, v, q) in zip(d, [(100, 0, 10), (100, 0, 0), (100, 0, 0), (105, 5, 10), (106, 1, 10)]):
        rows.append(_row(x, "000030", c, v, q))
    lab = build_labels(pd.DataFrame(rows)).set_index(["code", "date"])
    assert lab.loc[("000010", "20200102"), "label"] == "상승"
    assert lab.loc[("000010", "20200103"), "label"] == "하락"
    assert lab.loc[("000010", "20200106"), "label"] == "보합"
    assert lab.loc[("000010", "20200108"), "reason"] == "개발 구간 끝"
    assert lab.loc[("000020", "20200102"), "reason"] == "기준가 재설정"
    assert lab.loc[("000020", "20200103"), "label"] == "상승"
    c = lab.loc[("000030", "20200102")]
    assert c["label"] == "상승" and bool(c["resumed"]) and c["target_date"] == "20200107"
    assert lab.loc[("000030", "20200103"), "reason"] == "오늘 거래 없음"


def test_universe_excludes_preferred_and_spac():
    rows = [_row("20200102", "000015", 100, 0, 1, name="테스트우"), _row("20200102", "000040", 100, 0, 1, name="하나스팩5호"),
            _row("20200102", "000050", 100, 0, 1, isin="HK0000000001"), _row("20200102", "000060", 100, 0, 1),
            _row("20200103", "000060", 101, 1, 1)]
    lab = build_labels(pd.DataFrame(rows))
    assert set(lab["code"]) == {"000060"}
