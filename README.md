# 1Dragon

판매자가 보유한 상품 설명과 사진을 한 번 저장하고, 검증된 정보로 인스타그램 이미지·짧은 제품 영상·유튜브 광고를 제작하는 프로젝트다.

**지금 실행할 수 있는 기능**은 운영자용 상품 자료 가져오기와 복원이다. 상품 하나의 썸네일, 대표·추가·옵션 사진과 상세 이미지 순서를 보존한다. 원본 파일을 잃어도 저장소와 PostgreSQL에서 특정 버전을 복원할 수 있다. 네이버 실계정 수집과 OCR 기반 자동 제작은 [로드맵](docs/ROADMAP.md)에서 구분해 관리한다.

## 시작하기

Node.js 20 이상, pnpm 9.15.0, PostgreSQL 16을 사용한다. 아래 예시는 저장소 루트에서 비어 있는 **개발용 DB**를 대상으로 실행한다. 기존 운영 DB에 자동으로 적용하지 않는다.

```bash
pnpm install --frozen-lockfile
docker compose up -d --wait postgres
export DATABASE_URL=postgresql://postgres:postgres@localhost:5432/1dragon
export CATALOG_STORAGE="$PWD/artifacts/catalog-private"
pnpm --filter @1dragon/api exec drizzle-kit migrate --config=drizzle-kit.config.ts
```

[상품 자료 형식과 실행 예시](docs/catalog.md)에 따라 `manifest.json`과 이미지가 있는 폴더를 준비한다. 입력과 출력에 절대 경로를 사용한다.

```bash
pnpm --filter @1dragon/api catalog import "$PWD/artifacts/bundle"
# 위 결과의 snapshotId를 사용한다. 복원 대상은 아직 없는 디렉터리다.
pnpm --filter @1dragon/api catalog restore "<snapshotId>" "$PWD/artifacts/restored"
```

상품 수집 CLI에는 Redis, 모델 API 키, 웹 서버가 필요 없다. 기존 앱은 [.env.example](.env.example)을 참고해 API와 웹 환경 변수를 설정하고 `docker compose up -d --wait postgres redis` 후 `pnpm dev`로 시작한다.

기존 웹 로그인을 새 DB에서 사용하려면 [인증 스키마](apps/api/src/infrastructure/auth/schema.ts)의 `user`, `session`, `account`, `verification` 테이블도 준비한다. 위 마이그레이션에는 포함되지 않는다. 상품 수집 CLI는 이 네 테이블을 사용하지 않는다.

## 데이터와 제작 흐름

| 단계 | 보존하는 정보 | 기준 |
| --- | --- | --- |
| 수집 | 상품 식별자, 가격·옵션·원문, 이미지 파일, 배치 순서, 실패 이력 | [수집 명세](openspec/specs/product-ingestion/spec.md) |
| 해석 | 원문 필드, OCR 좌표, 검증된 수치와 조건 | [근거 명세](openspec/specs/product-evidence/spec.md) |
| 기획 | 사실과 문구, 사진과 장면, 채널별 권리의 연결 | [제작 지시서](docs/prompts/creative-brief.md) |
| 제작·검수 | 실제 출력 파일과 채택·보류 사유 | [제품 요구사항](docs/03-product/PRD.md) |

`apps/api`는 Hono, Drizzle, PostgreSQL을 사용한다. `apps/web`은 React와 Vite, `packages/shared`는 Zod 기반 계약을 관리한다. 기존 미디어 작업은 BullMQ와 Redis를 이용한다. 상품 수집과 기존 단일 사진 분석은 독립 실행 경로다.

## 검증

```bash
pnpm --filter @1dragon/api test catalog
pnpm --filter @1dragon/api typecheck:scripts
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
```

실제 DB 왕복은 [격리 DB 검증 절차](docs/catalog.md#통합-검증)를 따른다. 테스트 DB를 명시하지 않으면 해당 테스트를 건너뛴다. 전체 검사에서 기존 오류가 있다면 기준 브랜치와 변경분을 대조한다.

## 작업 안내

- [공통 개발 지침](AGENTS.md) · [현재 문서와 이전 연구](docs/INDEX.md) · [로드맵](docs/ROADMAP.md)
- [기존 미디어 실험 실행법](docs/legacy-media.md) · 외부 모델 호출과 비용이 발생할 수 있다.

## 라이선스

ISC
