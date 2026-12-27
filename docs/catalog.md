# 상품 자료 보관과 복원

운영자가 편집을 끝낸 판매자 자료 폴더 하나를 한 상품으로 가져온다. [개발 DB 준비](../README.md#시작하기) 후 실행한다. 네이버 로그인·자동 탐색·URL 다운로드는 수행하지 않는다. 실제 판매 자료를 저장소에 커밋하지 않는다.

## 시험 자료 만들기

아래 명령은 저장소 루트에서 가상 상품 한 건과 단색 PNG 두 개를 만든다. 경로 충돌 시 새 폴더를 사용한다. 같은 파일을 서로 다른 위치에 놓는 사례를 함께 시험한다.

```bash
export BUNDLE="$PWD/artifacts/bundle"
mkdir -p "$PWD/artifacts" && mkdir -m 700 "$BUNDLE"
cp docs/examples/catalog/manifest.json "$BUNDLE/"
pnpm --filter @1dragon/api exec node -e '
const sharp = require("sharp")
for (const [name, height] of [["cover", 64], ["detail", 4096]]) {
  sharp({create: {width: 64, height, channels: 3, background: "blue"}})
    .png().toFile(process.env.BUNDLE + "/" + name + ".png")
}'
pnpm --filter @1dragon/api catalog import "$BUNDLE"
```

같은 명령으로 다시 가져오면 `snapshotId`가 같다. 판매가나 사진 내용을 바꾸면 새 ID가 생긴다. 원래 버전으로 되돌리면 기존 ID를 재사용하며 시도는 매번 기록한다.

## 실제 자료 준비

[입력 예시](examples/catalog/manifest.json)를 복사하고 [공유 스키마](../packages/shared/src/schemas/catalog.ts)에 맞춰 입력한다. 출처 주소와 설명에는 인증정보·개인정보를 포함하지 않는다. HTML은 실행하지 않고 원문으로 저장한다.

- `source`는 `naver` 또는 `domeggook`이다. `storeId`와 `productId`는 판매처의 문자열 식별자다. 네이버는 채널 상품번호를 사용하며 원상품번호는 `originProductId`로 분리한다. `salePrice`, `discountPrice`, `supplyPrice`는 각각 판매가, 할인가, 공급가를 원 단위로 나타낸다.
- `images`는 원본에 등장한 순서대로 작성한다. `thumbnail`, `representative`, `additional`, `detail`, `option`을 구분한다. 하나의 파일이 여러 위치에 등장하면 각 위치를 따로 입력한다. 옵션 사진의 `optionId`는 `options`의 ID와 맞아야 한다.
- 상세 사진의 실제 개수를 별도로 세어 `detailImageCount`에 입력한다. 확인 전에는 `null`이다. 텍스트로만 설명하는 상품은 0과 `detailText`를 함께 기록한다. `detailHtml`은 선택 항목이며, 프로그램이 HTML의 이미지 목록을 추론하지 않는다.
- 사진별 `rights` 기본값은 `unknown`이다. `licensed`에는 `rightsEvidence`가 필요하다. 참조를 입력한 것만으로 사용 범위가 검증되지는 않는다.
- 파일은 폴더 내부의 상대 경로로 지정한다. 각 파일은 32 MiB 이내, 단일 이미지 JPEG·PNG·WebP, 최대 8천만 픽셀까지 지원한다. 경로 이탈, 심볼릭 링크, 깨진 파일은 해당 배치의 실패로 기록한다. 입력과 저장소 폴더는 서로 분리하고 가져오는 동안 수정하지 않는다.

## 결과와 재시도

성공 시 CLI의 마지막 JSON에 `snapshotId`와 상태, 선언한 이미지 위치 수 `declared`, 저장한 위치 수 `stored`, 상세 이미지 예상 수와 저장 수가 나온다. 동일 원본 파일 수와 배치 수는 다를 수 있다.

| 종료 코드 | 의미 | 조치 |
| --- | --- | --- |
| 0 | COMPLETE | 입력 목록 기준으로 파일이 저장됐다. 외부 판매 자료와 일치하는지는 별도 대조한다. |
| 2 | PARTIAL | `issues`와 `failures`의 0부터 시작하는 위치를 확인하고 누락을 보완해 같은 폴더를 재입력한다. |
| 1 | 실행 실패 | 형식, 권한, 저장소 또는 DB 연결을 확인한다. |

```bash
pnpm --filter @1dragon/api catalog restore "<snapshotId>" "$PWD/artifacts/restored"
```

복원 결과의 `snapshot.json`에는 최초 자료와 위치별 해시·오류가 들어 있다. `manifest.json`과 순번으로 저장한 파일은 다시 가져올 수 있다. 누락본은 오류 위치를 유지하며 손상된 저장 파일은 복원에 실패한다. 기존 폴더는 덮어쓰지 않는다.

## 운영 조건

`CATALOG_STORAGE`에 전용 비공개 절대 경로를 설정한다. S3 호환 저장소를 쓸 때는 `s3`를 지정하고 `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`과 필요한 경우 `S3_REGION`을 환경에서 제공한다. 조건부 쓰기와 읽기가 가능해야 한다. 동일 DB에서 저장소를 전환할 때는 기존 객체를 먼저 이관한다. 운영자 전용 단일 신뢰 영역이며 외부 사용자에게 CLI나 버킷을 공개하지 않는다.

## 통합 검증

판매 자료가 없는 전용 PostgreSQL 테스트 DB만 사용한다. 테스트는 임시 상품 행을 남긴다. 아래 명령에서 `CATALOG_TEST_DATABASE_URL`은 빈 테스트 DB 주소로 미리 설정한다.

```bash
DATABASE_URL="${CATALOG_TEST_DATABASE_URL:?}" pnpm --filter @1dragon/api exec drizzle-kit migrate --config=drizzle-kit.config.ts
pnpm --filter @1dragon/api test catalog
```

[통합 테스트](../apps/api/src/infrastructure/persistence/repositories/catalog.integration.test.ts)는 동시 저장, 파일 누락과 복원, 반복 입력, 가격 변경, 이미지 교체와 판매처 분리를 확인한다. 모의 S3와 로컬 파일 검증 결과는 구분한다.
