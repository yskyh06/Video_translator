# Local Video Translator

Windows에서 동영상 프레임의 자막을 OCR로 읽고, 로컬 번역 모델로 번역해 브라우저 오버레이에 표시하는 베타 프로젝트입니다.

현재 버전은 **Beta 1**입니다. YouTube 확장 프로그램과 로컬 서버를 함께 사용하는 live 경로와, 로컬 동영상 파일을 처리하는 개발용 경로를 모두 제공합니다.

## 주요 기능

- PaddleOCR 기반 영상·이미지 OCR
- PP-OCRv6 small detection/recognition 및 언어별 recognition 모델 선택
- 시간축 text tracking, multiline grouping, ROI 추천 및 adaptive crop
- 장면 이동 기반 보조 점수와 subtitle classification/profile
- Hy-MT2 1.8B/7B 로컬 번역 provider
- OCR·번역 모델 다운로드/업데이트를 포함한 PySide6 데스크톱 UI
- YouTube content script의 live frame 캡처, localhost OCR ingest, 번역 overlay
- 숫자·기호만 있는 명백한 noise의 번역 전 필터링

## 처리 흐름

```text
YouTube <video> ── content.js ──> local_server.py /frame
                                      │
                                      ├─ live OCR → tracking → grouping
                                      └─ local translation → overlay

local video ──> chunk_processor / pipeline_runner ──> JSON 결과
```

OCR 좌표는 원본 video intrinsic 좌표를 사용합니다. 브라우저 표시 크기와 혼동하지 않도록 ROI도 `[x1, y1, x2, y2]` 원본 좌표로 지정합니다.

## 요구 사항

- Windows 10/11 64-bit
- Python 3.12
- NVIDIA GPU 사용 시 CUDA와 호환되는 Paddle/PyTorch 설치
- 모델을 실행할 디스크 공간과 VRAM
- YouTube live 사용 시 Chrome/Edge 개발자 모드

프로젝트는 이미 준비된 가상환경을 분리해서 사용합니다.

| 환경 | 용도 |
| --- | --- |
| `.venv-ocr` | Paddle/PaddleOCR, OCR worker, live server |
| `.venv-translate` | PyTorch/Transformers, Hy-MT 번역 worker |
| `.venv-1` | PySide6 데스크톱 앱 및 모델 관리 UI |
| `.venv` | 기존 공용/보조 작업 환경 (삭제하지 않음) |

## 빠른 시작

### 데스크톱 앱

```powershell
.\run_desktop_app.cmd
```

또는:

```powershell
.\.venv-1\Scripts\python.exe src\desktop_app.py
```

앱의 모델 관리 화면에서 번역 모델과 OCR detection/recognition 모델을 필요한 경우 다운로드합니다. 모델 파일은 저장소에 넣지 않고 각 라이브러리의 사용자 캐시에 저장합니다.

### live-only 서버

로컬 mp4 없이 YouTube 프레임만 받을 때:

```powershell
.\.venv-ocr\Scripts\python.exe src\local_server.py `
  --output-dir output\live `
  --port 8765 `
  --ocr-lang ko `
  --source-lang auto `
  --target-lang en `
  --translation-python .venv-translate\Scripts\python.exe
```

`--video`를 추가하면 기존 로컬 동영상/chunk 경로도 사용할 수 있습니다. 서버가 실행된 뒤 Edge/Chrome 개발자 모드에서 `extension/` 폴더를 **압축해제된 확장 프로그램 로드**로 등록합니다.

### 단일 이미지/영상 OCR

```powershell
.\.venv-ocr\Scripts\python.exe src\ocr_worker.py `
  --image "C:\path\to\image.png" `
  --lang ko `
  --output output\ocr_results.json
```

```powershell
.\.venv-ocr\Scripts\python.exe src\ocr_worker.py `
  --video "C:\path\to\video.mp4" `
  --lang ko `
  --interval 0.5 `
  --output output\ocr_results.json
```

지원 recognition 언어는 현재 `ja`, `en`, `ko`입니다. 번역 source/target 언어는 데스크톱 UI 또는 서버 옵션에서 선택합니다.

## 모델

| 종류 | 현재 모델 | 실행 환경 |
| --- | --- | --- |
| Text detection | `PP-OCRv6_small_det` | `.venv-ocr` |
| Recognition | `PP-OCRv6_small_rec`, `en_PP-OCRv5_mobile_rec`, `korean_PP-OCRv5_mobile_rec` | `.venv-ocr` |
| Translation | `tencent/Hy-MT2-1.8B`, `tencent/Hy-MT2-7B` | `.venv-translate` |

모델 관리 UI는 모델의 설치 여부만 관리하며, 가상환경을 서로 합치지 않습니다. 7B 모델은 더 많은 VRAM과 메모리를 요구하므로 1.8B 모델과 별도로 선택해 사용합니다.

## 테스트

저장소 루트에서 다음처럼 실행합니다.

```powershell
Set-Location src
..\.venv-ocr\Scripts\python.exe -m unittest discover -s ..\tests
```

테스트는 모델을 실제로 다운로드하지 않는 synthetic/live-client 상태 테스트 중심입니다. 실제 OCR·번역 실행은 각 모델과 GPU 환경에 따라 별도 확인이 필요합니다.

## 생성 파일과 개인정보

- `output/`: OCR, track, motion, profile, translation 및 live 결과
- `TEMP/`: 임시 작업 결과(생성될 수 있음)
- Hugging Face/PaddleX 모델 캐시: 기본적으로 사용자 프로필 아래에 저장
- 영상·프레임·번역 결과에는 원본 콘텐츠와 개인정보가 포함될 수 있으므로 공유 전에 확인합니다.

실제 YouTube 영상은 사용자가 시청·처리할 권한이 있는 범위에서만 사용하고, 다운로드·재배포·공개 저장은 해당 영상의 저작권과 YouTube 약관을 별도로 확인해야 합니다. 이 프로젝트는 제3자 영상에 대한 이용 권리를 부여하지 않습니다.

## 라이선스 및 저작권 검토

### 프로젝트 소스

현재 저장소에는 프로젝트용 `LICENSE` 파일이 없습니다. 따라서 별도 라이선스를 추가하기 전에는 이 프로젝트 소스의 재배포·수정 권한을 오픈소스로 부여한 것으로 간주하지 않습니다. GitHub에 공개할 때 사용할 라이선스(MIT, Apache-2.0 등)는 저작권 보유자가 선택하고 `LICENSE` 파일로 명시해야 합니다.

### 제3자 구성 요소

- [PaddleOCR 라이선스/저장소](https://github.com/PaddlePaddle/PaddleOCR): 프로젝트와 주요 소스는 Apache License 2.0을 따릅니다. 배포 시 Apache 고지와 저작권 문구를 보존해야 합니다.
- [PaddleX 저장소](https://github.com/PaddlePaddle/PaddleX): OCR 모델 관리에 사용하는 PaddleX도 Apache License 2.0으로 배포됩니다.
- [Hy-MT2 1.8B 모델](https://huggingface.co/tencent/Hy-MT2-1.8B) 및 [Hy-MT2 7B 모델 라이선스](https://huggingface.co/tencent/Hy-MT2-7B/blob/main/LICENSE.txt): Tencent가 제공하는 Apache License 2.0 모델입니다. 모델 가중치를 재배포할 때 해당 `LICENSE.txt`와 모델 카드의 조건을 함께 확인합니다.
- [Qt for Python/PySide6 라이선스](https://doc.qt.io/qtforpython-6/licenses.html): Community Edition은 LGPLv3/GPLv3 조건이 적용될 수 있고 상용 Qt 라이선스도 별도로 존재합니다. 데스크톱 실행 파일로 묶어 배포하기 전에는 사용한 PySide6/Qt 구성요소와 동적 링크·고지 의무를 확인해야 합니다.
- [PaddlePaddle](https://github.com/PaddlePaddle/Paddle)와 [PyTorch](https://github.com/pytorch/pytorch/blob/main/LICENSE)는 각각 Apache-2.0 및 BSD 계열 조건을 사용하지만, 실제 wheel에는 추가 third-party 고지가 포함될 수 있습니다.
- Python, OpenCV, Transformers, Hugging Face Hub 및 기타 의존성은 각각의 배포 라이선스를 따릅니다. 현재 저장소에는 의존성 바이너리를 포함하지 않으므로, 배포 패키지 작성 시 실제 설치 버전의 license metadata를 다시 점검해야 합니다.

이 문서는 법률 자문이 아닙니다. 상업 배포, 모델 가중치 동봉, YouTube 콘텐츠 재배포, 또는 PySide6 정적 번들 배포 전에는 각 원문 라이선스와 필요 시 법률 전문가의 검토를 받으세요.

## 알려진 범위

- 번역 provider는 현재 로컬 Hy-MT만 구현되어 있습니다.
- 확장 프로그램은 localhost 서버가 실행 중일 때 동작합니다.
- OCR/translation 모델 품질과 지연 시간은 영상 자막 형태, GPU, 모델 선택에 따라 달라집니다.
- tracker, grouping, chunk 경계 및 live 처리에는 베타 단계의 한계가 있습니다.
