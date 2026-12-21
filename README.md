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
- [ ] 2단계 — 집 PC 학습팩 생성기: 휴대폰 촬영 PDF → OCR → 검수 화면 → 학습팩
- [ ] 3단계 — 로컬 AI(Ollama + Qwen) 한국어 해석·문장 구조·문법 설명
- [ ] 4단계 — 고품질 음성 MP3 (VOICEVOX / MeloTTS) — 사무실 PC에 일본어·중국어 음성이 없으므로 필수
- [ ] 5단계 — FSRS 복습, 받아쓰기·빈칸 시험, 획순, 섀도잉 녹음

## 집 PC에서 만들기

Node.js 18 이상이 필요합니다.

```bash
npm install
npm run build      # 사전 내려받기·변환(약 2분) + 라이브러리 묶기
npm test           # 헤드리스 Chrome 으로 동작 확인 (선택)
```

생성되는 `viewer/data/`(약 41MB)와 `viewer/lib/`는 저장소에 올리지 않습니다.

## 사무실 PC로 옮기기

1. `viewer` 폴더 전체를 USB에 복사합니다 (약 42MB).
2. 사무실 PC에서 `viewer/index.html`을 Chrome으로 엽니다.
3. 단어장·복습 기록은 그 PC의 Chrome에 저장됩니다. **단어장 → 백업 파일로 내보내기**로 가끔 백업하세요.

> 사무실 반입 전 보안 담당자 허가를 받으세요. 실행 파일 없이 HTML/JS/데이터 파일만 있습니다.

## 저작권 주의

교재 촬영본(PDF)과 거기서 만든 학습팩은 개인 학습용입니다. `.gitignore`로 막아 두었으니 저장소에 올리지 마세요.

## 데이터 출처

- JMdict / KANJIDIC2 — EDRDG, CC BY-SA 4.0 ([jmdict-simplified](https://github.com/scriptin/jmdict-simplified))
- CC-CEDICT — MDBG, CC BY-SA 4.0
- Unihan Database — Unicode, Inc.
- 한자 훈음·한자어 — [libhangul](https://github.com/libhangul/libhangul) hanja.txt (BSD)
- [kuromoji.js](https://github.com/takuyaa/kuromoji.js) (Apache 2.0), [pinyin-pro](https://github.com/zh-lx/pinyin-pro) (MIT)
