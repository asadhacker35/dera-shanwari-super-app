@rem
@rem Gradle startup script for Windows
@rem
@if "%DEBUG%"=="" @echo off
setlocal EnableDelayedExpansion

set DIRNAME=%~dp0
if "%DIRNAME%"=="" set DIRNAME=.
set APP_HOME=%DIRNAME%
set DEFAULT_JVM_OPTS="-Xmx64m" "-Xmx2048m"

if defined JAVA_HOME goto setJavaHome
set JAVA_HOME=JAVA_HOME_FROM_PATH
set JAVACMD=java.exe
goto findJava

:setJavaHome
set JAVACMD=%JAVA_HOME%\java.exe
if not exist "%JAVACMD%" goto fail

:findJava
set CLASSPATH=%APP_HOME%\gradle\wrapper\gradle-wrapper.jar

"%JAVACMD%" %DEFAULT_JVM_OPTS% -classpath "%CLASSPATH%" org.gradle.wrapper.GradleWrapperMain %*
if "%ERRORLEVEL%" NEQ "0" exit /b %ERRORLEVEL%
endlocal
