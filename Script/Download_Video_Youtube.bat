@echo off
SETLOCAL ENABLEDELAYEDEXPANSION

:: Retorno de carro para colores
for /F %%a in ('echo prompt $E ^| cmd') do set "ESC=%%a"

:: Directorios dinamicos
set "DirScript=%~dp0"
set "DirRaiz=%DirScript%..\"
set "DirDatos=%DirRaiz%Datos\"
if not exist "%DirDatos%" mkdir "%DirDatos%"

:: Cargar configuracion (API Keys) desde Script\config.env
if exist "%DirScript%config.env" (
    for /F "usebackq tokens=1,* delims==" %%A in ("%DirScript%config.env") do set "%%A=%%B"
)

:: Recomendacion oficial: Mantener yt-dlp actualizado para evitar bloqueos
:: Descomenta la siguiente linea si quieres que el script busque actualizaciones cada vez:
:: yt-dlp -U >nul 2>&1

:: No forzamos herramientas portables si ya estan en el PATH del sistema (vía WinGet)
:: Pero nos aseguramos que dependencias como VLC esten disponibles si el usuario las tiene en D:\Herramientas
if exist "D:\Herramientas\VLC\vlc.exe" set "PATH=D:\Herramientas\VLC;!PATH!"

:: Validar dependencias minimas
where yt-dlp >nul 2>nul || ( echo !ESC![41mERROR!ESC![0m: yt-dlp no encontrado. && exit /b 1 )
where curl >nul 2>nul || ( echo !ESC![41mERROR!ESC![0m: curl no encontrado. && exit /b 1 )

:: Parametros: 1=Modo, 2=URL, 3=NombreArchivo (opcional)
set /a mode=%~1
set "Url=%~2"
set "TargetName=%~3"

if !mode! LSS 1 goto help
if !mode! GTR 3 goto help
if "%Url%"=="" ( echo !ESC![41mERROR!ESC![0m: debe especificar la URL. && goto help )

:: Si no se especifica nombre, usamos un timestamp
call :ObtieneFecha
if "!TargetName!"=="" set "TargetName=!YYYYMMDDHH24MISSCE!"

:: Validar FFMPEG si es modo Whisper
if !mode! EQU 2 (
    where ffmpeg >nul 2>nul || ( echo !ESC![41mERROR!ESC![0m: ffmpeg es requerido para el Modo 2. && exit /b 1 )
    if "!OPENAI_API_KEY!"=="" ( echo !ESC![41mERROR!ESC![0m: OPENAI_API_KEY no detectada. && exit /b 1 )
)

if !mode! EQU 3 (
    echo [!YYYYMMDD_HH24_MI_SS!][Download Youtube Video] ... Extrayendo audio directamente...
)

:: ESTRATEGIA DE AUTENTICACION 2026:
:: Chrome y Edge cifran las cookies de forma que aplicaciones externas no pueden leerlas.
:: Como recomienda la comunidad, usamos FIREFOX como pass-through para las sesiones de YouTube.
set "AuthParam=--cookies-from-browser firefox"

:: EJECUCION DE DESCARGA
:: Usamos cliente mweb + extraccion nativa de Firefox para evitar bloqueos de bot
yt-dlp -x --audio-format mp3 -o "%DirDatos%!TargetName!.mp3" ^
    --extractor-args "youtube:player_client=mweb,web_creator" ^
    !AuthParam! "%Url%"
if !ERRORLEVEL! NEQ 0 (
    echo !ESC![41mERROR!ESC![0m: yt-dlp ha fallado. Revisa el mensaje de arriba.
    exit /b 1
)

:: Abrir en VLC (MODO 3)
if !mode! EQU 3 (
    call :ObtieneFecha && echo [!YYYYMMDD_HH24_MI_SS!][Download Youtube Video] ... abriendo con VLC.
    start "" vlc "%DirDatos%!TargetName!.mp3"
)

:: Transcribir (MODO 2)
if !mode! EQU 2 (
    call :ObtieneFecha && echo [!YYYYMMDD_HH24_MI_SS!][Download Youtube Video] ... Iniciando transcripcion Whisper.
    for %%a in ("%DirDatos%!TargetName!.mp3") do set /a size=%%~za / 1024 / 1024
    
    if !size! GEQ 25 (
        echo [!YYYYMMDD_HH24_MI_SS!][Download Youtube Video] ... El archivo pesa !size!MB. Dividiendo...
        call :SplitMP3 "!TargetName!"
    ) else (
        call :Whisper "%DirDatos%!TargetName!.mp3" "Transcribelo al ingles."
    )
)

exit /b 0

:SplitMP3
    set "FName=%~1"
    set "TmpDir=%DirDatos%%FName%_tmp\"
    if exist "!TmpDir!" rmdir /S /Q "!TmpDir!"
    mkdir "!TmpDir!"
    
    ffmpeg -i "%DirDatos%%FName%.mp3" -map 0 -f segment -segment_time 600 -c copy "!TmpDir!%FName%_%%03d.mp3"
    
    set /a NumFch=0
    for %%l in ("!TmpDir!%FName%_*.mp3") do set /a NumFch+=1
    
    set /a NumPart=0
    for %%l in ("!TmpDir!%FName%_*.mp3") do (
        set /a NumPart+=1
        echo [!YYYYMMDD_HH24_MI_SS!] Transcribiendo parte !NumPart! de !NumFch! ...
        curl -s --request POST ^
             --url https://api.openai.com/v1/audio/transcriptions ^
             -H "Authorization: Bearer !OPENAI_API_KEY!" ^
             -H "Content-Type: multipart/form-data" ^
             -F file=@"%%~fl" ^
             -F prompt="Parte !NumPart! de !NumFch!." ^
             -F model="whisper-1"
        echo.
    )
    rmdir /S /Q "!TmpDir!"
goto :eof

:Whisper
    curl -s --request POST ^
         --url https://api.openai.com/v1/audio/transcriptions ^
         -H "Authorization: Bearer !OPENAI_API_KEY!" ^
         -H "Content-Type: multipart/form-data" ^
         -F file=@"%~1" ^
         -F prompt="%~2" ^
         -F model="whisper-1"
goto :eof

:ObtieneFecha
	for /f "tokens=2 delims==" %%a in ('wmic OS Get localdatetime /value') do set "dt=%%a"
	set "YYYY=!dt:~0,4!" & set "MM=!dt:~4,2!" & set "DD=!dt:~6,2!"
	set "HH24=!dt:~8,2!" & set "MIN=!dt:~10,2!" & set "SEG=!dt:~12,2!" & set "CENT=!dt:~15,2!"
	set "YYYYMMDDHH24MISSCE=!YYYY!!MM!!DD!!HH24!!MIN!!SEG!!CENT!"
	set "YYYYMMDD_HH24_MI_SS=!YYYY!-!MM!-!DD! !HH24!:!MIN!:!SEG!"
goto :eof

:help
    echo !ESC![44mDownload Video Youtube v1.2.0!ESC![0m
    echo USAGE: Download_Video_Youtube.bat [MODE] "[URL]" "[OptionalName]"
    exit /b 1
