@if "%DEBUG%"=="" @echo off
@rem Minimal Gradle wrapper launcher for Windows (CodeAssist compatible)
setlocal
set DIRNAME=%~dp0
if "%DIRNAME%"=="" set DIRNAME=.
set APP_HOME=%DIRNAME%
set CLASSPATH=%APP_HOME%\gradle\wrapper\gradle-wrapper.jar

if defined JAVA_HOME (
    set JAVACMD=%JAVA_HOME%\bin\java.exe
) else (
    set JAVACMD=java.exe
)

if not exist "%CLASSPATH%" (
    where gradle >nul 2>nul
    if %errorlevel%==0 (
        gradle %*
        exit /b %errorlevel%
    )
    echo gradle-wrapper.jar is missing. Open this project in CodeAssist or Android Studio, or run 'gradle wrapper --gradle-version 8.7'. 1>&2
    exit /b 1
)

"%JAVACMD%" -classpath "%CLASSPATH%" org.gradle.wrapper.GradleWrapperMain %*
endlocal
