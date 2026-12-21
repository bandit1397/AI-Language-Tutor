@echo off
chcp 65001 > nul
rem 이미 만든 학습팩에 문장 음성 MP3 를 넣습니다 (VOICEVOX / Kokoro). 중간에 닫아도 다시 실행하면 이어서 합니다.
set PYTHONUTF8=1
set "PY=D:\LanguageTutor\venv\Scripts\python.exe"
if not exist "%PY%" (
  echo [오류] 학습팩 생성기 환경이 없습니다. README.md 의 "학습팩 생성기 설치"를 먼저 하세요.
  pause
  exit /b 1
)
cd /d "%~dp0"
"%PY%" -W ignore -m builder audio %*
pause
