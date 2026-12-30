@echo off
rem A quick stand-in for the native shell: the installed browser engine opened as a bare app window,
rem with the rule "a tap is needed before video may play with sound" switched off for the whole view,
rem embedded frames included. That is the setting a native shell's web view would use.
rem It runs on its own empty profile folder, so it never touches your normal browser or its sign-ins.
rem
rem   shell.cmd              opens the feed in shell mode (Facebook videos and Reels included)
rem   shell.cmd app          opens the chat app: chats on the left, the feed, each chat's recipe
rem   shell.cmd spike        opens the Facebook and Instagram spike page
rem   shell.cmd <address>    opens that address instead
rem
rem The local server has to be running first:  node serve.mjs
setlocal
set "URL=%~1"
if "%URL%"=="" set "URL=http://localhost:5173/?shell=1"
if /i "%URL%"=="spike" set "URL=http://localhost:5173/meta-spike.html"
if /i "%URL%"=="app" set "URL=http://localhost:5173/app.html?shell=1"
set "ENGINE=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%ENGINE%" set "ENGINE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%ENGINE%" (
  echo Neither Chrome nor Edge was found in its usual place.
  exit /b 1
)
start "" "%ENGINE%" --app="%URL%" --autoplay-policy=no-user-gesture-required --user-data-dir="%LOCALAPPDATA%\UmangoShellTest" --no-first-run --no-default-browser-check
