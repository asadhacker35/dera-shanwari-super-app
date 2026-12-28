@echo off
setlocal
set APP_HOME=%~dp0
if exist "%APP_HOME%gradle\wrapper\gradle-wrapper.jar" (
    java -Xmx2048m -jar "%APP_HOME%gradle\wrapper\gradle-wrapper.jar" %*
) else (
    where gradle >nul 2>nul
    if %errorlevel%==0 (
        gradle -p "%APP_HOME%" %*
    ) else (
        echo ERROR: Neither gradle-wrapper.jar nor system gradle was found.
        echo Open this project in Android Studio to sync Gradle, or install Gradle 8.9+.
        exit /b 1
    )
)
endlocal
