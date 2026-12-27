# 1Dragon

@AGENTS.md

[공통 개발 지침](AGENTS.md)과 [현재 로드맵](docs/ROADMAP.md)을 먼저 읽는다. 이 파일에는 단계별 규칙을 복제하지 않는다.

## 개발 환경

- Node.js 20 이상, pnpm 9.15, Turbo, TypeScript strict. 명세 변경에는 실행 가능한 사례와 테스트를 포함한다.
- API는 Hono, Drizzle, PostgreSQL을 사용한다. 비동기 작업은 기존 BullMQ 및 Redis 연결을 검토한다. 수집 CLI는 독립적으로 실행한다.
- 웹은 React, Vite, TanStack Router와 Query를 사용한다. 기존 기능 경계와 한국어·영어·일본어 번역을 유지한다.
- [실행 및 검증](README.md)과 [수집 절차](docs/catalog.md)를 따른다. 기존 이미지 분석·영상 생성 코드는 호환성을 확인한 뒤 재사용한다.
