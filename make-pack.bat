@echo off
chcp 65001 > nul
rem 휴대폰으로 찍은 교재 PDF(또는 사진 여러 장, .txt 원문)를 이 파일 위에 끌어다 놓으세요. 그냥 실행해 Enter 를 누르면 복사해 둔 원문을 씁니다.
set PYTHONUTF8=1
set "PY=D:\LanguageTutor\venv\Scripts\python.exe"
if not exist "%PY%" (
  echo [오류] 학습팩 생성기 환경이 없습니다. README.md 의 "학습팩 생성기 설치"를 먼저 하세요.
  pause
  exit /b 1
)
cd /d "%~dp0"
"%PY%" -m builder new %*
pause
