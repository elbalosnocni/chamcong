@echo off
cd /d "%~dp0"
py -m pip install pyinstaller pymssql || goto loi
py -m PyInstaller --onefile --noconsole --name agent --collect-all pymssql --hidden-import decimal --hidden-import uuid agent_gui.py || goto loi
echo Xong: dist\agent.exe
pause
exit /b
:loi
echo Build loi
pause
