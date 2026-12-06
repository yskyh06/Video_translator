# 일본어 화면 자막 번역기

Chrome Manifest V3 확장 프로그램으로, YouTube 화면의 일본어 자막을 로컬 WebGPU OCR과 로컬 TranslateGemma 4B q4 모델로 번역합니다. 현재 단계는 TranslateGemma 단일 엔진의 실사용 검증입니다.

## 현재 구현

- YouTube 플레이어 안에서 자막 영역을 선택하고 PP-OCRv6 Small로 화면을 읽습니다.
- TranslateGemma를 명시적으로 준비한 뒤 자막을 한국어로 번역합니다. 실패 시 다른 번역 엔진으로 조용히 전환하지 않습니다.
- 같은 영상의 짧은 이전 자막을 문맥으로 사용하고, 탐색·페이지 이동·영상 변경 시 인식을 정리합니다.
- 모델과 프레임은 로컬에서 처리합니다. 자막 이미지나 번역 결과를 서버에 업로드하지 않습니다.
- 설정 페이지에서 OCR/TranslateGemma 준비, 프롬프트 확인·수정, 캐시 삭제를 관리합니다.
- 번역 결과가 일본어 그대로이거나 숫자가 빠지면 한 번 재시도하고, 또 실패하면 `[원문]` 표시와 함께 원문 자막을 보여 줍니다.
- 모델 다운로드 목록은 catalog 서버(`/catalog`)에서 받습니다. 서버를 쓸 수 없으면 확장에 내장된 목록을 쓰고, 내려받은 모델 크기가 목록과 다르면 캐시를 지웁니다.

## 구성

| 부분 | 위치 | 역할 |
|---|---|---|
| Chrome 확장 | `src/`, `public/` | OCR, 로컬 번역, 자막 표시 (모든 처리가 브라우저 안) |
| catalog 서버 | `server/`, `Dockerfile` | `GET /catalog` 모델 목록, `GET /health` 상태·배포 커밋. 의존성 없음 |
| 공유 규칙 | `src/catalog.ts`, `src/bundled-catalog.ts` | 목록 검증 규칙과 목록 원본 (확장과 서버가 함께 사용) |
| 테스트 | `scripts/check-*.mjs` | 가짜 모델·가짜 fetch로 실행. 실제 모델·네트워크·GPU 없음 |
| CI/CD | `.github/workflows/ci.yml`, `scripts/deploy.sh` | 테스트 → 이미지 빌드 → 배포, `/health` 확인 후 실패 시 롤백 |

## 기본 세팅

Node.js 24 이상과 pnpm 11.x가 필요합니다(`corepack enable`로 켤 수 있습니다). 테스트와 서버는 Node 24가 TypeScript를 직접 실행하는 기능을 씁니다. 프로젝트 루트에서 다음을 실행합니다.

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

## catalog 서버 실행

Docker로 실행합니다. 확장은 `http://localhost/catalog`를 읽으므로 80번 포트에 엽니다.

```powershell
docker build -t video-translator-catalog --build-arg GIT_COMMIT=local .
docker run -d --name vt-catalog -p 80:8080 video-translator-catalog
curl.exe http://localhost/health
```

Docker 없이 `node server/index.ts`로도 실행할 수 있습니다(기본 포트 8080, `PORT`로 변경). 서버가 꺼져 있어도 확장은 내장 목록으로 동작합니다. 모델 목록을 바꾸려면 `src/bundled-catalog.ts`를 고쳐 PR로 merge합니다.

## CI/CD

`main`에 push하면 GitHub Actions가 다음 순서로 실행합니다. PR에서는 `test`만 실행합니다.

1. `test`: `pnpm test`. 실패하면 이후 단계는 실행되지 않습니다.
2. `build`: 이미지를 Docker Hub에 `<커밋 SHA>` 태그로 올립니다. Secrets `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN`이 필요합니다.
3. `deploy`: self-hosted runner(Windows, Git Bash, Docker Desktop)에서 `scripts/deploy.sh`가 컨테이너를 교체합니다. 60초 안에 `/health`가 새 커밋을 보고하지 않으면 이전 이미지로 되돌립니다.

self-hosted runner는 배포하는 PC에서 `run.cmd`로 실행합니다. 공개 저장소에서는 Settings → Actions → General에서 외부 기여자의 workflow 실행에 승인을 요구하도록 설정해야 합니다.

## 다음 검증

수동 검증 순서와 현재 위험 요소는 [`docs/PROJECT_STATE.md`](docs/PROJECT_STATE.md)와 [`docs/HANDOFF.md`](docs/HANDOFF.md)에 기록되어 있습니다. TranslateGemma 캐시가 불완전하면 설정에서 기존 모델 캐시를 삭제한 뒤 중단 없이 다시 내려받아야 합니다.
