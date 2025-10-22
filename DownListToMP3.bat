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

:: UTF8
chcp 65001 >Nul

:: Inicio de ejecucion.
call :ObtieneFecha
echo [%YYYYMMDD_HH24_MI_SS%][Download music video to MP3] ... Inicio.

for /F "tokens=1,4,5 delims=;" %%a in ('type "List Sons.dat"') do (
	set /a count+=1
	set /a indice=%%a
	set url=%%b
	set FileMP3=%%c

	rem echo #:!counter:~0,2! son:!son!
	rem echo gpt3 "dame unicamente una url de un video de youtube para esta cancion !son! de !author!"
	rem gpt3 "dame unicamente una url de un video de youtube para esta cancion !son! de !author!"

	if !count! GTR 1 (
		call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download music video to MP3] ... #:!indice! url:'!url!' name:'!FileMP3!'
		if exist "%DirDatos%!FileMP3!.mp3" (
			call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download music video to MP3] ... . ya existe, NO se extrae nuevamente.
		) else (
			call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download music video to MP3] ... . extrayendo.
			for /F "tokens=2 delims=;" %%i in ('start "" /b /w Download_Video_Youtube.bat 1 "!url!"') do (
				rem call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download music video to MP3] ... ... file:%%i.
				if exist %%i (
					rename %%i "!FileMP3!.mp3"
				)
			)
			if not exist "%DirDatos%!FileMP3!.mp3" (
				call :ObtieneFecha && echo [%YYYYMMDD_HH24_MI_SS%][Download music video to MP3] ... ... ERROR: al extraer "%DirDatos%!FileMP3!.mp3".
			)
		)
	)
)
:break

:: Salimos reportando ejecución Ok
call :ObtieneFecha
echo [%YYYYMMDD_HH24_MI_SS%][Download music video to MP3] ... Fin.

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