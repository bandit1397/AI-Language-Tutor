@echo off
chcp 65001 > nul
rem 학습팩을 지웁니다. 목록에서 번호를 고르고, 작업 자료(D:\LanguageTutor\work)까지 지울지 묻습니다.
set PYTHONUTF8=1
set "PY=D:\LanguageTutor\venv\Scripts\python.exe"
cd /d "%~dp0"
"%PY%" -m builder delete-pack %*
pause
