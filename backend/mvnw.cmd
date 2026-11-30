@echo off
setlocal
if defined MAVEN_HOME if exist "%MAVEN_HOME%\bin\mvn.cmd" goto installed
set "MAVEN_VERSION=3.9.9"
set "MAVEN_DIR=%USERPROFILE%\.m2\wrapper\dists\apache-maven-%MAVEN_VERSION%"
if exist "%MAVEN_DIR%\bin\mvn.cmd" goto run
echo Downloading Apache Maven %MAVEN_VERSION%...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $base=Join-Path $env:USERPROFILE '.m2\wrapper\dists'; $null=New-Item -ItemType Directory -Force $base; $zip=Join-Path $base 'apache-maven-3.9.9-bin.zip'; Invoke-WebRequest 'https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.zip' -OutFile $zip; Expand-Archive -Force $zip $base; Remove-Item $zip"
if errorlevel 1 exit /b 1
:run
call "%MAVEN_DIR%\bin\mvn.cmd" %*
exit /b %errorlevel%
:installed
call "%MAVEN_HOME%\bin\mvn.cmd" %*
exit /b %errorlevel%
