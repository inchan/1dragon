# 상품 자료 보관과 복원

운영자가 편집을 끝낸 판매자 자료 폴더 하나를 한 상품으로 가져온다. [개발 DB 준비](../README.md#시작하기) 후 실행한다. 네이버 로그인·자동 탐색·URL 다운로드는 수행하지 않는다. 실제 판매 자료를 저장소에 커밋하지 않는다.

## 시험 자료 만들기

아래 명령은 가상 상품 한 건과 PNG 두 개를 만든다. 이미 같은 이름의 폴더가 있으면 다른 경로를 사용한다. 예제는 원본 저장과 OCR까지 실행한다.

```bash
(
set -eu
export BUNDLE="$PWD/artifacts/bundle"
mkdir -p "$PWD/artifacts"
mkdir -m 700 "$BUNDLE"
cp docs/examples/catalog/manifest.json "$BUNDLE/"
node --input-type=module <<'JS'
import sharp from 'sharp'
const dir = process.env.BUNDLE
const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="920" height="320">
<rect width="100%" height="100%" fill="white"/>
<g font-family="Noto Sans CJK KR" font-size="64">
<text x="60" y="120">장갑 100매</text>
<text x="60" y="240">판매 가격 4,900원</text>
</g></svg>`)
await sharp(svg).png().toFile(dir + '/detail.png')
await sharp(svg).resize(200).png().toFile(dir + '/cover.png')
JS
result=$(pnpm -s catalog import "$BUNDLE")
echo "$result"
id=$(node -p 'JSON.parse(process.argv[1]).snapshotId' "$result")
pnpm -s catalog ocr "$id"
)
```

같은 명령으로 다시 가져오면 `snapshotId`가 같다. 판매가나 사진 내용을 바꾸면 새 ID가 생긴다. 원래 버전으로 되돌리면 기존 ID를 재사용하며 시도는 매번 기록한다.

## 실제 자료 준비

[입력 예시](examples/catalog/manifest.json)를 복사하고 [입력 스키마](../src/manifest.ts)에 맞춰 입력한다. 출처 주소와 설명에는 인증정보·개인정보를 포함하지 않는다. HTML은 실행하지 않고 원문으로 저장한다.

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
pnpm -s catalog restore "<snapshotId>" "$PWD/artifacts/restored"
```

복원 결과의 `snapshot.json`에는 최초 자료와 위치별 해시·오류가 들어 있다. `manifest.json`과 순번으로 저장한 파일은 다시 가져올 수 있다. 누락본은 오류 위치를 유지하며 손상된 저장 파일은 복원에 실패한다. 기존 폴더는 덮어쓰지 않는다.

## 상세 이미지 OCR

```bash
pnpm -s catalog ocr "$SNAPSHOT_ID"
```

- `details`는 원본 `images` 중 `detail` 위치만 담는다. 각 위치에는 0부터 시작하는 원래 순번, SHA-256, 인식 텍스트와 오류가 있다. 판매자가 제공한 `detailText`는 별도 필드로 보존한다.
- 같은 이미지와 같은 엔진 설정은 여러 상품이나 가격 변경 버전에서 재사용한다. 동시에 같은 원본을 요청하면 인식 연산은 중복될 수 있지만 결과 행은 한 건으로 유지한다. 인식 전에 보관 파일의 바이트 수와 해시를 확인한다. `OCR_LANG`의 기본값은 `kor+eng`이다. 학습 데이터나 전처리를 교체하면 `OCR_REVISION`을 올려 새 결과를 저장한다. 기본값은 `1`이다.
- `catalog_ocr.words`는 단어별 `text`, `left`, `top`, `width`, `height`, `confidence`를 담는다. 원점은 원본 픽셀의 왼쪽 위이며 신뢰도 범위는 0~100이다. 공백은 인식 단어와 줄 경계에 맞춰 구성된다.
- 자동 레이아웃 판독에 글자가 없을 때만 희소 텍스트 모드로 한 번 더 읽는다. 긴 이미지는 높이 8,192픽셀씩 나누고 경계 양쪽 256픽셀을 더 읽는다. 줄 중심이 들어간 구간에 한 번 배치한다. 글자가 매우 크거나 경계에서 줄 구성이 달라지면 원본과 대조한다. 최대 너비는 32,767픽셀이며 이미지별 인식 시간 한도는 120초다.
- 수집 누락은 원래 오류 코드를 유지한다. 손상·유실은 `INVALID_ASSET`, 인식 실패는 `OCR_FAILED`, 인식된 글자가 없으면 `NO_TEXT`다. 하나라도 있으면 종료 코드 2다. 실패한 인식은 다음 실행에서 재시도한다. 빈 판독은 저장되므로 다시 분석할 때는 리비전을 바꾼다. 수집 자체가 일부 누락이면 OCR이 성공해도 전체 상태는 `PARTIAL`이다.

원본과 판독 결과를 대조하려면 CLI가 출력한 버전과 엔진을 사용한다. 아래 예제는 `psql`에서 실행하며 두 값은 직접 입력한다.

```sql
\prompt 'snapshotId ' snapshot_id
\prompt 'engine ' engine
SELECT p.position, p.sha256, o.text, o.words
FROM catalog_placements p
JOIN catalog_snapshots s ON s.id = p.snapshot_id
LEFT JOIN catalog_ocr o ON o.sha256 = p.sha256 AND o.engine = :'engine'
WHERE p.snapshot_id = :'snapshot_id' AND s.manifest->'images'->p.position->>'role' = 'detail'
ORDER BY p.position;
```

## 기존 자료와 저장소

`CATALOG_STORAGE`에는 운영자 전용 비공개 로컬 폴더의 절대 경로를 지정한다. 이전 버전에서 원격 객체 저장소를 썼다면 변경 전 원본을 같은 `catalog/<sha256>` 키 구조로 이관하고 복원 결과를 대조한다. 이 CLI는 원격 파일을 이동하거나 삭제하지 않는다.

신규 DB는 상품·버전·이미지·배치·시도·OCR 테이블 6개를 사용한다. 이전 수집용 SQL과 적용 시각을 유지해 수집 테이블이 있는 DB에서는 OCR 테이블만 추가한다. 기존 서비스 테이블을 삭제하지 않는다. 누락 경로를 버전 비교에서 제외하므로 이전 버전에서 실패한 자료는 다시 입력할 때 새 ID가 한 번 생길 수 있다. 변경 전 백업과 별도 복제본 검증을 권장한다.

## 통합 검증

운영 자료가 없는 전용 PostgreSQL DB를 사용한다. 검증용 행이 남는다. 기본 검사와 동일한 Tesseract 언어 데이터와 글꼴이 필요하다.

```bash
export CATALOG_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/catalog_test
DATABASE_URL="$CATALOG_TEST_DATABASE_URL" pnpm db:migrate
pnpm test
```

[수집 테스트](../src/catalog.integration.test.ts)는 가상 상품 11건과 가격 변경·파일 교체·누락·동시 저장을 검증한다. [CLI 테스트](../src/ocr/cli.integration.test.ts)는 합성 한글 이미지를 수집한 뒤 입력을 지우고 OCR·복원·재입력을 검증한다.
