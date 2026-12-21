"""경로 설정. 큰 파일(작업 폴더·모델)은 C: 가 아니라 D: 에 둔다."""
import os
from pathlib import Path

LT_HOME = Path(os.environ.get("LT_HOME", r"D:\LanguageTutor"))
WORK = LT_HOME / "work"          # 프로젝트별 원본 페이지·OCR 결과·검수 결과
MODELS = LT_HOME / "models"      # OCR 모델
SAMPLES = LT_HOME / "samples"

REPO = Path(__file__).resolve().parents[1]
PACKS = REPO / "viewer" / "packs"  # 사무실로 가져갈 학습팩 (git 에는 올리지 않음)

PAGE_LONG_SIDE = 2400   # OCR 용 페이지 이미지 긴 변(px)
PACK_LONG_SIDE = 1600   # 학습팩에 넣을 원본 사진 긴 변(px)

LANG_NAMES = {"ja": "일본어", "zh": "중국어"}
