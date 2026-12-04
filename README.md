# 일본어 화면 자막 번역기

Chrome Manifest V3 확장 프로그램으로, YouTube 화면의 일본어 자막을 로컬 WebGPU OCR과 로컬 TranslateGemma 4B q4 모델로 번역합니다. 현재 단계는 TranslateGemma 단일 엔진의 실사용 검증입니다.

## 현재 구현

- YouTube 플레이어 안에서 자막 영역을 선택하고 PP-OCRv6 Small로 화면을 읽습니다.
- TranslateGemma를 명시적으로 준비한 뒤 자막을 한국어로 번역합니다. 실패 시 다른 번역 엔진으로 조용히 전환하지 않습니다.
- 같은 영상의 짧은 이전 자막을 문맥으로 사용하고, 탐색·페이지 이동·영상 변경 시 인식을 정리합니다.
- 모델과 프레임은 로컬에서 처리합니다. 자막 이미지나 번역 결과를 서버에 업로드하지 않습니다.
- 설정 페이지에서 OCR/TranslateGemma 준비, 프롬프트 확인·수정, 캐시 삭제를 관리합니다.

## 기본 세팅

Node.js와 pnpm 11.x가 필요합니다. 프로젝트 루트에서 다음을 실행합니다.

```powershell
pnpm install --frozen-lockfile
pnpm test
```

`pnpm test`는 TypeScript 검사, 회귀 검사, Vite production build, Chrome MV3 CSP 검사를 모두 실행합니다. `node`가 인식되지 않으면 Node.js를 설치하거나 현재 개발 환경이 제공하는 Node 런타임을 PATH에 추가한 뒤 다시 실행합니다.

빌드 결과는 `dist`에 생성됩니다. 이전 PC의 `node_modules`를 복사하지 말고 `pnpm install --frozen-lockfile`로 현재 PC에서 다시 생성하세요.

## Chrome에서 실행

1. `chrome://extensions`를 엽니다.
2. 개발자 모드를 켭니다.
3. `압축해제된 확장 프로그램을 로드합니다`를 선택하고 이 프로젝트의 `dist` 폴더를 지정합니다.
4. 확장 프로그램 설정에서 PP-OCRv6 Small과 TranslateGemma를 각각 준비합니다. TranslateGemma 모델 캐시는 약 3.1GB가 필요합니다.
5. YouTube watch 페이지에서 확장 프로그램 액션을 한 번 눌러 캡처 권한을 부여한 뒤, 플레이어의 OCR 컨트롤로 인식을 시작합니다.

Chrome에서 확장 프로그램을 다시 빌드한 뒤에는 `dist`를 확장 프로그램 관리 화면에서 새로고침하고, YouTube 페이지도 새로고침하세요.

## 다음 검증

수동 검증 순서와 현재 위험 요소는 [`docs/PROJECT_STATE.md`](docs/PROJECT_STATE.md)와 [`docs/HANDOFF.md`](docs/HANDOFF.md)에 기록되어 있습니다. TranslateGemma 캐시가 불완전하면 설정에서 기존 모델 캐시를 삭제한 뒤 중단 없이 다시 내려받아야 합니다.
