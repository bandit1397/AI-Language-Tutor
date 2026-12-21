@echo off
chcp 65001 > nul
rem Gemini(구글 AI) API 키를 이 PC(D:\LanguageTutor\gemini_api_key.txt)에 저장합니다. 깃허브에는 올라가지 않습니다.
rem 키를 지우려면: set-gemini-key.bat --remove
set PYTHONUTF8=1
set "PY=D:\LanguageTutor\venv\Scripts\python.exe"
if not exist "%PY%" (
  echo [오류] 학습팩 생성기 환경이 없습니다. README.md 의 "학습팩 생성기 설치"를 먼저 하세요.
  pause
  exit /b 1
)
cd /d "%~dp0"
"%PY%" -m builder gemini-key %*
pause
