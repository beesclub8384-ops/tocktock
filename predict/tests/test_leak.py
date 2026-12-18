"""미래 훔쳐보기 검사 1~3 자동 시험 (사전기록 7장). 날짜 3개로 줄여 빠르게 돈다.
전체 20일 검사는 python -m predict.leak_checks (결과 docs/predict/02_checks.json).
"""
import json

import pytest

from predict.config import DEV_FILE, REPO
from predict.features import OVERSEAS_FILE

needs = pytest.mark.skipif(not (DEV_FILE.exists() and OVERSEAS_FILE.exists()), reason="가공 자료 없음")


@pytest.fixture(scope="module")
def inputs():
    from predict.data_access import load_prices
    from predict.features import krx_calendar, load_overseas
    prices = load_prices()
    return prices, load_overseas(), krx_calendar(prices)


DATES = ["20210615", "20230102", "20251226"]


@needs
@pytest.mark.parametrize("version", ["evening", "morning"])
def test_registry_ok(inputs, version):
    from predict.leak_checks import registry_check
    assert registry_check(*inputs, version) == []


@needs
def test_registry_alarm(inputs):
    from predict.leak_checks import registry_check
    assert registry_check(*inputs, "evening", leak_test=True), "내일 등락률을 넣었는데 등록표 검사가 통과함"


@needs
def test_registry_shift_flagged(inputs):
    from predict.leak_checks import registry_check
    assert registry_check(*inputs, "evening_shift"), "해외를 하루 앞당겼는데 등록표 검사가 통과함"


@needs
@pytest.mark.parametrize("version", ["evening", "morning"])
def test_truncation_same(inputs, version):
    from predict.leak_checks import truncation_check
    rows = truncation_check(*inputs, version, DATES)
    assert all(r["same"] for r in rows), rows


@needs
def test_truncation_alarm(inputs):
    from predict.leak_checks import truncation_check
    rows = truncation_check(*inputs, "evening", DATES[:1], leak_test=True)
    assert not all(r["same"] for r in rows), "내일 등락률을 넣었는데 잘라내기 검사가 통과함"


RESULT = REPO / "docs" / "predict" / "02_result.json"


def _cfg(name):
    r = json.loads(RESULT.read_text(encoding="utf-8"))["configs"].get(name)
    if r is None:
        pytest.skip(f"{name} 결과 없음")
    return r["vs_down"]["all"]


@pytest.mark.skipif(not RESULT.exists(), reason="02_result.json 없음")
def test_shuffle_within_date_not_better_than_baseline():
    """검사 4: 정답을 날짜 안에서 섞어 학습한 모델은 '항상 하락'보다 나으면 안 된다(나으면 훔쳐보기 의심).
    2026-12-18 시도 1을 본 뒤 고침: 처음에는 '항상 하락 ±1%p'를 요구했으나, 날짜 안 섞기는 날짜별 상승 비율을 남기므로
    시장 전체 값으로 '오를 날'을 찍는 모델이 되어 항상 하락보다 2.7%p 낮게 나왔다. 훔쳐보기 경보로서 필요한 조건은 '넘지 않음'이다.
    """
    a = _cfg("check_shuffle")
    assert a["model_acc_pooled"] <= a["base_acc_pooled"] + 0.005, a


@pytest.mark.skipif(not RESULT.exists(), reason="02_result.json 없음")
def test_shuffle_all_equals_baseline():
    """보충 검사: 학습 구간 전체에서 섞으면 날짜 정보도 사라져 '항상 하락'과 같아야 한다(±0.5%p)."""
    a = _cfg("check_shuffle_all")
    assert abs(a["model_acc_pooled"] - a["base_acc_pooled"]) < 0.005, a
