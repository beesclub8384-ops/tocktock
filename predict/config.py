"""경로와 금고 경계. 숫자를 바꾸면 docs/predict/01 문서도 같이 고친다."""
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
RAW_DIR = REPO / "data" / "public-price" / "daily"      # 원자료(공공데이터포털 응답 그대로, gzip)
OUT_DIR = REPO / "data" / "predict"                     # 가공 자료(커밋 안 함)
DEV_FILE = OUT_DIR / "dev_prices.parquet"               # 개발 구간
VAULT_FILE = OUT_DIR / "vault_prices.parquet"           # 금고 구간
LABEL_FILE = OUT_DIR / "labels_dev.parquet"             # 정답표(개발 구간)

DEV_START = "20200102"
DEV_END = "20251231"        # 개발 구간 상한(이 날짜 이하). 2025년 마지막 거래일은 자료에서 정해진다
VAULT_START = "20260101"    # 금고 구간 시작(2026년 첫 거래일부터)
VAULT_END = "20261216"

VAULT_ENV = "PREDICT_ALLOW_VAULT"   # "1" 이어야만 금고를 읽을 수 있다
SEED = 20261217
