@echo off
chcp 65001 > nul
rem 이전에 만든 작업의 검수 화면을 다시 엽니다.
set PYTHONUTF8=1
set "PY=D:\LanguageTutor\venv\Scripts\python.exe"
cd /d "%~dp0"
"%PY%" -m builder review %*
pause
