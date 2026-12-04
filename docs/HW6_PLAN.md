# HW6 계획: 일본어 화면 자막 번역기 (로컬 전용 Chrome 확장)

작성 2026-12-04 · 마감 2026-12-09 23:59 · 코드보다 먼저 쓴 계획 (HW6 Step 0)

## 한 줄 설명

YouTube 영상에 박힌 일본어 자막을 브라우저 안에서 OCR하고, 로컬 번역 모델로 한국어 자막을 띄우는 Chrome 확장.
자막·화면은 브라우저 밖으로 나가지 않는다. Docker 서버는 **모델 다운로드 목록**과 `/health`만 제공한다.

## 구성

```
Chrome 확장 (사용자 PC, WebGPU)                 Docker 서버 (VM)
 content  : 영상 캡처, 영역 선택, 자막 표시       GET /catalog  모델 목록(JSON)
 offscreen: PP-OCR -> 자막 재구성 -> 번역 LLM      GET /health   상태·커밋·목록 버전
 popup/settings: 모델 선택·다운로드 ──목록 조회──>  catalog.json (이미지에 포함, 서버에서 갱신)
 모델 파일: 목록의 주소(huggingface.co)에서 브라우저 캐시로 직접 다운로드
```

## 순수 로직 모듈 (DB·네트워크 없이 테스트)

| 모듈 | 상태 | 역할 |
|---|---|---|
| `src/subtitle-reconstruction.ts` | 있음 | OCR 줄 → 자막 단위 재구성, 숫자만 있는 줄 제거 |
| `src/translation-prompt.ts` | 있음 | 프롬프트 검증(예약 토큰·6,000자 제한) |
| `src/translation-check.ts` | 새로 | 번역 결과 검증과 대체 동작 결정 |
| `src/catalog.ts` | 새로 | 모델 목록 검증, 서버 → 내장 목록 대체 |
| `server/catalog.ts` | 새로 | 서버 쪽 목록 검증 (확장과 같은 규칙 공유) |

## 테스트로 고정할 규칙 ("X이면 Y여야 한다")

| # | 규칙 | 테스트 파일 |
|---|---|---|
| 1 | 번역 결과가 원문과 같거나, 일본어가 있는데 한글이 하나도 없으면 → `untranslated`로 거부한다 | `translation-check` |
| 2 | 원문의 숫자(시각·금액 등)가 번역 결과에 없으면 → `missing_number`로 거부한다 | `translation-check` |
| 3 | LLM이 빈 문자열·공백만 내거나 예외를 던지면 → 한 번만 재시도하고, 또 실패하면 원문 자막을 그대로 표시한다 (`fallback_source`) | `translation-check` |
| 4 | 목록 항목에 크기·SHA-256 해시가 없거나 주소가 허용 도메인(`huggingface.co`)이 아니면 → 그 항목을 버리고 버린 개수를 기록한다 | `catalog` |
| 5 | 서버가 응답하지 않거나(시간 초과) 목록이 JSON이 아니거나 유효 항목이 0개면 → 확장에 내장된 목록을 쓴다 | `catalog` |
| 6 | 다운로드한 모델의 크기가 목록과 다르면 → 캐시를 지우고 `size_mismatch` 오류를 보인다 | `catalog` |
| 7 | 숫자만 있는 OCR 줄(예: `12 34`)은 → 번역에 보내지 않는다 (`2004年`, `07:47発`은 보낸다) | 기존 `check-subtitle-reconstruction` |

새 규칙(1–6)은 각각 `test:` 커밋(실패하는 테스트) → `feat:` 커밋(최소 구현) 순서로 남긴다.

## LLM 사용 위치와 대체 동작

- **LLM 호출:** offscreen 문서의 로컬 번역 모델(현재 TranslateGemma 4B q4, WebGPU). 자막 하나에 한 번 호출.
- **테스트에서 LLM을 부르지 않는 방법:** 검증·재시도 로직은 `generate(prompt) => Promise<string>` 함수를 인자로 받는다. 테스트는 가짜 함수를 넘긴다. CI에는 GPU·모델·키가 필요 없다.

| LLM이 이렇게 하면 | 제품은 이렇게 한다 | 고정하는 테스트 |
|---|---|---|
| 일본어를 그대로 돌려줌 | 공식 형식으로 한 번 재시도 → 실패 시 원문 표시 | 규칙 1, 3 |
| 숫자를 빠뜨리거나 바꿈 | 결과 거부 → 원문 표시 | 규칙 2 |
| 빈 결과·예외·로드 실패 | 한 번 재시도 → 원문 표시, 오류 표시 | 규칙 3 |
| 서버 목록이 깨짐·서버 다운 | 내장 목록으로 계속 동작 | 규칙 5 |

- **보이게 하기:** 호출 수, 재시도 수, 거부 수(이유별), 원문 대체 수를 popup에 표시한다. 자막 내용은 기록하지 않는다. 보고서에 이 숫자를 쓴다.
- **실제 모델 확인:** 가짜 응답으로 전부 통과한 뒤, 실제 영상에서 한 번 돌려 거부율을 확인하고 규칙이 맞지 않으면 테스트부터 고친다 (튜토리얼 p.24).

## DevOps (Docker + GitHub Actions)

- `test` 작업: `pnpm install --frozen-lockfile && pnpm test` (TypeScript, 규칙 테스트, 확장 빌드, MV3 CSP 검사, 서버 테스트).
- `build` 작업 `needs: test`: 서버 이미지 빌드 → Docker Hub push (태그 = 커밋 SHA).
- `deploy` 작업 `needs: build`: SSH로 VM 접속 → pull → 이전 컨테이너 교체 → `/health`의 `commit`이 새 SHA일 때까지 대기, 실패하면 이전 이미지로 되돌림.
- Secrets: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN`, `VM_HOST`, `VM_USER`, `VM_SSH_KEY`. LLM 키는 없음.
- 확장 zip은 같은 실행에서 artifact로 올려 README의 설치 안내에 쓴다.
- 저장 데이터: 서버는 사용자 데이터를 저장하지 않는다. 목록은 이미지에 포함되므로 재배포로 사라지지 않는다.

## 에이전트 / GitHub

- `AGENTS.md`에 TDD 순서(테스트 → 실패 확인 → 구현 → 통과)와 커밋 규칙(`test:` → `feat:`)을 추가한다.
- 작업은 `feat/hw6-*` 브랜치에서 하고 PR로 `main`에 병합, PR에서 CI가 돌게 한다.
- 마지막에 서브에이전트 3개(정확성·보안·배포) 리뷰 → 받아들인 지적마다 실패 테스트 → 수정, 두 커밋.

## 범위 밖

- 모델 교체(PLaMo 3 Translate 2B 후보)는 기존 probe로 같은 문장을 비교해 확실히 나을 때만 한다. 과제 채점과는 관계없다.
- 사용자 계정, 서버 쪽 번역, 클라우드 LLM은 만들지 않는다.

## 미확인

- 교수님이 "Chrome 확장 + 목록 서버" 구성과 "저장 데이터 없음"을 인정하는지.
- VM의 Docker 설치 상태와 열 수 있는 포트.
