@echo off
chcp 65001 >nul
rem 폰을 연결할 QR과 코드를 새로 보여 준다
cd /d "%~dp0"
if exist "..\bin\node.exe" ("..\bin\node.exe" src\pair-cli.mjs) else (node src\pair-cli.mjs)
pause
