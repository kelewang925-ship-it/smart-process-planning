@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0..\.."
echo 正在启动本地静态服务：http://localhost:8123/demo/pages/index.html
echo 关闭本窗口即停止服务。
where python >nul 2>nul
if %errorlevel%==0 (
  start "" "http://localhost:8123/demo/pages/index.html"
  python -m http.server 8123
  goto :eof
)
where node >nul 2>nul
if %errorlevel%==0 (
  start "" "http://localhost:8123/demo/pages/index.html"
  npx --yes http-server . -p 8123 -c-1
  goto :eof
)
echo 未找到 python 或 node，请安装其一后重试，或用任意静态服务器指向项目根目录。
pause
