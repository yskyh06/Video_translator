@echo off
setlocal

set "ROOT=%~dp0.."
set "EMSDK=%ROOT%\.toolchain\emsdk"
set "OPENCV=%ROOT%\.toolchain\opencv"
set "BUILD=%ROOT%\.build\opencv-csp"
set "CONFIG=%ROOT%\scripts\opencv-paddleocr.config.py"
set "PATH=%ROOT%\.toolchain\python-tools\bin;%ROOT%\scripts\tool-bin;%PATH%"
set "PYTHONPATH=%ROOT%\.toolchain\python-tools"
set "CMAKE_GENERATOR=Ninja"

call "%EMSDK%\emsdk.bat" activate 3.1.64 || exit /b 1
call "%EMSDK%\emsdk_env.bat" || exit /b 1

"%EMSDK%\python\3.13.3_64bit\python.exe" "%OPENCV%\platforms\js\build_js.py" "%BUILD%" ^
  --opencv_dir "%OPENCV%" ^
  --build_wasm ^
  --disable_single_file ^
  --simd ^
  --clean_build_dir ^
  --config "%CONFIG%" ^
  --build_flags="-s DYNAMIC_EXECUTION=0 " ^
  --cmake_option=-DBUILD_opencv_calib3d=OFF ^
  --cmake_option=-DBUILD_opencv_dnn=OFF ^
  --cmake_option=-DBUILD_opencv_features2d=OFF ^
  --cmake_option=-DBUILD_opencv_flann=OFF ^
  --cmake_option=-DBUILD_opencv_objdetect=OFF ^
  --cmake_option=-DBUILD_opencv_photo=OFF ^
  --cmake_option=-DBUILD_opencv_video=OFF ^
  --cmake_option=-DBUILD_EXAMPLES=OFF ^
  --cmake_option=-DBUILD_TESTS=OFF ^
  --cmake_option=-DBUILD_PERF_TESTS=OFF

exit /b %ERRORLEVEL%
