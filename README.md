# AI Language Tutor — 오프라인 일본어·중국어 학습기

인터넷이 없는 PC(사무실)에서 일본어·중국어 책을 읽으며 공부하기 위한 프로그램입니다.
설치 없이 **Chrome에서 `index.html`을 여는 것만으로** 동작하고, 모든 처리는 PC 안에서 이루어집니다. 비용은 들지 않습니다.

## 구성

| 위치 | 역할 |
|---|---|
| 집 PC (인터넷 O) | 사전 데이터 생성, (2단계~) 촬영 PDF → OCR → AI 분석 → 음성 MP3 → 학습팩 |
| 사무실 PC (인터넷 X) | `viewer/` 폴더를 USB로 옮겨 Chrome으로 열기 |

## 개발 단계

- [x] **1단계 — 학습 화면(viewer)**: 문장 입력 → 후리가나/병음(성조 색·성조 변화), 단어 사전, 한자 정보(한국 훈음 포함), 일본어 문장 구조(문절·성분), 문법 노트, 단어장, 간격 반복 복습
- [x] **2단계 — 학습팩 생성기(builder)**: 휴대폰 촬영 PDF/사진 → OCR(PP-OCRv6) → 검수 화면 → 학습팩(원본 사진 포함)
- [x] **3단계 — 한국어 해석·문형 설명**: 로컬 AI(Ollama + Gemma 3 4B) 문장별 한국어 해석(집 PC에서 미리 생성), 문형 사전(일본어 JLPT 160여 개·중국어 HSK 60여 개) 자동 표시
- [x] **4단계 — 문장 음성 MP3**: 일본어 VOICEVOX(Nemo 女声1), 중국어 Kokoro-82M v1.1-zh (모두 오프라인·무료). 사무실 PC에 음성이 없어도 문장 듣기·전체 듣기·반복(섀도잉)
- [x] **5단계 — 연습·복습**: FSRS-5 간격 반복(모름·어려움·알았음·쉬움, 예문 음성·해석), 받아쓰기(글자 단위 채점, 일본어는 히라가나 허용), 빈칸 시험(조사·허사·문형·단어 4지선다), 섀도잉 녹음(원음 ↔ 내 목소리)
- [ ] (보류) 한자·한어 획순 — KanjiVG / Make Me a Hanzi 데이터가 크고(수십 MB) 라이선스 표기가 필요해 나중에

## 집 PC에서 만들기

Node.js 18 이상이 필요합니다.

```bash
npm install
npm run build      # 사전 내려받기·변환(약 2분) + 라이브러리 묶기
npm test           # 헤드리스 Chrome 으로 동작 확인 (선택)
D:\LanguageTutor\venv\Scripts\python.exe -m builder sample   # 시험용 촬영 교재 PDF (선택)
```

생성되는 `viewer/data/`(약 41MB)와 `viewer/lib/`는 저장소에 올리지 않습니다.

## 학습팩 생성기 설치 (집 PC, 한 번만)

C: 드라이브 공간이 부족하므로 Python 과 모델은 `D:\LanguageTutor` 에 둡니다 (약 0.6GB).

```bat
:: Python 3.12 를 D:\LanguageTutor\Python312 에 설치 (PATH 추가 안 함)
D:\LanguageTutor\Python312\python.exe -m venv D:\LanguageTutor\venv
set PIP_CACHE_DIR=D:\LanguageTutor\pip-cache
D:\LanguageTutor\venv\Scripts\python.exe -m pip install -r builder\requirements.txt
```

OCR 모델(PP-OCRv6 small, 일본어·중국어 공용)은 처음 실행할 때 `D:\LanguageTutor\models` 로 내려받습니다.
다른 위치를 쓰려면 환경변수 `LT_HOME` 을 지정하세요.

### 음성 엔진 설치 (4단계, 한 번만, 약 2.2GB)

```bat
:: 일본어 — VOICEVOX Core (https://github.com/VOICEVOX/voicevox_core/releases)
mkdir D:\LanguageTutor\voicevox & cd /d D:\LanguageTutor\voicevox
gh release download 0.17.1 -R VOICEVOX/voicevox_core -p download-windows-x64.exe -p "voicevox_core-0.17.1-cp310-abi3-win_amd64.whl"
download-windows-x64.exe --only onnxruntime models dict -o core      :: 이용약관 동의(y)
D:\LanguageTutor\venv\Scripts\python.exe -m pip install voicevox_core-0.17.1-cp310-abi3-win_amd64.whl

:: 중국어 — Kokoro v1.1-zh (https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1)
mkdir D:\LanguageTutor\kokoro & cd /d D:\LanguageTutor\kokoro
gh release download model-files-v1.1 -R thewh1teagle/kokoro-onnx -p kokoro-v1.1-zh.onnx -p voices-v1.1-zh.bin
curl -L -o config.json https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh/resolve/main/config.json
```

VOICEVOX 음성은 무료지만 **"VOICEVOX:캐릭터명" 표기가 필요**합니다. 학습 화면 상단과 도움말에 자동으로 표시됩니다.
목소리는 기본 여성(`LT_VOICE=f`), 남성은 환경변수 `LT_VOICE=m` (일본어 男声1, 중국어 zm_009).

## 교재로 학습팩 만들기 (집 PC)

1. 휴대폰 스캔 앱(Microsoft Lens, vFlat, 기본 카메라의 문서 스캔 등)으로 교재를 찍어 **PDF** 로 저장합니다.
   - 밝은 곳에서, 페이지가 화면에 꽉 차고 평평하게. 한 번에 20쪽 정도가 적당합니다.
2. PDF(또는 사진 여러 장)를 **`make-pack.bat` 위에 끌어다 놓습니다.** 언어와 제목을 물으면 답합니다.
3. 글자 인식(쪽당 약 4초)이 끝나면 **검수 화면**이 브라우저에 열립니다.
   - 왼쪽 원본 사진과 오른쪽 인식 결과를 비교해 틀린 글자를 고칩니다. 확신도가 낮은 줄은 주황색입니다.
   - 후리가나·병음·머리글·쪽 번호는 자동으로 빠집니다 (회색). `¶` 로 문단을 나누거나 합칩니다. 줄이 문장 중간(、 나 글자)에서 끝나면 자동으로 이어 붙입니다.
   - 아래 **문장 미리보기**로 문장이 제대로 나뉘는지 확인합니다.
4. **학습팩 만들기** → `viewer/packs/<작업ID>/` 에 저장됩니다. 마치면 **끝내기**.

생성기가 자동으로 하는 일
- **다단 편집**(신문·잡지형 2단, 칸 박스): 구분선과 단 사이 빈 공간을 찾아 왼쪽 단 → 오른쪽 단 순서로 읽습니다.
- **일본어 OCR 자동 교정**: リ→り, 口→ロ, 才→オ, 一→ー, 구자체(齡→齢) 등. JMdict 로 확인해 能力·人口 같은 단어는 그대로 둡니다. 검수 화면에 `교정 n` 으로 표시됩니다.
- **놓친 줄 복구**: 줄 간격이 갑자기 벌어진 곳에 글자가 있으면 다시 읽습니다 (검수 화면에 주황색으로 표시).
- **디지털 PDF**(스캔이 아닌 PDF)는 OCR 없이 PDF 안의 글자를 그대로 씁니다. 강제로 OCR 하려면 `--ocr`.

### 원문을 복사해 붙여 넣어 만들기

PDF 대신 **원문 글자를 복사**해서도 학습팩을 만들 수 있습니다.

- 원문을 복사(Ctrl+C)한 뒤 `make-pack.bat` 을 실행하고, 경로를 묻는 줄에서 **그냥 Enter** → 복사한 원문을 씁니다.
  `.txt` 파일을 `make-pack.bat` 위에 끌어다 놓아도 됩니다.
- 언어는 자동 판별(가나가 있으면 일본어), OCR·검수는 건너뜁니다. 문장 중간에서 바뀐 줄은 이어 붙이고, 빈 줄·들여쓰기(　)·짧게 끝난 줄에서 문단을 나눕니다.
- 그다음 음성·AI 해석은 PDF 와 똑같이 묻습니다. 고칠 곳이 있으면 `open-review.bat` (사진은 없음).
- 학습 화면 맨 위에 **원문** 상자(문단 그대로, 후리가나 켜고 끄기)가 나오고 그 아래에 한 문장씩 나옵니다.
  사진 학습팩은 쪽마다 원문 상자가 나옵니다. 원문의 문장을 누르면 아래 그 문장으로 가고, **▶ 이어 듣기**로 거기서부터 차례로 듣습니다.

5. 검수를 마치면 창에서 **음성 MP3를 만들까요?**, **AI 한국어 해석을 만들까요?** 를 차례로 묻습니다. `Enter` 를 누르면 만들어 학습팩에 넣습니다.
   - 음성: 문장당 3~5초 (20쪽 약 20~30분, 약 15MB). 나중에 하려면 `make-audio.bat`.
   - 이 PC(4코어·8GB)에서 문장당 약 20~30초, 20쪽(약 300문장)이면 1.5~2시간 → 자기 전에 돌려 두세요.
   - 중간에 창을 닫아도 `ai-translate.bat` 을 실행하면 이어서 합니다. 검수에서 문장을 고치면 그 문장만 다시 번역합니다.

다시 검수하려면 `open-review.bat`.

학습팩 지우기
- 집 PC: `delete-pack.bat` → 목록에서 번호(여러 개는 `1,3`) → 확인 → 작업 자료(`D:\LanguageTutor\work`)까지 지울지 선택.
  또는 학습 화면(집 PC 모드)의 학습팩 카드에서 **🗑 삭제** → **지우기** (packs 폴더에서 지우고 목록을 고침, 작업 자료는 남김).
- 사무실 PC: 파일은 지우지 않고 카드의 **숨기기**로 그 PC 목록에서만 뺍니다 (‘보이기’로 되돌림).
  집에서 지운 학습팩은 packs 폴더를 다시 복사하면 목록에서 빠집니다.

## 일본어 읽기 보정 (집 PC)

학습 화면의 형태소 분석기(kuromoji, IPADIC)는 사전이 오래되어 `日本人との間` 을 「ま」, `日本人` 을 「にっぽんじん」 처럼 틀리게 읽을 때가 있습니다.
학습팩을 만들 때 집 PC에서 **Sudachi(SudachiDict full)** 와 **UniDic** 으로 읽기를 다시 계산해 넣고,
학습 화면이 kuromoji · Sudachi · UniDic 세 읽기의 다수결로 정합니다 (시험 문장 43개 기준 정답 30 → 35개).
그래도 틀린 읽기는 학습 화면에서 단어를 누르고 **읽기 → 고치기** 로 직접 고칠 수 있습니다 (이 PC 에 저장, 단어장 백업에 포함).

## AI 한국어 해석 (집 PC, 3단계)

- [Ollama](https://ollama.com) 와 무료 모델 **Gemma 3 4B** 를 씁니다 (한 번만: `ollama pull gemma3:4b`, 약 3.3GB, 모델은 `D:\ollama\models`).
  Qwen3 4B 도 시험했지만 한국어 번역이 더 부정확해서 Gemma 3 를 기본으로 합니다 (`LT_AI_MODEL` 환경변수로 바꿀 수 있음).
- 해석은 집에서 미리 만들어 학습팩에 넣으므로 **사무실 PC에는 AI가 필요 없습니다.**
- AI 해석은 참고용입니다. 고유명사·숫자를 틀릴 수 있어 화면에 `해석` 표시를 붙입니다.
- **문법(문형) 설명은 AI 에 맡기지 않습니다.** 작은 모델은 문형을 자주 틀리기 때문에 `viewer/js/patterns.js` 의 문형 사전
  (～につれて, ～だけでなく, ～んばかり, ～わけではない, 虽然…但是… 등) 으로 정확하게 찾아 보여 줍니다.

### 선택: Gemini 무료 등급 (더 정확한 해석 + 문장별 문법 설명 + 읽기 검증)

집 PC에 Gemini API 키가 있으면 로컬 AI 대신 Gemini 를 씁니다. 키가 없거나 연결이 안 되면 위의 로컬 AI 로 자동으로 돌아갑니다.

1. https://aistudio.google.com/apikey 에서 구글 계정으로 API 키를 만듭니다 (무료 등급, 결제 정보 불필요).
2. `set-gemini-key.bat` 를 실행해 키를 붙여 넣습니다 → `D:\LanguageTutor\gemini_api_key.txt` 에 저장 (저장소 밖, 깃허브에 올라가지 않음).
   환경변수 `GEMINI_API_KEY` 로 줘도 됩니다. 지우기: `set-gemini-key.bat --remove`
3. 평소처럼 `make-pack.bat` (또는 이미 만든 학습팩은 `ai-translate.bat`).

Gemini 가 문장마다 만드는 것:
- **한국어 해석** (로컬 AI 보다 정확·자연스러움)
- **문법 설명** 1~3개 — 문법 노트에 `AI` 표시로 문형 사전 설명 위에 나옵니다
- **읽기** — 일본어 읽기 다수결에서 가장 무게를 둡니다 (あの方 かた, 避難所 ひなんじょ 처럼 분석기들이 모두 틀리는 곳)
- **OCR 오류 의심** — 「⚠ 인식 오류 의심: ベット → ペット」

주의
- 모델 순서: 정식 `flash` 최신 4개를 **오래된 것부터** (예: 3.5 → 3.6 → 3.7 → 3.8), 모두 안 되면 마지막에 `flash-lite`.
  가장 새 모델은 사용자가 몰려 과부하가 잦고, 문장 해석·문법 설명에서는 품질 차이가 작기 때문입니다.
  과부하·시간 초과·하루 한도면 바로 다음 모델로 넘어가고, 잘 응답한 모델은 `D:\LanguageTutor\gemini_state.json` 에 기억해 다음에 그 모델부터 씁니다.
  직접 정하려면 `LT_GEMINI_MODELS=gemini-3.6-flash,gemini-3.5-flash`.
- 무료 등급은 분당·하루 요청 한도가 있어 **쪽 단위로 묶어** 7초 간격으로 보냅니다 (하루 3쪽 ≈ 요청 3번, 붐비면 반씩 나눠 다시 보냄).
  하루 한도를 넘으면 멈추고, 다음 날 다시 실행하면 이어서 합니다. 한도·요금은 바뀔 수 있으니 구글 안내를 확인하세요.
- **교재 문장이 구글로 전송됩니다.** 무료 등급은 입력이 구글 서비스 개선에 쓰일 수 있습니다. 교재 외의 자료(업무 문서 등)는 절대 넣지 마세요.
- 로컬 AI 만 쓰려면 환경변수 `LT_AI=local`.
- 결과는 `work/<작업ID>/gemini.json` 에 저장되어 다시 요청하지 않습니다.

## 사무실 PC로 옮기기

1. `viewer` 폴더 전체를 USB에 복사합니다 (약 42MB + 학습팩마다 수 MB).
2. 사무실 PC에서 `viewer/index.html`을 Chrome으로 엽니다. **학습팩** 탭에서 교재를 고릅니다.
3. 단어장·복습 기록은 그 PC의 Chrome에 저장됩니다. **단어장 → 백업 파일로 내보내기**로 가끔 백업하세요.

> 사무실 반입 전 보안 담당자 허가를 받으세요. 실행 파일 없이 HTML/JS/데이터 파일만 있습니다.

## 학습자 수정란 · 수정본 탭

학습팩을 읽다가 문장마다 **✎ 수정란**에 GPT 발음, 고친 해석, 메모를 적어 둘 수 있습니다 (학습팩을 다시 만들 필요 없음).

| | 집 PC | 사무실 PC |
|---|---|---|
| 설정 | 「수정본」 탭에서 **이 PC는 집 PC** 켜기 (한 번) | 그대로 |
| 수정란에 쓰면 | **집 수정** → `viewer\packs\notes.js` 파일에 저장 | **사무실 추가** → 그 PC 브라우저에만 저장 |
| 사무실에서 | `packs` 폴더를 복사하면 집 수정이 **보기 전용**으로 보임 | 사무실 추가는 덮어써도 지워지지 않음, 단어장 백업에 포함 |

- 집 PC 에서 처음 저장할 때 브라우저가 폴더를 물으면 `viewer\packs` 를 고릅니다. 이후에는 브라우저를 열 때마다 **허용**만 누르면 됩니다.
  (파일 저장이 안 되는 브라우저면 「수정본」 탭의 **notes.js 내려받기** → `viewer\packs` 에 넣기)
- 「수정본」 탭은 수정란에 적은 문장만 모아 보여 주고, **읽기에서 보기 · 고치기**로 그 문장으로 갑니다.
- 학습팩을 다시 만들어 문장이 조금 바뀌어도 비슷한 문장에 이어 붙이고, 못 찾으면 "문장을 찾지 못함"으로 남겨 둡니다.
- `notes.js` 는 생성기가 덮어쓰지 않습니다 (없을 때만 빈 파일을 만듦).

## 저작권 주의

교재 촬영본(PDF)과 거기서 만든 학습팩은 개인 학습용입니다. `.gitignore`로 막아 두었으니 저장소에 올리지 마세요.

## 데이터 출처

- JMdict / KANJIDIC2 — EDRDG, CC BY-SA 4.0 ([jmdict-simplified](https://github.com/scriptin/jmdict-simplified))
- CC-CEDICT — MDBG, CC BY-SA 4.0
- Unihan Database — Unicode, Inc.
- 한자 훈음·한자어 — [libhangul](https://github.com/libhangul/libhangul) hanja.txt (BSD)
- [kuromoji.js](https://github.com/takuyaa/kuromoji.js) (Apache 2.0), [pinyin-pro](https://github.com/zh-lx/pinyin-pro) (MIT)
