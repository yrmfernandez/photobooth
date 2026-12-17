@echo off
rem Builds bin\PhotoboothPrinter.exe with the compiler included in Windows,
rem and puts a copy of the built web app next to it (run "npm run build" first).
setlocal
cd /d "%~dp0"
if not exist bin mkdir bin
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /codepage:65001 /target:winexe /platform:anycpu /optimize+ /win32manifest:app.manifest /out:bin\PhotoboothPrinter.exe /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Management.dll PhotoboothPrinter.cs
if errorlevel 1 exit /b 1
if exist ..\dist\index.html xcopy /e /i /y /q ..\dist bin\app >nul
echo Built bin\PhotoboothPrinter.exe
