@echo off
SETLOCAL ENABLEDELAYEDEXPANSION

:: UTF8
chcp 65001 >Nul

:: Directorios dinamicos
set "DirScript=%~dp0"
set "DirRaiz=%DirScript%..\"
set "DirDatos=%DirRaiz%Datos\"
set "DirLog=%DirRaiz%Log\"

:: Crear directorios si no existen
if not exist "%DirDatos%" mkdir "%DirDatos%"
if not exist "%DirLog%" mkdir "%DirLog%"

:: Inicio de ejecucion.
call :ObtieneFecha
echo [%YYYYMMDD_HH24_MI_SS%][Download music video to MP3] ... Inicio Operacion por Lotes.

set count=0
for /F "usebackq tokens=1,4,5 delims=;" %%a in ("%DirScript%List Sons.dat") do (
	set /a count+=1
	set "indice=%%a"
	set "url=%%b"
	set "FileMP3=%%c"

	if !count! GTR 1 (
        if not "!url!"=="" if not "!FileMP3!"=="" (
		    echo.
            call :ObtieneFecha
            echo [!YYYYMMDD_HH24_MI_SS!] Procesando #!indice!: "!FileMP3!"
            
		    if exist "%DirDatos%!FileMP3!.mp3" (
			    echo ... El archivo ya existe. Saltando.
		    ) else (
			    echo ... Extrayendo de: !url!
                :: LLAMADA DIRECTA: Ahora veras todo lo que hace yt-dlp en esta misma ventana
			    call "%DirScript%Download_Video_Youtube.bat" 1 "!url!" "!FileMP3!"
                
			    if not exist "%DirDatos%!FileMP3!.mp3" (
				    echo [ERROR] No se pudo generar: "!FileMP3!.mp3"
			    ) else (
                    echo [OK] Finalizado: "!FileMP3!.mp3"
                )
		    )
        )
	)
)

echo.
call :ObtieneFecha
echo [%YYYYMMDD_HH24_MI_SS%][Download music video to MP3] ... Fin de la lista.
Exit /b 0

:ObtieneFecha
	for /f "tokens=2 delims==" %%a in ('wmic OS Get localdatetime /value') do set "dt=%%a"
	set "YYYY=!dt:~0,4!" & set "MM=!dt:~4,2!" & set "DD=!dt:~6,2!"
	set "HH24=!dt:~8,2!" & set "MIN=!dt:~10,2!" & set "SEG=!dt:~12,2!" & set "CENT=!dt:~15,2!"
	set "YYYYMMDD_HH24_MI_SS=!YYYY!-!MM!-!DD! !HH24!:!MIN!:!SEG!"
goto :eof
