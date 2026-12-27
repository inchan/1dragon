# 1Dragon

상품 원문과 사진을 보관하고 상세 이미지의 글자를 원본 위치와 함께 추출하는 운영자용 CLI다. 현재 범위는 **수집·복원과 OCR** 두 단계다.

| 명령 | 입력 | 결과 |
| --- | --- | --- |
| `catalog import` | 판매자 자료 폴더 | 상품·옵션과 이미지 순서를 PostgreSQL에 저장하고 원본 파일을 비공개 폴더에 보관한다. |
| `catalog restore` | 수집 버전 ID, 새 폴더 | 원본 바이트와 해시를 대조해 재입력 가능한 폴더를 만든다. |
| `catalog ocr` | 수집 버전 ID | 상세 이미지만 로컬에서 읽고 텍스트·단어 좌표·신뢰도를 PostgreSQL에 보관한다. |

네이버 스마트스토어 자료를 우선한다. 현재 입력은 판매자가 제공한 `manifest.json`과 이미지다. 출처 URL은 기록만 하며 스토어 목록을 자동 탐색하거나 로그인하지 않는다. 외부 모델 API 키는 필요 없다.

## 시작하기

개발 환경은 Node.js 22, pnpm 9.15.0, PostgreSQL 16, Tesseract 5를 기준으로 한다. Ubuntu에서는 아래처럼 OCR 엔진과 테스트에 필요한 글꼴을 설치한다.

```bash
sudo apt-get update
sudo apt-get install -y tesseract-ocr tesseract-ocr-kor tesseract-ocr-eng fonts-noto-cjk fonts-dejavu-core
tesseract --list-langs
```

아래 명령은 저장소 루트에서 로컬 개발 DB를 사용한다. `.env.example`은 변수 목록이며 CLI는 내보낸 환경 변수를 읽는다. 저장소와 입력 자료를 분리하고 실제 상품 파일은 Git에 넣지 않는다.

```bash
pnpm install --frozen-lockfile
docker compose up -d --wait postgres
export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/1dragon
export CATALOG_STORAGE="$PWD/artifacts/private"
pnpm db:migrate
```

[자료 준비와 예제 실행](docs/catalog.md)에 따라 폴더를 준비한다. 수집 결과의 `snapshotId`를 OCR과 복원에 사용한다.

```bash
pnpm -s catalog import "$PWD/artifacts/bundle"
export SNAPSHOT_ID='<snapshotId>'
pnpm -s catalog ocr "$SNAPSHOT_ID"
pnpm -s catalog restore "$SNAPSHOT_ID" "$PWD/artifacts/restored"
```

명령은 JSON을 출력한다. 종료 코드 0은 완료, 2는 일부 누락이나 판독 보류, 1은 실행 실패다. OCR은 판매자 원문과 분리해 저장한다. 판독 결과를 확정된 상품 정보로 간주하지 않는다.

## 검증

```bash
pnpm check
pnpm typecheck
pnpm build
pnpm test
```

`CATALOG_TEST_DATABASE_URL`이 없으면 DB 테스트 두 개를 건너뛴다. [통합 검증](docs/catalog.md#통합-검증)에서는 실제 PostgreSQL과 Tesseract로 수집, 중복 처리, 인식, 복원, 재수집을 확인한다. 빌드 후에는 `node dist/cli.js`로 실행하며 프로젝트 루트의 `migrations/` 폴더를 유지한다.

[개발 지침](AGENTS.md) · [로드맵](docs/ROADMAP.md) · [입력 계약](src/manifest.ts) · [DB 스키마](src/schema.ts)
