@rem
@rem Gradle startup script for Windows
@rem

@if "%DEBUG%"=="" @echo off
setlocal

set DIRNAME=%~dp0
if "%DIRNAME%"=="" set DIRNAME=.
set APP_HOME=%DIRNAME%
set CLASSPATH=%APP_HOME%\gradle\wrapper\gradle-wrapper.jar

if defined JAVA_HOME goto findJavaFromJavaHome
set JAVA_EXE=java.exe
%JAVA_EXE% -version >NUL 2>&1
if %ERRORLEVEL% equ 0 goto execute
echo ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH.
goto fail

:findJavaFromJavaHome
set JAVA_HOME=%JAVA_HOME:"=%
set JAVA_EXE=%JAVA_HOME%\bin\java.exe

:execute
if exist "%CLASSPATH%" (
    "%JAVA_EXE%" -Xmx64m -Xms64m "-Dorg.gradle.appname=gradlew.bat" -classpath "%CLASSPATH%" org.gradle.wrapper.GradleWrapperMain %*
) else (
    where gradle >NUL 2>&1
    if %ERRORLEVEL% equ 0 (
        gradle %*
    ) else (
        echo ERROR: gradle\wrapper\gradle-wrapper.jar not found and system gradle is not installed.
        goto fail
    )
)

:end
endlocal & exit /b %ERRORLEVEL%

:fail
endlocal & exit /b 1
