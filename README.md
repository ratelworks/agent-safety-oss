# agent-safety-oss

[![CI](https://github.com/ratelworks/agent-safety-oss/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ratelworks/agent-safety-oss/actions/workflows/ci.yml)
[![CodeQL](https://github.com/ratelworks/agent-safety-oss/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/ratelworks/agent-safety-oss/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.12-brightgreen)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/MCP-2026--07--28-purple)](https://modelcontextprotocol.io)
[![Release](https://img.shields.io/badge/release-v2.4.0-blue.svg)](./CHANGELOG.md)
[![Tools](https://img.shields.io/badge/MCP%20tools-94-orange.svg)](./docs/IDENTITY.md)

**건설현장의 법정 안전문서 작성을 더 빠르고 정확하게.** 산안법·기준규칙·중처법·KOSHA 기술지원규정(가이드)을 기반으로 안전관리자와 현장소장의 문서 작성과 검토를 돕는 오픈소스 도구입니다.

[정체성](./docs/IDENTITY.md) · [Claude Desktop 설정](./docs/SETUP_CLAUDE_DESKTOP.md) · [Codex CLI 설정](./docs/SETUP_CODEX.md) · [데이터 출처](./docs/DATA_SOURCES.md) · [기술 상세 (운영 온톨로지)](./docs/OPERATIONAL-ONTOLOGY.md)

---

**목차** — [한 눈에](#한-눈에--안전관리자가-받는-가치) · [왜 필요한가](#왜-필요한가) · [무엇이 들어 있나](#무엇이-들어-있나) · [시작하기](#시작하기) · [사용 예시](#사용-예시) · [자동작성 흐름](#어떻게-동작하나--자동작성-흐름) · [현장 운영 흐름](#현장-운영-흐름) · [착공 전 의무·발주처·시행예정 개정](#착공-전-의무--발주처별-기준과-시행예정-개정) · [공공 데이터 연결](#공공-데이터-연결) · [근거 등급과 검수](#신뢰성--근거-등급과-검수) · [검증 상태](#검증-상태) · [현재 한계](#현재-한계) · [기술 상세](#기술-상세--온톨로지-설계) · [기여](#개발--기여) · [라이선스](#라이선스)

---

## 한 눈에 — 안전관리자가 받는 가치

> CLI(명령어 입력) 환경이 익숙하지 않아도 됩니다. AI 비서 (Claude Desktop · OpenAI Codex CLI) 가 본 도구를 호출해서 다음을 자동으로 해 줍니다.

| 사용자가 하는 일 | AI 비서가 자동으로 해 주는 일 |
|---|---|
| "**오늘 굴착 작업 TBM 만들어줘**" 한 줄 요청 | 적용 KOSHA 가이드 5건 + 법령 6건 + 위험 3건 + 통제 16건 자동 발견 → 검토용 초안 자동 작성 → 빠진 필수 항목 자동 검출 |
| "**추락 산재 발생 보고**" 요청 | 산안법 §54·§57 등 법령 자동 인용 + 사고조사 기술지침 자동 인용 + 시간순 제출 순서 안내 |
| "**MSDS 비치대장**" 요청 | 산안법 §114·§115 + KOSHA 화학물질 경고표지 가이드 + 보호구 자동 표시 |
| "**농어촌공사 발주 45억 공사, 착공 전에 뭘 챙겨야 해?**" 질문 | 공사금액·규모로 갈리는 선임·계획서·기술지도·산업안전보건관리비 의무를 가리고, 발주처에 따라 달라지는 것(건설사고 통보 · 일요일 공사 제한 · 착공신고서 · 발주기관 자체 기준)을 근거와 함께 따로 표시 |
| "**산안법 72조, 앞으로 바뀌는 게 있어?**" 질문 | 지금 시행 중인 조문 뒤에 공포됐지만 아직 시행 전인 개정을 시행일·달라지는 줄과 함께 표시 |

**누구를 위한 것인가:**

- **안전관리자** — TBM·위험성평가·작업계획서·MSDS 대장·사고보고서 초안 작성, 법령·KOSHA Guide·양식·보존기간 일괄 확인, LLM 작성 문서의 법령 인용·필수 항목 검수
- **현장소장** — 오늘 작업의 위험·보호구·작업 전 조치·작업허가 필요 여부 확인, 사고 발생 시 보고 순서와 제출 문서를 시간순으로 확인
- **신규 담당자** — 전임자의 폴더와 기억에 묶인 맥락을 `profile` · `drafts` · `documents` · `photos` · `issues` · `actions` · `reports` 로 이어받기

**작성 주체는 안전관리자, AI 비서는 옆에서 보조** (법적 판단·서명·제출 책임은 사람). 본 도구가 의무 문서를 자동 생성하더라도 결재 전 안전관리자 검토는 필수입니다.

![브라우저 입력 폼 — 법령 근거·KOSHA 가이드가 자동 채워진 작성 화면과 실시간 미리보기](./docs/assets/viewer-form.png)

*`npx -y agent-safety-oss viewer` 한 줄로 뜨는 브라우저 입력 폼 — 적용 법령 조문·보존기간·결재선이 자동 채워지고, 오른쪽에 문서 초안이 실시간 미리보기됩니다. ([B. 브라우저 입력 폼](#b-브라우저-입력-폼--ai-비서cli-불필요) 참조)*

## 왜 필요한가

건설 현장의 안전관리 자료는 보통 이렇게 흩어져 있습니다.

```text
법령 조문 · KOSHA Guide · 위험성평가표 · TBM 일지 · 작업계획서
작업허가서 · MSDS · 현장 사진 · 개선조치 · 보고서
```

자료는 존재하지만 서로 연결되지 않으면, 안전관리 품질은 시스템보다 담당자의 경험과 기억에 의존합니다. `agent-safety-oss`는 이 자료들을 다음 사슬로 연결합니다.

```text
작업 -> 위험요인 -> 통제대책 -> 법령 근거 -> 문서 -> 증빙 -> 개선조치 -> 보고
```

LLM은 이 그래프를 보고 문서를 작성하거나 설명할 수 있지만, 법령 근거를 임의로 만들지는 않습니다. 필수 항목이 비어 있으면 결재 불가 또는 보강 필요로 표시하고, 근거 없는 법적 표현은 검수 도구가 잡아냅니다.

## 무엇이 들어 있나

| 영역 | 내용 |
|---|---|
| **<!-- INV:DOCUMENTS_TOTAL -->19<!-- /INV:DOCUMENTS_TOTAL -->종 법정 안전관리 문서** | TBM · 작업계획서 · 위험성평가 · MSDS · 산재조사표 등 매일·매주·매월 작성하는 양식. docId 마스터 <!-- INV:DOCID_MASTER -->94<!-- /INV:DOCID_MASTER -->개 (19종 + 사이클·범위·발주처별 변형) |
| **법령 <!-- INV:LAW_BUNDLE_COUNT -->10<!-- /INV:LAW_BUNDLE_COUNT -->건 핵심 조문** | 산안법 · 시행령 · 시행규칙 · 기준규칙 · 중처법 · 중처법 시행령 · 위험성평가 고시 · 건진법 등 합계 <!-- INV:LAW_ARTICLES -->90<!-- /INV:LAW_ARTICLES -->조 (전체 1,310조 중 건설안전 실무 핵심만 발췌. 전체 법령은 [법제처](https://www.law.go.kr) 직접 참조). 마지막 동기화: <!-- INV:LAW_LAST_SYNC -->2026-12-15<!-- /INV:LAW_LAST_SYNC --> |
| **KOSHA 기술지원규정 (가이드) <!-- INV:KOSHA_BODY -->1,040<!-- /INV:KOSHA_BODY -->건** | 한국산업안전보건공단 발행 기술지침 전체 본문 (인터넷 없이 즉시 검색·인용) |
| **양식 <!-- INV:FORMS_TOTAL -->132<!-- /INV:FORMS_TOTAL -->개** | 고용노동부·KOSHA 공식 HWP <!-- INV:FORMS_HWP -->14<!-- /INV:FORMS_HWP --> / PDF <!-- INV:FORMS_PDF -->23<!-- /INV:FORMS_PDF --> / XLSX <!-- INV:FORMS_XLSX -->1<!-- /INV:FORMS_XLSX --> 원본 + 자동 생성 Markdown 양식 <!-- INV:FORMS_MD -->94<!-- /INV:FORMS_MD -->개 (일부는 라이선스상 공식 다운로드 URL 안내로 대체) |
| **MCP 도구 <!-- INV:TOOLS_TOTAL -->94<!-- /INV:TOOLS_TOTAL -->개** | 키 없이 바로 쓰는 <!-- INV:TOOLS_KEYLESS -->86<!-- /INV:TOOLS_KEYLESS -->개 + 공공 API 키 필요 <!-- INV:TOOLS_KEYREQ -->8<!-- /INV:TOOLS_KEYREQ -->개 (그중 <!-- INV:TOOLS_PLACEHOLDER -->2<!-- /INV:TOOLS_PLACEHOLDER -->개는 공공누리 라이선스 사유로 다운로드 URL 안내만 하는 placeholder) |
| **착공 전 의무 판정 · 발주처별 기준** | 공사금액·규모·착공일로 갈리는 착공 전 의무와, 발주처에 따라 달라지는 의무(법령 · 계약 · 발주처 기준). 발주처 기준은 한국농어촌공사 · 한국수자원공사 · 한국토지주택공사 · 국방부·각 군 — 확인한 판을 함께 표시 ([자세히](#착공-전-의무--발주처별-기준과-시행예정-개정)) |
| **시행예정 개정** | 공포됐지만 아직 시행 전인 법률·시행령·시행규칙 개정을 시행일 · 달라지는 줄 · 부칙의 시행일 조와 함께 수록 (예: 2027년에 시행되는 산업안전보건법 개정) |
| **위험·통제 정보망** | 작업 → 위험요인 → 통제대책 → 법령 근거 → 문서 자동 연결. 그래프 노드 <!-- INV:GRAPH_TOTAL -->5,875<!-- /INV:GRAPH_TOTAL -->개 (카테고리 1단계 <!-- INV:GRAPH_TOPLEVEL -->4,717<!-- /INV:GRAPH_TOPLEVEL --> + KOSHA Guide 1,040) · 엣지 약 <!-- INV:GRAPH_EDGES -->46,144<!-- /INV:GRAPH_EDGES --> · WorkActivity <!-- INV:GRAPH_ACTIVITIES -->50<!-- /INV:GRAPH_ACTIVITIES --> / Hazard <!-- INV:GRAPH_HAZARDS -->38<!-- /INV:GRAPH_HAZARDS --> / Control <!-- INV:GRAPH_CONTROLS -->50<!-- /INV:GRAPH_CONTROLS --> |

→ 위 자료들이 **서로 연결**되어 있어, "굴착 작업"이라는 한 단어만 알면 적용 법령·KOSHA 가이드·위험·통제·양식이 자동으로 따라옵니다. (패키지 버전: <!-- INV:VERSION -->2.4.0<!-- /INV:VERSION -->)

## 시작하기

Node.js 22.12 이상이 필요합니다 ([nodejs.org](https://nodejs.org)). 환경에 맞는 경로 하나를 고르세요.

> AI 비서 연결은 MCP 최신 규격(2026-07-28)과 그 이전 규격을 모두 지원합니다. 어느 쪽을 쓰는 AI 비서든 같은 설정으로 연결됩니다.

| 사용자 환경 | 진입 경로 | 난이도 |
|---|---|:---:|
| **Claude Desktop / OpenAI Codex CLI 이미 쓰는 분** (개발자 · IT 익숙) | [A. AI 비서에 연결](#a-ai-비서에-연결--claude-desktop--openai-codex-cli) — 설정 한 블록 복사 | ⭐ 5초 |
| **AI 비서가 뭔지 모르는 분** (안전관리자 · 현장소장) | [📖 Claude Desktop 설정 가이드](./docs/SETUP_CLAUDE_DESKTOP.md) — 그림 따라하기 | ⭐⭐ 5분 |
| **브라우저 폼만 쓰고 싶은 분** (AI 비서·CLI 모두 불필요) | [B. 브라우저 입력 폼](#b-브라우저-입력-폼--ai-비서cli-불필요) — `npx` 한 줄 | ⭐ 10초 |
| **터미널 · CI · 개발자** | [C. 터미널 · 개발자](#c-터미널--ci--개발자) | ⭐ |

### A. AI 비서에 연결 — Claude Desktop / OpenAI Codex CLI

> **"AI 비서 도구 연결 표준" (MCP) 을 지원하는 앱**의 설정 파일에 아래 한 블록을 추가하면 끝납니다. <!-- INV:TOOLS_TOTAL -->94<!-- /INV:TOOLS_TOTAL -->개 도구가 모두 동작합니다 (<!-- INV:TOOLS_KEYLESS -->86<!-- /INV:TOOLS_KEYLESS -->개는 공공 데이터 조회용 키 없이 동작, <!-- INV:TOOLS_KEYREQ -->8<!-- /INV:TOOLS_KEYREQ -->개만 공공 OpenAPI 키 필요).

**Claude Desktop (JSON 설정)** — 설정 파일에 다음을 추가:

```json
{
  "mcpServers": {
    "agent-safety-oss": {
      "command": "npx",
      "args": ["-y", "agent-safety-oss", "serve"]
    }
  }
}
```

설정 파일 위치:
- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`

저장 후 Claude Desktop 을 완전 종료·재시작하면 도구 목록에 `agent-safety-oss` 가 보입니다.

**OpenAI Codex CLI (TOML 설정)** — `~/.codex/config.toml` 에 다음을 추가:

```toml
[mcp_servers.agent-safety-oss]
command = "npx"
args = ["-y", "agent-safety-oss", "serve"]
```

Codex CLI 재시작 후 `codex mcp list` 로 등록 확인.

소스 빌드본을 직접 연결할 때는 `command: "node"`, `args: ["/absolute/path/to/agent-safety-oss/build/cli.js", "serve"]` 로 바꾸면 됩니다.

자세한 안내: [docs/SETUP_CLAUDE_DESKTOP.md](./docs/SETUP_CLAUDE_DESKTOP.md) · [docs/SETUP_CODEX.md](./docs/SETUP_CODEX.md) · 더 많은 예시: [examples/](./examples/)

### B. 브라우저 입력 폼 — AI 비서·CLI 불필요

> **CLI(명령어 입력)가 익숙하지 않은 안전관리자·현장소장이 가장 편하게 쓰는 방법.** 브라우저 화면에 입력 양식이 뜨고, 법령 근거·KOSHA 가이드·위험요인·통제대책이 미리 채워져 있습니다. 빈 칸만 채우면 검토용 문서 초안이 자동 생성됩니다.

실행 — **한 줄이면 됩니다** (설치·빌드·git clone 모두 불필요):

```bash
npx -y agent-safety-oss viewer
# → 브라우저가 자동으로 http://localhost:5174 열림
#   (자동으로 안 열리면 위 주소를 브라우저 주소창에 직접 입력)
#   다른 포트로 열려면:  PORT=5180 npx -y agent-safety-oss viewer
```

브라우저에서 보이는 화면:

1. **폼 종류 선택** (TBM 회의록 / 굴착 작업계획서 / 정기 위험성평가 / MSDS 비치대장 등 <!-- INV:DOCUMENTS_TOTAL -->19<!-- /INV:DOCUMENTS_TOTAL -->종)
2. **자동 표시되는 영역** (그대로 결재 인용 가능) — 적용 법령 조문 본문 발췌 · 적용 KOSHA 가이드 평균 5건 · 위험요인 + 통제대책 + 필요 보호구
3. **빈 칸 입력** — 작업일·작업명·참석자 등 사용자 입력 필요한 항목만 표시. 필수 칸은 `*` 로 표시되고, 비어 있으면 작성 완료를 누를 때 빈 항목을 알려 줍니다
4. **본문 생성** 버튼 → 문서 초안 자동 작성
5. **검수** → 빠진 필수 항목 / 자동 검사 오류 / 인용한 법령이 번들 자료에 실제로 있는지 확인 (인용이 그 주장을 뒷받침하는지는 사람이 판단합니다)
6. **한글 저장**(.hwpx) · **MD 저장** · 인쇄/PDF — 한글 파일에는 작성 안내를 뺀 결재·제출용 본문이 들어갑니다

> PDF 출력이 필요하면 다운로드한 `.md` 를 [Pandoc](https://pandoc.org/) · 한글/한컴오피스 · [Typora](https://typora.io/) 등으로 변환합니다. 이 폼은 [A2UI](https://github.com/a2ui-project/a2ui) 1.0 (에이전트 UI 표준) 형식으로 만들어지므로, 같은 표준을 지원하는 다른 화면 프로그램에서도 폼을 그릴 수 있습니다.

### C. 터미널 · CI · 개발자

npm 에 publish 되어 있어 별도 설치 없이 `npx` 로 바로 실행됩니다 (설치된 최신 버전은 `npm view agent-safety-oss version` 으로 확인).

```bash
# npm publish 본 (즉시 실행)
npx -y agent-safety-oss tools
npx -y agent-safety-oss serve
# 또는 전역 설치
npm install -g agent-safety-oss

# 소스 빌드 (개발자 / fork)
git clone https://github.com/ratelworks/agent-safety-oss.git
cd agent-safety-oss
npm ci && npm run build
node build/cli.js tools
node build/cli.js serve
```

CLI 사용 예시는 [`examples/`](./examples/) 폴더의 `mcp-list-tools.sh`, `search-laws.sh`, `generate-tbm.sh` 참고.

## 사용 예시

Claude Desktop이나 Codex에서 자연어로 요청합니다.

```text
우리 현장은 30억, 상시 12명 건설현장이야.
이번 달 작성해야 할 안전보건 문서와 보관기간을 정리해줘.
```

```text
오늘 4층 발코니 거푸집 양중 작업 TBM 만들어줘.
추락, 낙하물, 신호수 배치, 필요한 보호구까지 포함해줘.
```

```text
신너 600을 도장 작업에 쓰는데 MSDS 비치대장 초안을 만들어줘.
법령 근거, 교육, 게시 위치, 필요한 보호구도 같이 넣어줘.
```

```text
중대재해가 발생했을 때 지금부터 어떤 보고를 몇 시간 안에 해야 하는지 알려줘.
```

```text
한국농어촌공사가 발주한 45억짜리 공사를 원도급으로 맡았고 2027년 3월 2일 착공이야.
착공 전에 챙길 안전 의무를 법령·계약·발주처 기준으로 나눠서 알려줘.
```

```text
산업안전보건법 제72조는 앞으로 어떻게 바뀌어? 시행일도 같이 알려줘.
```

Agent는 내부적으로 다음 도구들을 조합합니다.

```text
assess_my_obligations          사업장 규모·공사금액 기반 의무 판정
find_construction_start_duties 공사금액·규모·발주처로 갈리는 착공 전 의무 판정
get_safety_law_article         조문 원문 + 시행예정 개정
list_safety_documents_by_cycle 작성 주기별 문서 목록
get_safety_document_guide      양식 구조 + 필수 항목
assemble_doc_context           법령·위험·통제·KOSHA Guide 근거 조립
generate_safety_document       결재 가능한 초안 합성
review_safety_document         필수 항목·법령 인용·결재 가능 여부 점검
verify_safety_basis            근거 없는 법적 표현 차단
archive_safety_document        로컬 보관
```

## 어떻게 동작하나 — 자동작성 흐름

핵심은 문서를 바로 "그럴듯하게" 쓰는 것이 아니라, **그래프 컨텍스트를 먼저 조립하고, 초안을 만들고, 검수한 뒤 보관**하는 것입니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/autowrite-flow-dark.svg">
  <img alt="자동작성 흐름 — 사용자 요청을 AI 비서가 받아 양식 가이드·그래프 근거·현장 프로파일을 조립하고, 초안 생성과 검수를 거쳐 결재 가능한 문서만 보관합니다. 보강이 필요하면 사용자에게 되돌아갑니다." src="./docs/assets/autowrite-flow-light.svg">
</picture>

1. 사용자가 "오늘 굴착 작업 TBM 만들어줘"처럼 요청한다.
2. Agent가 `get_safety_document_guide`로 양식 구조와 필수 항목을 확인한다.
3. Agent가 `assemble_doc_context`로 법령, 위험요인, 통제대책, KOSHA Guide, 관련 문서를 가져온다.
4. 등록된 현장 프로파일이 있으면 `get_site_profile` 결과로 사업장명, 현장명, 결재선을 채운다.
5. `generate_safety_document`가 초안을 만든다.
6. `review_safety_document`가 필수 항목, 법령 인용, 결재 가능 여부를 점검한다.
7. 사용자가 보강하거나 승인하면 `archive_safety_document`로 로컬에 보관한다.

`assemble_doc_context`와 `generate_safety_document`의 조합이 핵심입니다 — 전자는 LLM이 추측하지 않도록 근거를 모으고, 후자는 그 근거를 결재 가능한 Markdown 문서로 합성합니다.

`generate_safety_document`는 문서의 정본을 [DocLang](https://www.doclang.ai/) 0.9 아카이브(`.dclx`)로 저장합니다. Markdown은 표의 칸 구조·빈칸·법령 근거 연결 같은 공문서 형식을 다 담지 못하기 때문입니다. 응답에는 저장 경로와 미리보기 Markdown이 함께 옵니다.

| `format` | 결과 |
|---|---|
| `dclx` (기본) | 정본(`.dclx`)을 저장하고 경로와 미리보기 Markdown을 돌려줍니다 |
| `hwpx` | 정본을 저장하고, 그 정본에서 만든 한글(`.hwpx`) 파일을 함께 저장합니다 |
| `md` | 파일 없이 Markdown 본문만 돌려줍니다 |
| `doclang` | 파일 없이 정본과 같은 DocLang XML 글을 돌려줍니다 |

정본과 한글 파일에는 결재·제출용 본문만 들어갑니다. 작성 안내와 자동 검사 상태는 빠지고, 비어 있는 칸은 손으로 채울 빈칸으로 남습니다. 한글 파일은 정본에서 바로 만들므로 "규격 10\*20\*30" 같은 값의 기호가 바뀌지 않습니다. 정본 꾸러미는 DocLang 공식 도구(0.9.0)가 만드는 것과 같은 구성이고, 공식 검증기의 스키마·규칙 검사를 통과합니다. 여러 줄로 입력한 내용은 줄바꿈 그대로 전달됩니다.

폼 UI([B. 브라우저 입력 폼](#b-브라우저-입력-폼--ai-비서cli-불필요))와 함께 쓰는 경우에는 `render_a2ui_form` (입력 폼 생성) → `save_form_draft` / `load_form_draft` (임시 저장·재로딩) → `submit_safety_document` (실제 문서 생성 흐름으로 제출) 를 같이 사용합니다.

## 현장 운영 흐름

| 단계 | 무엇을 하나 | 핵심 도구 |
|---|---|---|
| **1. 현장 프로파일 등록** | 한 번 등록하면 <!-- INV:DOCUMENTS_TOTAL -->19<!-- /INV:DOCUMENTS_TOTAL -->종 법정문서의 사업장명·현장명·대표자·안전관리자·현장소장·결재선이 자동 채워짐 | `register_site` · `register_project` · `register_person` · `register_equipment` · `register_contractor` |
| **2. 의무 확인** | 사업장 규모·공사금액·업종·공사 단계에 따라 적용 문서와 마감, 보관기간 확인. 착공 전 의무와 발주처에 따라 달라지는 의무 확인 | `assess_my_obligations` · `find_construction_start_duties` · `list_safety_documents_by_cycle` · `list_upcoming_duties` · `query_applicability` · `get_submission_info` · `get_retention_status` |
| **3. 문서 작성** | 법령·위험요인·통제대책·KOSHA Guide·관련 문서·보존기간을 그래프에서 조립해 초안 작성 | `get_safety_document_guide` · `assemble_doc_context` · `generate_safety_document` · `export_drafted_document` · `get_official_form` |
| **4. 검수** | 필수 항목 누락, 결재 가능 여부, 법령 인용 실존 여부, 근거 없는 법적 표현 점검 | `review_safety_document` · `verify_safety_basis` · `query_legal_basis` · `query_penalty` |
| **5. 사진 · 이슈 · 개선조치** | 법정문서와 별개로 현장 운영 기록 (사진 증빙 → 이슈 → 조치 → 보고) | `upload_photo_evidence` · `register_safety_issue` · `record_corrective_action` · `complete_action` · `generate_safety_report` |

프로파일 등록 예시 요청:

```text
우리 회사 사업장 정보를 등록해줘.
사업장명은 황룡건설, 대표자는 황한일이야.
현장은 천안 신축현장, 공사금액은 30억, 상시근로자는 12명이야.
안전관리자는 김안전, 현장소장은 이소장이야.
```

## 착공 전 의무 — 발주처별 기준과 시행예정 개정

`find_construction_start_duties` 는 공사금액 · 원도급 여부 · 착공일과 규모(높이 · 연면적 · 층수 · 굴착 깊이 · 용도)를 받아, 착공 전에 챙길 의무(안전보건관리책임자·안전관리자 선임, 유해위험방지계획서, 안전관리계획, 기술지도, 산업안전보건관리비)를 줄마다 가립니다.

| 판정 | 뜻 |
|---|---|
| 대상 | 넣은 사실로 의무가 걸립니다. 착공일을 주면 기한 날짜를 함께 냅니다 |
| 대상 아님 | 넣은 사실로는 걸리지 않습니다. 기준값과 까닭을 함께 냅니다 |
| 사실 모자람 | 판정을 가르는 사실이 빠졌습니다. 무엇을 넣어야 하는지 알려 줍니다 |
| 사람 확인 | 계약문서나 현장 사정을 봐야 정해집니다. 무엇을 확인할지 알려 줍니다 |

### 발주처에 따라 달라지는 것

발주처 종류(민간 · 국가기관 · 지방자치단체 · 공기업·준정부기관 · 지방공사·지방공단)나 발주처를 넣으면 세 층으로 나눠 보여 줍니다.

| 구분 | 무엇을 보나 | 수록한 줄 |
|---|---|---|
| 법령 | 발주청이 발주한 공사인지에 따라 갈리는 법령 의무 | 건설사고 통보 · 일요일 공사 제한 · 안전관리계획을 내고 승인받는 곳 |
| 계약 | 계약예규·지침이 계약 조건으로 정한 것 | 공사계약일반조건의 착공신고서·작업중지 요청 · 공공기관 발주 공사에 계약 조건으로 붙는 안전 조건 |
| 발주처 기준 | 발주기관이 계약특수조건·자체 기준으로 더 정한 것 | 아래 네 발주처 |

| 발주처 | 수록한 기준 |
|---|---|
| 한국농어촌공사 | 시공 안전 계획 제출 · 위험 공정 작업 허가 · 휴일 작업 등록 · 2인 1조 작업·단독작업 제한 · 신규채용자 안전관리 · 안전관리 5대 핵심과제 이행계획서·월별 자료 |
| 한국수자원공사 | 위험공종 작업계획 승인 · 산업안전보건관리비 집행내역 제출 · 밀폐공간 2인 1조 · 착공 전 안전보건 수준평가 |
| 한국토지주택공사 | 착공신고서 첨부·공사계획서류 기한 · 위험성평가표로 당일 작업 위험요인 알리기 · LH 안전관리지침 확인 |
| 국방부·각 군 | 안전·보건 확보 조치 이행 확약서 · 안전관리계획 제출 기한·소규모안전관리계획 범위 · 군사기지·군사시설 촬영 승인 |

발주기관 기준에는 확인한 판(개정일·공시일)을 함께 적습니다. 발주기관 자료는 본문을 싣지 않고 기준값 · 조 번호 · 대조용 구절만 두었고, 확인한 뒤에 개정됐을 수 있습니다. 실제 의무는 그 공사의 계약문서(입찰공고 · 계약특수조건 · 시방서)가 정하므로 계약문서를 먼저 확인하세요. 발주처를 넣지 않으면 공사금액·규모 기준 판정은 그대로이고, 발주처 종류를 넣으라는 안내와 발주처와 상관없이 걸리는 건설사고 통보가 함께 나옵니다.

### 시행예정 개정

공포됐지만 아직 시행 전인 법률·시행령·시행규칙 개정을 세 곳에서 알려 줍니다.

| 도구 | 알려 주는 것 |
|---|---|
| `get_safety_law_article` | 지금 시행 중인 본문 뒤에 「시행예정 개정」 — 시행일 · 공포번호 · 들어가는 줄과 빠지는 줄 · 부칙의 시행일 조. 아직 시행 전이라 현행 법령에 없는 조문(예: 산업안전보건법 제31조의2)을 물으면 시행일과 예정 본문으로 답합니다 |
| `list_core_safety_laws` | 수록한 법령의 시행예정 개정을 시행일 순으로 |
| `find_construction_start_duties` | 판정의 근거 조문에 시행예정 개정이 있으면 따로 알리고, 착공일·준공 예정일이 시행일 앞인지 뒤인지 표시 |

판정은 수록한 현행 조문으로만 합니다. 예를 들어 산업안전보건법 제72조 개정으로 2027-04-28 부터 하도급계약에도 산업안전보건관리비 계상과 사용명세서 작성·보존이 들어오지만, 도구는 현행 조문대로 가리고 개정 내용은 안내로 붙입니다.

산업안전보건법령의 시행예정 개정 (2026-12-15 법제처 확인 — 최신 목록은 `list_core_safety_laws` 로 조회):

| 시행일 | 달라지는 것 |
|---|---|
| 2027-01-01 | 위험성평가 관련 과태료 (법 제175조 · 시행령 별표 35). 상시근로자 50명 미만 사업장(건설업은 공사금액 50억원 미만)은 2028-01-01 |
| 2027-01-08 | 외국인근로자 기초안전보건교육 신설 (제31조의2) · 안전보건교육기관 (제33조) 등 |
| 2027-01-28 | 안전한일터위원회 (제7조의2) · 법령 위반 신고자 포상금 (제158조의2) 신설 등 |
| 2027-04-28 | 하도급계약의 산업안전보건관리비 계상 (제72조) · 작업중지·시정조치 조문 (제51조~제53조 · 제55조) · 안전·보건조치 의무위반 과징금 신설 (제161조의2) 등 |
| 2027-10-28 | 제72조 제5항 (부칙이 따로 정한 시행일) |

## 공공 데이터 연결

본 OSS 는 한국 공공 OpenAPI 와 portal **13 source** 를 그래프 작성 보조에 통합합니다. source별 상세 매핑과 향후 추가 후보는 [docs/DATA_SOURCES.md](./docs/DATA_SOURCES.md) 참조.

**키 없이 즉시 동작 — <!-- INV:TOOLS_KEYLESS -->86<!-- /INV:TOOLS_KEYLESS -->개 도구**: 법령 <!-- INV:LAW_BUNDLE_COUNT -->10<!-- /INV:LAW_BUNDLE_COUNT -->건 본문 번들 검색 · KOSHA Guide <!-- INV:KOSHA_BODY -->1,040<!-- /INV:KOSHA_BODY -->건 offline 조회 · 그래프 traversal · 19종 법정문서 작성 보조 · 로컬 현장 기록.

**키 필요 — <!-- INV:TOOLS_KEYREQ -->8<!-- /INV:TOOLS_KEYREQ -->개 도구** (KOSHA OneAPI 실시간 호출):

| 도구 | 영역 |
|---|---|
| `search_accident_cases` · `get_accident_case_attachments` | 국내 재해사례 검색 + 첨부 자료 |
| `search_construction_fatal_accidents` · `search_all_fatal_accidents` | 건설 / 전 업종 사망사고 |
| `search_safety_materials` | 안전보건자료 (외국인 자료 포함) |
| `search_msds` | MSDS (화학물질) |
| `search_ppe_certification` | 보호구 안전인증 |

**키 발급 — 2 경로:**

| 경로 | 방법 |
|---|---|
| **A. 라텔웍스 발행 키** | <https://ratelworks.co.kr/agenthq/api-key> 에서 무료 즉시 발급 (`ASF_xxxx_yyyy`). 단일 키로 7 도구 + KOSHA portal 호출 |
| **B. 자체 data.go.kr 키** | data.go.kr 에서 KOSHA OpenAPI 즉시 신청·발급. `.env` 에 `DATA_GO_KR_KEY=...` 설정 |

**키 등록 (A 경로):** Claude 에 한국어로 "라텔웍스에서 받은 AgentHQ 키 `ASF_xxxx` 를 등록해줘" 라고 하면 `link_company_key` 도구가 `~/.agent-safety-oss/company-key.json` 에 저장합니다. 또는 환경변수 `AGENTHQ_API_KEY=ASF_xxxx`. 자세한 설정: `.env.example` + [docs/SETUP_CLAUDE_DESKTOP.md](./docs/SETUP_CLAUDE_DESKTOP.md).

## 신뢰성 — 근거 등급과 검수

| 근거 | 등급 | 문서에서의 의미 |
|---|---|---|
| 법령, 시행령, 시행규칙, 고시 | mandatory | 의무 판단과 제출 문서의 법적 근거 |
| KOSHA Guide | recommended | 기술적 권고와 작업 방법 |
| 재해사례, 안전보건자료, MSDS, 통계, 보호구 인증 | reference | 참고 자료와 교육 자료 |

LLM이 "의무", "반드시", "금지", "위반" 같은 표현을 쓰면 `verify_safety_basis`가 법령 근거를 요구합니다. 근거가 없으면 unsupported, 등급이 어긋나면 partial 로 표시됩니다.

**로컬 저장소** — 사용자 데이터는 기본적으로 로컬에 저장됩니다 (디렉터리 `0o700`, 파일 `0o600` 권한).

```text
~/.agent-safety-oss/
  profile.jsonld       사업장/현장/인원/장비 프로파일
  drafts/              작성 중 초안
  documents/           보관 문서
  photos/              사진 증빙
  issues/              안전 이슈
  actions/             개선조치
  reports/             운영 보고서
  traces/              실행 추적
```

다른 서비스 안에 엔진을 넣어 회사·현장별 자료를 그 서비스의 저장소에 두려면 **호스트 저장 주입 모드**(`agent-safety-oss/engine` 의 `createSafetyEngine`)를 씁니다. 이 모드에서는 로컬 폴더에 쓰지 않고 넘겨받은 저장만 씁니다. 혼자 쓸 때는 필요 없고, 위 로컬 저장이 그대로 기본입니다. 자세한 내용과 도구별 저장·통신·사람 몫 목록: [docs/HOST-STORAGE.md](./docs/HOST-STORAGE.md).

## 검증 상태

최근 검증 결과:

- 운영 온톨로지: 41/41 통과 · 그래프 연결 회귀 시험: 질의 5개 통과 (꼭 나와야 하는 항목이 모두 나오고, 나오면 안 되는 항목이 나오지 않음 — 검색 결과 전체의 정밀도를 잰 것은 아닙니다)
- ISO 45001 카테고리 일관성: 100% · strict graph audit: 통과
- 필드 워크플로우: 4/4 시나리오, 29/29 단계 통과 · 실제 입력 반응성: 4/4 시나리오 통과
- 생성 문서 구성 점수(자동 채점): 평균 8.65/10 — 법령 발췌·위험요인·통제대책·비상연락망 같은 구성 요소가 들어 있는지를 세는 내부 지표이며, 법적 정확도나 전문가 평가가 아닙니다 · essence gate: 9/9 통과 · lightweight gate: 4/4 통과
- 표준 규격 적합: 입력 폼 96종이 A2UI 1.0 공식 스키마 통과 · DocLang 출력 96종이 공식 검증 도구(0.9) 통과 · MCP 최신 규격(2026-07-28)과 이전 규격 클라이언트 양쪽 접속 확인

핵심 검증 명령 (전체 목록과 CI 구성은 [CONTRIBUTING.md](./CONTRIBUTING.md) 참조):

```bash
npm run typecheck && npm run build
npm run test            # essence + lightweight + 표준 규격(A2UI·DocLang·MCP) + docs drift + smoke
npm run mcp:test:graph  # 그래프 추론·일관성·효과
npm run audit:strict    # 그래프 무결성 strict 감사
```

실제 안전관리자나 현장소장이 생성 문서를 검토하듯 테스트하려면 `npm run mcp:test:field-user` 를 실행합니다. 결과는 `artifacts/test-results/field-user-tester/` 에 시나리오별로 생성됩니다 (실제 입력값 · 생성 문서 · 자동 검토 결과 · 수기 체크리스트 · 피드백 양식). 자동 통과 여부를 제공하지만, 최종 판단은 수기 체크리스트의 점수와 현장 피드백을 우선합니다.

## 현재 한계

- `safety_health_manager_appointment`는 19종 법정문서 중 CARV 추론 완성도 보강 대상으로 남아 있습니다.
- `regular_risk_assessment`는 실제 입력 반영과 KRAS 결과표 작성은 통과하지만, 사용자 입력 `riskRows`에서 Hazard를 동적으로 역추론하는 깊이는 보강 대상입니다.
- Site, Project, Contractor, WorkerRole은 런타임 프로파일 중심이며 정적 그래프 노드 물질화는 다음 단계입니다.
- 사진 외 EvidenceType, 예를 들어 서명, 교육 참석, 제출 영수증, 점검 결과 증빙은 더 확장해야 합니다.
- 근거 검증 도구는 인용한 조문이 수록 자료에 있는지를 세 가지로 알려 줍니다: 확인됨 / 없는 조문(전 조문을 수록한 법령에 그 조문이 없음) / 확인 불가(수록하지 않았거나 일부만 수록한 법령). 확인 불가는 틀렸다는 뜻이 아닙니다. 그 조문이 주장을 실제로 뒷받침하는지는 판단하지 않으며, 사람이 조문 제목과 내용을 보고 판단해야 합니다.
- 법령·작업·문서 사이의 연결 가운데 한쪽 자료에만 적혀 있던 것은 항목별 검토를 거치지 않았습니다. 법령 근거 조회, 가이드 연결 조회, 현장 브리핑은 이런 연결에 "검토 전" 표시를 붙입니다. 표시가 붙은 조문은 문서에 쓰기 전에 맞는지 확인하세요.
- 한글(HWPX) 파일은 본문을 제목·문단·목록·표로 옮긴 문서입니다. 고용노동부 공식 서식의 칸 배치를 그대로 재현하지는 않으며, 그림과 병합된 칸은 다루지 않습니다. 한글에서 열어 서식을 확인한 뒤 쓰세요.
- 브라우저 입력 폼은 실행한 컴퓨터에서만 열립니다. 로그인 기능이 없으므로 여러 사람이 함께 쓰는 서버로 띄우는 용도가 아닙니다.
- 법령의 현행 여부는 문서를 만들 때 확인하지 않습니다. 문서의 법령 근거 아래에 인용 조문의 수록 판본(시행일)을 표시하니, 법제처에서 개정 여부를 확인하세요. 수록 판본과 현행 판본의 비교는 저장소에서 매주 따로 돌립니다(법제처 인증키 필요).
- 시행예정 개정은 수록할 때 법제처에 올라 있던 법률·시행령·시행규칙만 담습니다. 고시·지침의 시행예정 개정과 그 뒤에 공포된 개정은 없습니다. 시행일이 지나도 수록 본문은 다음 배포 전까지 바뀌지 않으며, 그동안 「시행일이 지났습니다」 로 표시합니다. 판정은 수록한 현행 조문으로만 합니다.
- 발주처 기준은 한국농어촌공사 · 한국수자원공사 · 한국토지주택공사 · 국방부·각 군만 담았습니다. 그 밖의 발주기관과 지방계약 예규는 없습니다. 발주기관 자료는 확인한 판을 적어 두었지만 그 뒤에 개정됐을 수 있고, 공사마다 계약특수조건이 다를 수 있으니 계약문서로 확인하세요.
- 입력 폼은 A2UI 1.0 공식 스키마 검증을 통과했지만, 함께 제공되는 브라우저 화면 외의 다른 A2UI 화면 프로그램에서 실제로 그려 본 확인은 아직 없습니다.
- 최종 법적 판단, 서명, 제출 책임은 안전관리자와 사업장 책임자에게 있습니다.

## 기술 상세 — 온톨로지 설계

> 이 섹션은 **개발자·기술 연구자용**입니다. 안전관리자·현장소장이 본 도구를 사용하는 데 이 내용을 알 필요는 없습니다.

이 프로젝트는 세 계층 (Layer) 으로 안전 정보를 표현합니다.

| 계층 | 역할 | 예 |
|---|---|---|
| Semantic Layer (의미 계층) | 안전관리 객체와 관계 정의 | Site, Project, WorkActivity, Hazard, Control, LegalArticle, SafetyDocument |
| Kinetic Layer (실행 계층) | 그래프 객체에 대한 실행 가능한 MCP 도구 | `generate_safety_document`, `review_safety_document`, `register_safety_issue` |
| Dynamic Layer (동적 계층) | LLM과 하네스의 상황 해석 + 도구 조합 | Claude Desktop, OpenAI Codex CLI |

핵심 의미 사슬 (안전 정보 자동 연결):

```text
WorkActivity (작업)  →  Hazard (위험)  →  Control (통제대책)
SafetyDocument (문서) →  LegalArticle (법령 조문)
SafetyDocument        →  KOSHA Guide (가이드)
PhotoEvidence (사진)  →  SafetyIssue (이슈) → CorrectiveAction (조치) → SafetyReport (보고)
```

채택 표준: JSON-LD 1.1, RDF/OWL, SHACL, SKOS, PROV-O, schema.org, ISO 45001. 런타임은 무거운 그래프 DB 없이 로컬 파일 + MCP 도구로 동작합니다.

그래프는 표준 RDF 로 내보낼 수 있고(`npm run export-rdf` — N-Quads·Turtle), 내보낸 결과는 표준 도구로 검증합니다.

- **형태 검증**: 표준 SHACL 엔진으로 전체 노드를 검증합니다(`npm run validate-shapes:strict`).
- **역관계 일치**: 위임(`delegates`↔`delegationOf`)과 규율(`regulates`↔`regulatedBy`)은 양쪽 노드에 같은 간선이 있어야 합니다. 문서의 법령 근거(`legalBasis`)에는 조문 쪽 `legalBasisOf` 가 있어야 하지만, 조문 쪽에만 적힌 연결은 검토 전이라 문서의 법령 근거로 올리지 않습니다(`npm run verify:inverse-edges`).
- **내보내기 검증**: 내보낸 RDF 를 저장소에 올려 질의한 결과를 원본과 대조합니다(`npm run verify:rdf-export`).
- **어휘 색인**: 그래프가 쓰는 자체 클래스·속성의 선언(종류, 쓰이는 대상, 역관계)과 도구가 가리키는 동작·입력 형식·산출물 종류의 선언을 `src/ontology/graph/vocabulary.jsonld` 에 둡니다. 쓰임에서 자동으로 만든 색인이라 뜻 설명은 담지 않습니다.

아직 없는 것: 노드 식별자 주소(`https://safety.ratelworks.org/…`)는 웹에서 열리지 않습니다. 재사용하려면 내보낸 RDF 파일을 쓰세요. 어휘 색인의 용어에는 이름과 쓰임만 있고 뜻 설명이 없습니다.

상세 문서: [아키텍처](./docs/ARCHITECTURE.md) · [운영 온톨로지](./docs/OPERATIONAL-ONTOLOGY.md) · [핵심 객체 13종 (정체성)](./docs/IDENTITY.md) · [API 스펙](./docs/API-SPECS.md) · [JSON-LD 작성 가이드](./docs/JSONLD-AUTHORING-GUIDE.md)

## 개발 · 기여

```bash
git clone https://github.com/ratelworks/agent-safety-oss.git
cd agent-safety-oss
npm install
npm run build
npm run typecheck
npm run mcp:tools
```

기여 절차·코딩 규칙·PR 체크리스트는 [CONTRIBUTING.md](./CONTRIBUTING.md), 보안 신고는 [SECURITY.md](./SECURITY.md) 를 참조하십시오. 새 공공 데이터 통합 제안은 [Issue](https://github.com/ratelworks/agent-safety-oss/issues) 로 환영합니다.

## 제공 · 개발

- **제공**: 황룡건설(주) 안전보건기획부 — 도메인 검증·현장 요구사항·시나리오 제공
  - 대표자: 황한일 · 주소: 충청남도 아산시 염치읍 충무로431번길 9
- **개발**: 주식회사 라텔웍스 (Ratelworks Inc.) — MCP 서버 설계·구현·오픈소스 유지. 공공 안전자료 접근성 개선. <alphamale@ratelworks.co.kr>

## 수상 이력

- **2025.07** — 2025 AI·스마트 산업안전기술 우수사례 경진대회 **대상** (고용노동부장관상) · 황룡건설(주), 개발 ㈜라텔웍스
- **2025.09** — 2025 위험성평가 우수사례 발표대회 **우수상** (대전지방고용노동청장상) · 황룡건설(주), 개발 ㈜라텔웍스
- **2026.01** — 사이드임팩트 2025 AI 트랙 **우승** (브라이언임팩트재단) · ㈜라텔웍스

## 라이선스

- 코드: MIT
- 법령 본문: 저작권법 제7조 비보호 저작물
- KOSHA/고용노동부 공개자료: 각 자료의 공공누리 조건 준수
- 발주기관 기준(계약예규 · 훈령 · 지침 · 시방서 · 계약특수조건): 본문을 싣지 않고 기준값 · 조 번호 · 대조용 구절과 확인한 판만 수록 — 원문과 재사용 조건은 각 기관 공시본·입찰공고에서 확인

자세한 출처와 재사용 조건은 [NOTICE.md](./NOTICE.md)를 확인하십시오.
