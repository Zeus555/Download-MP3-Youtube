@echo off

:: Seteamos ambiente para usar variables retrasadas.
SETLOCAL ENABLEDELAYEDEXPANSION

:: Obtenemos fecha y hora actual.
call :ObtieneFecha

:: Directorios de trabajo.
set DirRaiz=D:\PRC Download Youtube\
set DirScript=%DirRaiz%Script\
set DirDatos=%DirRaiz%Datos\
set DirLog=%DirRaiz%Log\

:: Retorno de carro como variable. 
for /F %%a in ('echo prompt $E ^| cmd') do set "ESC=%%a"

:: ID de ejecucion.
set IdExec=%YYYYMMDDHH24MISSCE%

:: Modo de trabajo.
:: 1 - si descargar solo MP3.
:: 2 - descargar MP3 y transcribir.
:: 3 - descargar MP3 y abrir con VLC.
set /a mode=%~1%

:: Validar que las unicas opciones disponibles sean 1,2 o 3.
if !mode! LSS 0 goto :help
if !mode! GTR 3 goto :help

:: URL del Video de Youtube.
set Url=%~2%

:: Validar parametros de ejecucion.
if "%Url%"=="" (
	echo.!ESC![41mERROR!ESC![0m: debe especificar la URL del video de youtube a procesar.
	call :help
)

:: Extrae el video solicitado.
rem yt-dlp https://youtube.com/shorts/JhmyNySOx7s?si=ozkbcXOfO7XAo2ip

rem set IdExec=2024051317265483

rem del /f /q D:\Herramientas\yt-dlp\*.mp3

if !mode! EQU 3 (
	:: Inicio de ejecucion.
	call :ObtieneFecha
	echo [%YYYYMMDD_HH24_MI_SS%][Download Youtube Video] ... inicio.
	:: Extraer solo el audio de un video de Youtube.
	echo [%YYYYMMDD_HH24_MI_SS%][Download Youtube Video] ... extraer mp3 de video de Youtube.
)


rem yt-dlp -x --audio-format mp3 -o "%IdExec%.mp3" https://youtube.com/shorts/JhmyNySOx7s?si=ozkbcXOfO7XAo2ip
rem yt-dlp -x --audio-format mp3 -o "%IdExec%.mp3" https://youtu.be/p-ecd_Fi3Cw?si=V0D5Hzfx4RJmhIqX
rem yt-dlp -x --audio-format mp3 -o "%IdExec%.mp3" https://youtu.be/V7gRYh1pzUY?si=DRiCa39XGX7uJwug
yt-dlp -x --audio-format mp3 -o "%DirDatos%%IdExec%.mp3" %Url% >Nul
rem echo ERRORLEVEL:%ERRORLEVEL%
if %ERRORLEVEL% EQU 1 (
	echo ERROR: el video no existe en Youtube.
	exit 1
)

if not %ERRORLEVEL% EQU 0 (
	ERROR: al extraer fichero MP3.
	exit 2
)

echo AudioOut;"%DirDatos%%IdExec%.mp3"

:: Abrir en VLC para inspeccionar todo este correcto.
if !mode! EQU 3 (
	call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download Youtube Video] ... abrir con VLC.
	"%DirDatos%%IdExec%.mp3"
	pause
)

:: Enviarlo a Whisper para transcribirlo, en caso el size sea muy grande, fraccionarlo en partes de 25MB.
if !mode! EQU 2 (
	:: Obtener el size del audio.
	call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download Youtube Video] ... obtener el size del MP3.
	for %%a in ("%DirDatos%%IdExec%.mp3") do set /a size=%%~za / 1024 / 1024
	echo El size del fichero es !size!MB.

	:: En caso que el fichero tenga mas de 25MB lo dividimos en partes para que el API de OpenAI pueda procesarlo correctamente.
	if !size! GEQ 25 (
		call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download Youtube Video] ... transcribir MP3 en streaming con Whisper.
		call :SplitMP3
	) else (
		call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download Youtube Video] ... transcribir MP3 con Whisper.
		call :Whisper "%IdExec%.mp3" "Transcribelo al ingles."
	)
)

:: Solo en modos manuales.
if !mode! EQU 3 (
	:: Salimos reportando ejecución Ok
	call :ObtieneFecha
	echo [%YYYYMMDD_HH24_MI_SS%][Download Youtube Video] ... Fin.
	pause
)

Exit 0

:ObtieneFecha
	for /f "tokens=2 delims==" %%a in ('wmic OS Get localdatetime /value') do set "dt=%%a"
	set "YY=%dt:~2,2%" & set "YYYY=%dt:~0,4%" & set "MM=%dt:~4,2%" & set "DD=%dt:~6,2%"
	set "HH24=%dt:~8,2%" & set "MIN=%dt:~10,2%" & set "SEG=%dt:~12,2%" & set "CENT=%dt:~15,2%" & set "MIL=%dt:~15,3%"

	set YYYYMM=%YYYY%%MM%
	set YYYYMMDD=%YYYY%%MM%%DD%
	set YYYYMMDDHH24MISS=%YYYY%%MM%%DD%%HH24%%MIN%%SEG%
	set YYYYMMDDHH24MISSCE=%YYYY%%MM%%DD%%HH24%%MIN%%SEG%%CENT%
	set YYYYMMDDHH24MISSML=%YYYY%%MM%%DD%%HH24%%MIN%%SEG%%MIL%
	set YYYYMMDD_HH24_MI_SS=%YYYY%-%MM%-%DD% %HH24%:%MIN%:%SEG%
	:: Obtiene la fecha en formato EPOCH.
	set /a Y4=0 && set /a M2=0 && set /a D2=0 && set /a H2=0 &&	set /a M2=0 && set /a S2=0
	if %YYYY% GTR 0 set /a "Y4=YYYY"
	if %MM% GTR 0 set /a "M2=MM"
	if %DD% GTR 0 set /a "D2=DD"
	if %HH24% GTR 0 set /a "H2=HH24"
	REM echo entra2
	if %MIN% GTR 0 set /a "MI2=MIN+0"
	if %SEG% GTR 0 set /a "S2=SEG+0"

	REM echo %YYYY%-%MM%-%DD% %HH24%:%MIN%:%SEG% ... %Y4%-%M2%-%D2% %H2%:%MI2%:%S2% ... ((%Y4%-1970)*365 + (%Y4%-1969)/4 + (%M2%-1)*30 + %D2%-1)*86400 + %H2%*3600 + %MI2%*60 + %S2%
	set /a epoch=((%Y4%-1970)*365 + (%Y4%-1969)/4 + (%M2%-1)*30 + %D2%-1)*86400 + %H2%*3600 + %MI2%*60 + %S2%
	REM echo entra4
goto :eof

:: Divide un audio MP3 en partes iguales de 10MB cada uno para ser transcrito por Whisper.
:SplitMP3
	:: Dividir audio en partes iguales de 10MB maximo.
	call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download Youtube Video] ... dividir MP3 en partes de 10MB.
	ffmpeg -i "%IdExec%.mp3" -map 0 -f segment -segment_time 600 -c copy %IdExec%_%%03d.mp3

	:: Enviar cada uno de los audios a Whisper para ser transcritos.
	:: Transcribir audio a texto usando Whisper del api de Openai.
	:: limites del api: 1) hasta 25 mb para ficheros mayores dividirlo.
	call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download Youtube Video] ... transcribir audio con Whisper.
	:: Contar en cuantos ficheros se dividio el fichero original.
	for %%l in (%IdExec%_*.mp3) do set /a NumFch+=1
	:: Recorrer cada uno de los nombres de los ficheros encontrados.
	for %%l in (%IdExec%_*.mp3) do (
		:: Obtener el numero de parte del nombre del fichero.
		for /f "tokens=1-2 delims=_." %%a in ('echo %%l') do set idpart=%%b
		:: Contar la cantidad de ficheros.
		set /a NumPart+=1
		:: En el caso que sea el primer fichero procesado.
		if "!idpart!"=="000" (
			echo Elemento !NumPart! es %%~nxfl 
			curl --request POST ^
			 --url https://api.openai.com/v1/audio/transcriptions ^
			 -H "Authorization: Bearer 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" ^
			 -H "Content-Type: multipart/form-data" ^
			 -F file=@"%%~nxfl" ^
			 -F prompt="Te enviare una serie de ficheros mp3 de una misma conversacion para transcribir, este es el !NumPart! de !NumFch! ficheros en total. Cuando recibas cada uno respondeme 'Recibido', por favor transcribelo al finalizar envio." ^
			 -F model="whisper-1"
			 
			 
			rem This is !NumPart! of !NumFch! files that I will send you from the same conversation. Please transcribe it as I send it to you.
		) else ( 
			echo !NumPart! %%~nxfl 
			curl --request POST ^
			 --url https://api.openai.com/v1/audio/transcriptions ^
			 -H "Authorization: Bearer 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" ^
			 -H "Content-Type: multipart/form-data" ^
			 -F file=@"%%~nxfl" ^
			 -F prompt="Fichero MP3 !NumPart! de !NumFch!." ^
			 -F model="whisper-1"
		)
	)
goto :eof

:: Servicio de transcripcion de audio de OpenAI Whisper.
:Whisper
	set file=%~1
	set prompt=%~2
	curl --request POST ^
	 --url https://api.openai.com/v1/audio/transcriptions ^
	 -H "Authorization: Bearer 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" ^
	 -H "Content-Type: multipart/form-data" ^
	 -F file=@"!file!" ^
	 -F prompt="!prompt!" ^
	 -F model="whisper-1"
goto :eof

:help
echo !ESC![44mDescarga videos de Youtube 1.0.0 @2025.!ESC![0m
echo for: genius Ariel Mairena (AM).
echo Descarga videos de Youtube, extrae su MP3, y usa el servicio de Whisper de OpenAI para transcribir el audio a texto.
echo.
echo !ESC![1;7mParametros:!ESC![0m
echo 	1) MODE: numero que para indicar el comportamiento predefinido.
echo		- 1 para solo descargar a MP3, la respuesta es el nombre del fichero procesado.
echo		- 2 para descargar a MP3 y abrirlo con VLC para inspeccionarlo.
echo		- 3 todos los pasos anteriores, y transcribirlo con Whisper.
echo 	2) URL: direccion https del video en Youtube ya sea en formato corto o largo:
echo 		- "https://www.youtube.com/watch?v={ID}" para videos largos.
echo 		- "https://youtube.com/shorts/JhmyNySOx7s?si={ID}" para videos cortos.
echo 		* donde ID es el identificardor del video en Youtube, siempre se tomara el ID del video luego del igual (^=),
echo 		* precaucion: si tomas directamente del navegador la url, por lo general no tendra este formato, para ello, da click en compartir video,
echo 		* y copias la url de este link.
echo !ESC![1;7mUSO:!ESC![0m
echo 	Download_Video_Youtube.bat [MODE] "[URL]"
exit 1
goto :eof