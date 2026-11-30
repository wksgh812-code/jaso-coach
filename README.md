# 자소서 코치 (JasoCoach)

채용공고를 분석해 **기업이 요구하는 역량**을 보여주고, 그 역량 체크리스트를 옆에 띄운 채
**웹에서 바로 자기소개서를 작성·첨삭**하는 서비스입니다. 기획과 로드맵은 [PLAN.md](PLAN.md)에 있습니다.

## 주요 기능
| 화면 | 기능 |
|---|---|
| ① 공고 입력 | 텍스트 붙여넣기, URL 불러오기(자바스크립트·iframe 페이지 포함), **이미지 공고 글자 읽기(AI)** |
| ② 역량 분석 | 핵심 역량(중요도·근거·보여주는 법), 키워드, 인재상, 업무/요건/우대, 맞춤 작성 전략 |
| ③ 자소서 작성 | 글자수·공백제외·바이트, 역량 커버리지, 키워드 사용, **추천 경험 삽입**, **버전 기록·복원**, 첨삭 |
| ④ 면접 대비 | 직무·인성·자소서 꼬리·압박·기업 질문, 질문 의도·답변 팁, 답변 메모 |
| 📂 경험 은행 | STAR로 경험 정리 + 역량 태그 → 모든 지원서에서 재사용 |
| 계정 | 이메일 로그인 → 서버 저장(어느 기기에서든 이어쓰기). 게스트로 쓰던 데이터는 로그인 시 계정으로 이전 |

AI(Claude) 키가 없어도 모든 기능이 규칙 기반 엔진으로 동작합니다. 이미지 글자 읽기만 AI가 필요합니다.

## 로컬 실행
```bash
npm install
npm start                 # http://localhost:3000
```
- DB: `DATABASE_URL`이 없으면 내장 PostgreSQL(PGlite)을 `data/pglite`에 만들어 씁니다. 따로 설치할 필요가 없습니다.
- 헤드리스 브라우저: `npx playwright install chromium`을 한 번 실행하면 자바스크립트로 그려지는 공고 페이지도 불러올 수 있습니다(선택).
- AI: `ANTHROPIC_API_KEY=sk-ant-... npm start`

| 환경변수 | 설명 | 기본값 |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude API 키 | 없음 → 기본 분석 |
| `CLAUDE_MODEL` | 사용할 모델 | `claude-opus-5-5` |
| `DATABASE_URL` | PostgreSQL 접속 주소 | 없음 → PGlite |
| `DATABASE_SSL` | `require` / `disable` 강제 | 자동 판단 |
| `PORT` | 서버 포트 | `3000` |

## 테스트
```bash
npm test                  # 단위 + API 통합(인증, 데이터 격리, 크롤링, OCR 타일링, 내부망 차단)
```

## 배포 (Render)
1. 이 저장소를 GitHub에 올립니다.
2. [Render 대시보드](https://dashboard.render.com)에서 **New → Blueprint**를 누르고 이 저장소를 고르면 `render.yaml`대로 웹 서비스(Docker)와 PostgreSQL이 함께 만들어집니다.
3. 안내에 따라 `ANTHROPIC_API_KEY` 값을 입력하고 **Apply**를 누릅니다.
4. 배포가 끝나면 `https://jaso-coach-xxxx.onrender.com`으로 접속합니다.

> 무료 플랜 참고: 웹 서비스는 15분 동안 요청이 없으면 잠들고, 첫 요청 때 깨어나는 데 30초~1분이 걸립니다. 무료 PostgreSQL은 30일 후 만료되니 실제로 쓰기 전에 유료 플랜이나 외부 DB(Supabase, Neon 등)의 `DATABASE_URL`로 바꾸세요.

## 구조
```
server.js               Express 앱 (API 라우트)
lib/db.js               PostgreSQL / PGlite 연결, 스키마, 본인 문서 CRUD
lib/auth.js             scrypt 비밀번호, DB 세션, HttpOnly 쿠키, 로그인 시도 제한
lib/fetchPosting.js     URL 불러오기 (정적 → 헤드리스 브라우저, 내부망 차단)
lib/images.js           세로로 긴 공고 이미지를 타일로 분할 (sharp)
lib/claude.js           Claude 분석·첨삭·면접 질문·OCR
lib/local*.js           규칙 기반 분석·첨삭·면접 질문
public/                 프론트엔드 (index.html, styles.css, app.js)
Dockerfile, render.yaml 배포 설정
```
