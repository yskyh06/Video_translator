# PP-OCRv6 WebGPU 기술 검증 기록

검증일: 2026-07-10

## 환경

- Windows 11
- Chrome 150
- WebGPU adapter: NVIDIA / Turing
- `@paddleocr/paddleocr-js` 0.4.2
- `onnxruntime-web` 1.27.0
- 교차 출처 격리 활성화
- 로컬 HTTPS 동등 보안 컨텍스트에서 검증

Chrome 자동화 보안 정책상 `chrome://extensions`에는 접근하지 못했으므로, 실제 Manifest V3 설치 검증은 사용자가 `dist`를 직접 로드한 뒤 한 번 더 수행해야 한다.

## 입력 이미지

검증 페이지가 Canvas에 생성한 두 줄 일본어 자막:

```text
これは日本語の字幕です
複数行も認識します
```

## 결과

| 항목 | PP-OCRv6 Small | PP-OCRv6 Medium |
|---|---:|---:|
| 검출 provider | WebGPU | WebGPU |
| 인식 provider | WebGPU | WebGPU |
| 최초 초기화 | 약 1.2초 | 약 6.7초 |
| 최초 OCR | 약 4.5초 | 약 2.6초 |
| 준비 완료 후 반복 OCR | 약 0.08초 | 약 0.13초 |
| 일본어 두 줄 인식 | 성공 | 성공 |
| 모델 전환 후 재초기화 | 약 0.45초 | 미측정 |

초기 실행 시간에는 WebGPU 셰이더 준비와 모델 세션 생성 비용이 포함된다. 반복 OCR 수치는 단일 합성 이미지 결과이므로 10분 영상 성능을 의미하지 않는다.

## 관찰 사항

- 두 모델 모두 WASM provider로 조용히 대체되지 않고 WebGPU 세션 생성에 성공했다.
- ONNX Runtime은 일부 형상 관련 노드를 CPU에 할당한다는 경고를 출력했다. 공식 런타임 설명상 성능을 위한 정상적인 배치이며, 검출·인식 provider 자체는 WebGPU다.
- 처음 빌드에는 ONNX Runtime의 `.mjs` 보조 파일이 누락되어 초기화가 실패했다. `.wasm`과 `.mjs`를 모두 확장 프로그램 내부에 복사하도록 수정한 뒤 성공했다.
- PaddleOCR.js의 사용하지 않는 Worker 번들에는 동적 코드 생성이 포함되어 있어 Manifest V3 CSP 위험을 줄이기 위해 배포 결과에서 제거한다.
- SDK 내부의 사용하지 않는 CDN fallback 문자열은 로컬 `/ort/` 경로로 치환한다.

## 다음 검증

1. 사용자가 Chrome 개발자 모드에서 `dist`를 압축해제된 확장 프로그램으로 로드한다.
2. 확장 프로그램 검증 페이지에서 Small 초기화와 기본 이미지 OCR을 실행한다.
3. Medium에서도 반복한다.
4. CSP 오류가 없는지 상세 로그와 Chrome 확장 프로그램 오류 화면을 확인한다.
5. RTX 5070 90W 환경에서 같은 검증을 반복한다.
