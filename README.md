# ![agent-safety-oss · 건설현장 안전문서 작성부터 검토까지](./docs/assets/readme-cover.svg)

[![npm 버전](https://img.shields.io/npm/v/agent-safety-oss?color=08766e)](https://www.npmjs.com/package/agent-safety-oss)
[![Node.js 22.12 이상](https://img.shields.io/badge/Node.js-22.12%2B-236344)](https://nodejs.org/)
[![CI](https://github.com/ratelworks/agent-safety-oss/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ratelworks/agent-safety-oss/actions/workflows/ci.yml)
[![CodeQL](https://github.com/ratelworks/agent-safety-oss/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/ratelworks/agent-safety-oss/actions/workflows/codeql.yml)
[![MIT 라이선스](https://img.shields.io/badge/License-MIT-245370)](./LICENSE)

**agent-safety-oss**는 건설현장 안전관리자와 현장소장을 위한 오픈소스 도구입니다. 작업별 위험요인과 대책을 찾아 **법정 안전관리 문서 <!-- INV:DOCUMENTS_TOTAL -->19<!-- /INV:DOCUMENTS_TOTAL -->종**의 초안을 만들고, 결재 전에 누락된 항목과 인용 조문을 확인할 수 있습니다.

**제공** 황룡건설(주) 안전보건기획부<br>
**개발** 주식회사 라텔웍스 (Ratelworks Inc.)

[바로 시작](#브라우저에서-시작하기) · [자동작성 흐름](#자동작성-흐름) · [AI 연결](#ai-비서에-연결하기) · [버전 3 변경점](#버전-3에서-달라진-점) · [착공 전 의무](#착공-전-의무) · [공공 데이터](#공공-데이터-연결) · [개발 문서](#개발과-기여)

## 브라우저에서 시작하기

[Node.js 22.12 이상](https://nodejs.org/)을 설치하고 터미널이나 PowerShell에서 다음 명령을 실행하세요. 처음에는 패키지를 내려받을 인터넷 연결이 필요합니다. **AI 앱이나 공공 데이터 API 키 없이** 시작할 수 있습니다.

```sh
npx -y agent-safety-oss viewer
```

브라우저가 열리지 않으면 [localhost:5174](http://localhost:5174)로 접속하세요. 터미널에 다른 주소가 표시되면 그 주소를 사용하세요. 종료할 때는 터미널에서 `Ctrl+C`를 누릅니다.

### 첫 문서로 작업 전 안전회의록 작성하기

**법정문서 폼**에서 **TBM 회의록**(Tool Box Meeting)을 선택하면 전용 작성 화면이 열립니다.

[![TBM 회의록 전용 작성 화면. 왼쪽에 오늘의 작업·현장명·회의 일시 입력란이 있고, 오른쪽 인쇄 미리보기에 위험요인과 개선대책 표가 있습니다. 아래에 검토, 한글 저장, DocLang 저장, 인쇄 버튼이 있습니다. 가상의 현장으로 채운 작성 예시입니다.](./docs/assets/viewer-tbm.png)](./docs/assets/viewer-tbm.png)

1. 왼쪽에 **오늘의 작업**, **현장명**, **TBM 일시**, **진행자**, **작업 인원**을 적습니다. 오늘의 작업에 `A동 4층 거푸집 해체`처럼 적으면 오른쪽 양식에 바로 표시됩니다.
2. **위험요인 추가**로 항목을 늘리고, 항목마다 위험요인·위험성 수준 결정 결과·개선대책·이행 결과를 함께 적습니다. 양식에는 한 줄로 묶여 나옵니다.
3. 참석자는 성명만 적습니다. 서명란은 비어 있고, 인쇄한 뒤 자필로 받습니다. 결재자 성명을 적어도 서명한 것으로 처리하지 않습니다.
4. **검토**를 누르면 빠진 항목과 확인할 항목이 **검토 결과**에 나옵니다. 실제 현장 기록을 확인해 빈칸을 채웁니다.
5. **한글 저장 (.hwpx)**, **DocLang 저장 (.dclx)**, **인쇄 / PDF 저장** 중 필요한 것을 누릅니다. 파일을 저장하면 파일의 위험요인·참석자·결재선 표가 화면과 같은지 대조한 결과도 **검토 결과**에 나옵니다.

**작성 예시**를 누르면 가상의 현장으로 채운 예시가 열립니다. 예시는 내 회의록과 따로 두고 저장하지 않습니다.

<details>
<summary><strong>다른 문서는 공통 입력 폼에서 작성합니다</strong></summary>

위험성평가나 작업계획서 같은 다른 문서는 **법정문서 폼**에서 문서를 선택하면 공통 입력 폼이 열립니다. TBM 회의록도 전용 화면 위의 **공통 입력 폼으로 열기**를 누르면 같은 폼으로 쓸 수 있습니다.

1. 폼에 내용을 입력하고 아래로 내려가 **부분 검토**를 누릅니다. **결재 차단 항목**에서 빠진 정보를 찾고, 실제 현장 기록을 확인해 빈칸을 채웁니다.
2. **작성 완료**를 누릅니다. 필수 항목이 남아 있으면 안내에 따라 보완합니다.
3. 문서 화면에서 **한글 저장**, **DocLang 저장**, **MD 저장**, **인쇄/PDF** 중 필요한 형식을 선택합니다.

</details>

> [!IMPORTANT]
> **작성한 뒤에도 담당자의 검토가 필요합니다.** 현장 상황과 근거 조문, 제출처의 서식을 대조하세요. 최종 판단과 서명, 제출은 담당자가 직접 합니다.

## 자동작성 흐름

<picture>
  <source media="(max-width: 600px)" srcset="./docs/assets/autowrite-flow-mobile.svg">
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/autowrite-flow-dark.svg">
  <img src="./docs/assets/autowrite-flow-light.svg" width="1200" alt="작업 정보를 입력하면 양식과 근거를 조회해 초안을 작성하고 검사합니다. 빠진 항목은 보완해 다시 검토하고, 담당자가 현장과 대조한 뒤 보관합니다.">
</picture>

예를 들어 **거푸집 해체**를 입력하면 작업과 관련된 위험요인·대책을 찾아 회의록 초안에 담습니다. 등록한 현장 정보로 채울 수 있는 칸은 자동으로 채웁니다. 누가 실제로 참석했는지, 현장에서 어떤 조치를 했는지는 담당자가 확인해 기록하세요.

<details>
<summary><strong>단계별로 사용하는 도구 보기</strong></summary>

| 단계 | 도구와 역할 |
| --- | --- |
| 작업 정보 입력 | `get_safety_document_guide`로 필수 항목을 확인하고 `get_site_profile`로 등록된 현장 정보를 불러옵니다. |
| 양식·근거 조회 | `assemble_doc_context`로 문서와 연결된 법령, KOSHA 기술지침, 위험요인, 대책을 모읍니다. |
| 초안 작성·검사 | `generate_safety_document`로 초안을 만들고 `review_safety_document`로 누락 항목과 인용을 확인합니다. 작성 도중에는 `preview_review`로 부분 검토를 할 수 있습니다. |
| 담당자 검토 | 내용을 대조하고 빠진 정보를 보완한 뒤 다시 검토합니다. `archive_safety_document`로 검토한 문서를 보관할 수 있습니다. |

파일 생성·보관과 결재는 별개입니다. 초안 파일에는 자동 검사 결과가 빠질 수 있으므로 화면이나 도구 응답에서 검토 결과를 확인하세요.

</details>

## AI 비서에 연결하기

Claude Desktop이나 Codex CLI에 MCP 서버를 등록하면 대화 중에 문서 작성·검토 도구를 쓸 수 있습니다. 사용하는 앱을 선택해 설정 방법을 펼쳐 보세요.

<details>
<summary><strong>Claude Desktop 설정</strong> · macOS 및 Windows</summary>

[Claude Desktop 설정 안내](./docs/SETUP_CLAUDE_DESKTOP.md)에 따라 `claude_desktop_config.json`을 엽니다. 기존에 `mcpServers`가 있다면 그 안에 `agent-safety-oss` 항목만 추가하세요.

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

저장 후 앱을 완전히 종료하고 다시 실행합니다. 도구 목록에서 `agent-safety-oss`를 확인하세요.

</details>

<details>
<summary><strong>Codex CLI 설정</strong> · config.toml</summary>

`~/.codex/config.toml`에 아래 항목을 추가합니다.

```toml
[mcp_servers.agent-safety-oss]
command = "npx"
args = ["-y", "agent-safety-oss", "serve"]
```

`codex mcp list`로 등록을 확인하고 새 대화를 시작하세요. [Codex CLI 설정 안내](./docs/SETUP_CODEX.md)에서 환경변수 설정도 확인할 수 있습니다.

</details>

`command`는 실행할 프로그램이고 `args`는 실행할 때 넘기는 값입니다. 위 설정은 `npx`로 npm 배포판을 받아 `serve` 모드로 실행합니다.

### 현장에서 이렇게 요청해 보세요

> 오늘 A동 4층에서 6명이 거푸집을 해체해. 작업 전 안전회의록 초안을 만들고, 위험요인별 대책과 근거를 보여 줘. 참석자와 서명은 비워 두고 내가 더 확인할 항목을 따로 알려 줘.

| 하고 싶은 일 | 이어서 요청할 내용 |
| --- | --- |
| **위험성평가** | 오늘 작업의 위험요인과 대책을 표로 정리해 줘. 현장 확인이 필요한 점수는 비워 둬. |
| **결재 전 검토** | 이 초안에서 빠진 필수 항목을 찾고, 인용한 조문 중 확인하지 못한 것을 표시해 줘. |
| **개선조치 추적** | 이 현장에 기록한 미완료 조치를 보여 줘. 담당자와 기한이 빠진 항목도 알려 줘. |
| **다음 달 준비** | 공사금액 30억 원, 상시근로자 12명인 현장이야. 다음 달에 작성할 문서와 보존기간을 정리해 줘. |

<details>
<summary><strong>터미널에서 TBM 초안을 만들고 검토 결과 확인하기</strong></summary>

macOS나 Linux의 터미널에서 실행하는 예입니다. `daily_tbm`은 TBM 회의록의 문서 ID입니다. `--useProfile false`로 저장된 현장 정보를 불러오지 않고, `--format md`로 파일 저장 없이 초안 본문을 받습니다.

```sh
npx -y agent-safety-oss call generate_safety_document \
  --docId daily_tbm --format md --useProfile false \
  --draft '{"workName":"거푸집 해체"}'
```

작업명만 넣었으므로 결과에 **결재 사용 불가**가 표시됩니다. 응답의 `structuredContent.validation.issues`에는 다음과 같은 메시지가 들어 있습니다.

```text
필수 항목 미작성: 문서번호
필수 항목 미작성: 사업장 / 현장명
```

`npx -y agent-safety-oss tools`로 전체 도구를 보고, `npx -y agent-safety-oss tools describe generate_safety_document`로 입력 항목을 확인할 수 있습니다.

</details>

## 버전 3에서 달라진 점

2.4.0에서 올린다면 아래 세 가지를 먼저 확인하세요. 도구의 응답이나 저장해 둔 주소를 다른 프로그램에서 읽는 경우에 해당합니다. 공식 양식 이름표와 적용 여부 판정 값이 바뀐 것을 포함한 전체 내용은 [변경 기록](./CHANGELOG.md)에 있습니다.

| 달라진 점 | 2.4.0 | 3.0.0 | 해당하면 할 일 |
| --- | --- | --- | --- |
| `generate_safety_document`의 기본 출력 | Markdown 본문 | DocLang 파일(`.dclx`) 저장과 Markdown 미리보기 | 파일 없이 본문만 받으려면 `format`을 `md`로 지정 |
| 공종 항목의 주소와 관계 이름 | `cc:`로 시작(예: `cc:worktype/concrete`) | `safety:`로 시작(예: `safety:worktype/concrete`) | 저장해 둔 `cc:` 주소를 `safety:`로 바꿔 읽기 |
| DocLang 판 | 0.9 | 0.11 | 0.9로 고정한 검증기를 0.11로 변경 |

새로 쓸 수 있는 기능입니다.

| 기능 | 3.0.0 |
| --- | --- |
| TBM 회의록 작성 화면 | 전용 작성 화면: 위험요인별 표, 참석자 서명란, 결재란 |
| 브라우저에서 저장 | 한글(`.hwpx`), Markdown, 인쇄/PDF에 DocLang(`.dclx`) 저장 추가 |
| 한글 저장 | 산업재해조사표는 공식 서식에 입력, 그 밖의 문서는 본문 기반 HWPX |
| [착공 전 의무](#착공-전-의무)와 [장비별 작업계획서 대상](#장비별-작업계획서-대상-조회) 조회 | 도구 두 개 추가 |
| 수록 조문의 시행예정 개정 | 시행일과 변경 내용 표시 |
| 등록 도구 | 92개에서 <!-- INV:TOOLS_TOTAL -->95<!-- /INV:TOOLS_TOTAL -->개로 |

### 문서 출력 형식

`generate_safety_document`의 `format`으로 고릅니다.

| 값 | 저장하는 파일 | 응답 |
| --- | --- | --- |
| `dclx` (기본) | DocLang 파일(`.dclx`) | Markdown 미리보기 |
| `hwpx` | 한글 파일(`.hwpx`)과 DocLang 파일(`.dclx`) | 저장한 두 파일의 위치 |
| `md` | 없음 | Markdown 본문 |
| `doclang` | 없음 | DocLang XML |

`.dclx`는 `doclang`이 돌려주는 XML을 담은 파일입니다. XML을 직접 다룰 때는 `doclang`을, 보관하거나 다른 프로그램에서 열 파일이 필요할 때는 `dclx`나 `hwpx`를 쓰세요.

TBM 초안에는 위험요인을 행 목록으로 넣을 수 있습니다. 행 목록은 화면, 한글 파일, DocLang 파일에 같은 순서의 표로 들어갑니다.

```sh
npx -y agent-safety-oss call generate_safety_document \
  --docId daily_tbm --format md --useProfile false \
  --draft '{"todayWork":"A동 4층 거푸집 해체","tbmRows":[{"hazard":"해체 자재 낙하","riskDecision":"","improvement":"해체 구역 아래 통행로 변경 검토","result":""}],"attendees":["홍길동",""]}'
```

이전처럼 위험요인·위험성 수준·개선대책을 칸마다 글로 적어도 됩니다. 세 칸의 줄 수가 같으면 줄 순서대로 묶고, 다르면 묶지 않고 적은 글 그대로 실은 뒤 확인이 필요하다고 알립니다.

## 시공자 안전평가 준비

[공통 증빙으로 두 평가 준비하기](docs/assessments.md)에서 대표이사 현장 방문 한 건을 국토부 안전관리 수준평가와 고용노동부 산업재해예방활동 실적평가에 함께 쓰는 방법을 확인하세요. MCP·CLI 도구 이름은 `assess_safety_evidence`입니다.

## 착공 전 의무

AI 비서에게 다음과 같이 물어보세요.

> 한국농어촌공사가 발주한 45억 원 공사를 원도급으로 맡았고, 2027년 3월 2일 착공이야. 착공 전에 챙길 안전 의무를 법령·계약·발주처 기준으로 나눠 줘. 판정에 필요한 정보가 더 있으면 알려 줘.

터미널에서는 공사금액을 원 단위로 넣고, 원도급은 `prime`, 하도급은 `sub`를 사용합니다.

```sh
npx -y agent-safety-oss call find_construction_start_duties \
  --amount 4500000000 --position prime \
  --orderer krc --startDate 2027-03-02
```

이 예시에서 **안전관리계획 수립·제출**은 **사실 모자람**으로 나옵니다. 공사금액만으로 판단할 수 없어 층수(`floors`)와 굴착 깊이(`excavationDepthM`)를 더 묻습니다. 모르는 값은 생략하고, 도면에서 확인한 뒤 다시 조회하세요.

| 결과 | 다음에 할 일 |
| --- | --- |
| **대상** | 제시한 근거와 기한을 확인하고 담당자를 정합니다. |
| **대상 아님** | 입력한 조건과 판정 기준을 대조합니다. |
| **사실 모자람** | 결과에 표시된 높이·연면적·용도 등 빠진 조건을 입력합니다. |
| **사람 확인** | 계약문서나 현장 상황을 담당자가 직접 확인합니다. |

<details>
<summary><strong>발주처별 기준</strong> · 한국농어촌공사, 한국수자원공사, LH, 국방부·각 군</summary>

안전보건관리책임자·안전관리자 선임, 유해위험방지계획서, 안전관리계획, 기술지도, 산업안전보건관리비 등을 공사 조건에 따라 살펴봅니다. 발주처를 지정하면 다음 세 가지를 구분해 보여 줍니다.

- **법령**에서 확인할 건설사고 통보, 일요일 공사 제한, 안전관리계획 승인 주체
- **계약**에서 확인할 착공신고서, 작업중지 요청, 공공기관 발주 공사의 안전 조건
- **발주처 기준**에 포함된 기관별 추가 확인 사항

| 발주처와 `--orderer` 값 | 수록한 확인 사항 |
| --- | --- |
| **한국농어촌공사** `krc` | 시공 안전 계획, 위험 공정 작업 허가, 휴일 작업 등록, 2인 1조·단독작업 제한, 신규채용자 안전관리, 안전관리 5대 핵심과제 이행계획서와 월별 자료 |
| **한국수자원공사** `kwater` | 위험공종 작업계획 승인, 산업안전보건관리비 집행내역, 밀폐공간 2인 1조, 착공 전 안전보건 수준평가 |
| **한국토지주택공사** `lh` | 착공신고서 첨부 자료, 공사계획서류 기한, 위험성평가표를 통한 당일 위험요인 공유, LH 안전관리지침 |
| **국방부·각 군** `mnd` | 안전·보건 확보 조치 이행 확약서, 안전관리계획 제출 기한, 소규모안전관리계획 범위, 군사기지·군사시설 촬영 승인 |

기관명 대신 `--ordererKind`에 민간(`private`), 국가기관(`national`), 지방자치단체(`local`), 공기업·준정부기관(`public_corp`), 지방공사·지방공단(`local_public_corp`) 중 하나를 지정할 수 있습니다. 둘 다 생략하면 금액과 규모로 확인할 수 있는 사항부터 표시합니다.

표에 없는 기관의 자체 기준과 지방계약 예규는 수록하지 않았습니다. 표시된 개정일·공시일과 해당 공사의 입찰공고, 계약특수조건, 시방서를 대조하세요.

</details>

<details>
<summary><strong>시행예정 개정</strong> · 조문별 변경 내용과 공사 일정 비교</summary>

> 산업안전보건법에서 하도급계약의 산업안전보건관리비 관련 조문이 어떻게 바뀌어? 항마다 시행일이 다르면 따로 알려 줘.

```sh
npx -y agent-safety-oss call get_safety_law_article --lawCode osha --ref '제72조'
npx -y agent-safety-oss call list_core_safety_laws
```

첫 명령은 산업안전보건법(코드 `osha`)의 제72조 본문과 시행예정 개정을 보여 줍니다. 이 조문처럼 핵심 발췌에 없는 조문은 연결된 법령 자료에서도 찾습니다. 새로 생길 조문만 조회해도 예정 본문과 시행일을 확인할 수 있습니다. 두 번째 명령은 수록된 개정을 시행일순으로 보여 줍니다.

**2026년 12월 17일 수록 자료에서 조회한 예시**입니다. 같은 조문이라도 부칙에서 시행일을 따로 정한 항이 있으므로 함께 확인하세요.

| 수록된 시행일 | 산업안전보건법령에서 확인할 내용 |
| --- | --- |
| 2027-01-01 | 위험성평가 관련 과태료와 규모별 적용 시기(법 제175조, 시행령 별표 35) |
| 2027-01-08 | 외국인근로자 기초안전보건교육과 안전보건교육기관(제31조의2, 제33조) |
| 2027-01-28 | 안전한일터위원회와 신고자 포상금(제7조의2, 제158조의2) |
| 2027-04-28 | 하도급계약의 산업안전보건관리비, 작업중지·시정조치, 과징금 관련 개정(제72조 등) |
| 2027-10-28 | 제72조 제5항의 별도 시행일 |

착공 전 의무 도구는 수록된 현행 조문으로 판정합니다. 근거 조문의 개정은 별도로 안내하며, 착공일과 준공 예정일을 입력하면 시행일과 비교해 줍니다. 시행일이 지나도 본문이 자동 교체되지는 않습니다. 고시·지침의 예정 개정과 수록 이후 공포된 개정은 [국가법령정보센터](https://www.law.go.kr/)에서 확인하세요.

</details>

### 장비별 작업계획서 대상 조회

```sh
npx -y agent-safety-oss call find_work_plan_targets \
  --equipment '["굴착기","타워크레인","현장 장비 A"]'
```

| 입력한 장비 | 조회 결과 | 확인할 내용 |
| --- | --- | --- |
| 굴착기 | **대상** | 차량계 건설기계 작업계획서 항목과 근거를 확인합니다. |
| 타워크레인 | **사람 확인** | 설치·조립·해체 작업인지 확인합니다. |
| 현장 장비 A | **모름** | 장비 목록에 없는 이름입니다. 정식 명칭으로 다시 조회하세요. |

**모름을 대상 제외로 처리하지 마세요.** 굴착 깊이와 중량물 취급 등 장비명만으로 알 수 없는 작업 조건은 별도로 확인해야 합니다.

### 신호와 유도 계획 검토

차량계 건설기계, 차량계 하역운반기계, 중량물 취급 작업계획서를 작성할 때 `draft.signalPlan`에는 서식에 표시할 문장을, `draft.signalReview`에는 현장 조건과 단계별 배치 자료를 넣습니다. 다음은 굴착기 후진 유도 위치를 검토 중인 예입니다. 위치와 담당자가 확정되지 않아 보류됩니다.

```json
{
  "docId": "work_plan_vehicle_construction",
  "draft": {
    "signalPlan": "후진 유도 · 북측 관측 지점 후보 · 무전 · 담당자 미지정",
    "signalReview": {
      "equipment": "굴착기",
      "rolloverRisk": null,
      "contactRisk": true,
      "accessBlocked": false,
      "posts": [
        {
          "stage": "후진",
          "role": "guide",
          "location": "북측 관측 지점",
          "person": null,
          "method": "무전",
          "candidate": true,
          "issues": ["운전자 시야 확인 전"]
        }
      ]
    }
  }
}
```

- `rolloverRisk`, `contactRisk`, `accessBlocked`는 각각 전도·굴러떨어짐 위험, 접촉 위험, 위험구역 출입 차단 여부입니다. 미확인은 `null`로 두세요. 출입 차단 여부와 전도 위험은 따로 검토합니다.
- `posts`에는 유도자(`guide`), 신호 담당(`signal`), 작업지휘자(`commander`)를 작업 단계별로 기록합니다. `location` 대신 현장 기준 좌표 `point: [동, 북]`를 쓸 수 있습니다. 좌표만으로 안전한 위치인지 판정하지 않습니다. 후보는 `candidate: true`, 현장에서 확인한 배치는 `false`로 표시합니다. `issues`에는 미해결 사항을 적습니다.
- 하역운반 작업에서 지휘자가 직접 유도할 때는 해당 인원에 `directing: true`를 넣습니다. 다른 근로자의 접근이 불가능하거나 장비 한 대를 운전하고 주변 근로자가 없어 충돌 위험이 없는 경우 각각 `commanderException`에 `isolated` 또는 `singleNoWorkers`를 쓰고 `commanderReason`에 근거를 적습니다. 예외 여부는 사람이 확인합니다.
- 항타·항발기의 조립·해체·변경·이동은 `pileSetup`, 양중기 사용은 `liftingEquipment`, 2인 이상 중량물 취급·운반은 `teamHandling`에 표시합니다. 고소작업대 이동 시 작업자 탑승 여부는 `occupiedTravel`, 짧은 구간과 최저 위치 여부는 `shortTravel`, `platformLowered`에 표시합니다.

`generate_safety_document`와 `review_safety_document`의 `structuredContent.signalReview.checks`에서 미충족 사항과 추가 확인 사유를 볼 수 있습니다. `hold`는 보류, `reviewed`는 입력 항목 검토 완료입니다. 두 경우 모두 `approved`는 `false`입니다. 배치 위치 등 현장 대조 항목과 근거 조문이 있는 판단을 구별하고 실제 장비·작업자·현장 기록을 확인하세요. 근거는 [산업안전보건기준에 관한 규칙 제39조·제40조, 제146조, 제171조·제172조, 제186조, 제199조·제200조](https://www.law.go.kr/법령/산업안전보건기준에관한규칙)입니다.

#### 건설기계 10종 원본 서식에 작성하기

[고용노동부 2025년 개정 자료의 붙임 2](https://www.moel.go.kr/policy/policydata/view.do?bbs_seq=20250500875) ZIP을 내려받아 그대로 사용합니다. 원본은 패키지에 포함하지 않습니다. 호출하는 쪽에서 `kordoc`의 HWP 5 보존 변환 함수를 넘깁니다.

```ts
import { readFile, writeFile } from "node:fs/promises";
import { convertToHwpx } from "kordoc";
import { openMoelMachineForms, type MachinePlanInput } from "agent-safety-oss/engine";

async function writePlan(archivePath: string, input: MachinePlanInput, output: string) {
  const fill = openMoelMachineForms(await readFile(archivePath), convertToHwpx);
  const result = await fill(input);
  await writeFile(output, result.bytes, { flag: "wx" });
  return result.signalReview;
}
```

`equipment`는 굴착기, 덤프트럭, 고소작업대(시저형은 “고소작업대”로 입력), 이동식 크레인(자주식), 콘크리트 펌프카, 콘크리트 믹서 트럭, 휠로더, 진동 롤러, 항타기, 지게차 중 하나입니다. `draft.signalReview.equipment`와 같아야 합니다. `site`, `date`, `model`, `maker`와 운행도 PNG(`route`)를 입력합니다. 고소작업대·크레인은 단면도, 롤러는 다짐 구간도 PNG(`section`)도 필요합니다. 기본 범례는 유도·신호·지휘 배치 순번과 파랑 운행선, 분홍 통제선, 갈색 작업반경을 사용합니다.

`changes`는 표에 인쇄된 작업순서 번호별 작업·위험·대책입니다. 제원(`specs`)에는 단위와 적용 조건을 명시합니다. 앞뒤 점검표의 예시 체크는 비우며, 검토 근거(`attachments`)는 정식 서식 다음에 붙입니다. 원본 해시나 보존 변환이 맞지 않으면 중단합니다. 결과는 작업 승인 전 초안입니다. 적용 장비, 원본에 남은 일반 작업 절차, 도면과 현장 조건을 대조하고 실제 점검 및 결재를 거쳐야 합니다.

실제 원본 검증은 `npx tsx scripts/test/test-moel-machine-plan.ts "붙임2.zip"`으로 실행합니다.


## 결재 전 확인할 사항

- **내용과 서식**　`review_safety_document`로 필수 항목을 확인하고 현장 기록, 참석자, 서명, 증빙과 대조합니다. 한글 파일은 제출처가 요구하는 칸 배치와 일치하는지 확인하세요.
- **인용 근거**　`verify_safety_basis`가 조문을 **확인됨**(`confirmed`)으로 표시하면 인용한 조문이 수록 자료에 있다는 뜻입니다. 해당 문장을 실제로 뒷받침하는지 원문을 읽어 보세요. **확인 불가**(`unverifiable`)는 수록 범위 밖인 경우에도 표시됩니다.
- **시행일과 출처**　도구는 법령·고시를 의무의 근거로, KOSHA 기술지침을 권고로, 재해사례를 참고 자료로 구분합니다. **검토 전** 표시가 있거나 개정 여부가 불확실하면 [국가법령정보센터](https://www.law.go.kr/)와 [안전보건공단](https://www.kosha.or.kr/)의 원문을 확인하세요.

### 현장 기록 보관

현장 정보와 초안, 보관 문서, 사진, 이슈, 개선조치, 보고서는 기본적으로 이 컴퓨터의 `~/.agent-safety-oss/`에 저장합니다. 저장 위치는 `SAFETY_LOCAL_DIR`로 바꿀 수 있습니다.

브라우저 입력 폼은 실행한 컴퓨터에서만 열립니다. 공용 서버로 노출하지 마세요. AI 앱이나 외부 조회 서비스를 사용할 때는 해당 서비스로 전송되는 정보도 확인하세요.

## 공공 데이터 연결

**기본 작성과 검토에는 키가 필요 없습니다.** 등록된 도구 중 <!-- INV:TOOLS_KEYLESS -->87<!-- /INV:TOOLS_KEYLESS -->개는 공공 API 키를 요구하지 않습니다. 온라인 조회 도구 <!-- INV:TOOLS_KEYREQ -->8<!-- /INV:TOOLS_KEYREQ -->개를 쓸 때는 키를 설정하세요.

<details>
<summary><strong>키 설정과 온라인 조회 도구 목록</strong></summary>

다음 중 한 가지 방법으로 도구를 실행하는 환경에 설정하세요. 키는 공개 파일이나 대화에 붙여 넣지 마세요.

- **라텔웍스 중계 이용**　[발급 페이지](https://ratelworks.co.kr/agenthq/api-key)에서 받은 키를 `AGENTHQ_API_KEY`에 넣습니다.
- **공공데이터포털 직접 이용**　[공공데이터포털](https://www.data.go.kr/)에서 해당 API 활용을 신청합니다. `KOSHA_RELAY_URL`을 빈 문자열로 설정하고 `DATA_GO_KR_KEY`에 발급받은 키를 넣습니다.

온라인으로 조회할 수 있는 자료는 다음과 같습니다.

- **재해사례와 첨부 자료**　`search_accident_cases`, `get_accident_case_attachments`
- **건설업·전 업종 사망사고**　`search_construction_fatal_accidents`, `search_all_fatal_accidents`
- **안전보건자료**　`search_safety_materials`
- **물질안전보건자료**(MSDS)　`search_msds`
- **보호구 안전인증**　`search_ppe_certification`
- **안전보건법령 스마트검색**　`search_safety_law_smart`

[환경변수 예시](./.env.example) · [데이터 출처](./docs/DATA_SOURCES.md) · [API 명세](./docs/API-SPECS.md)

</details>

<details>
<summary><strong>인터넷 없이 조회할 수 있는 자료와 수록 범위</strong></summary>

설치 후에는 패키지에 담긴 자료를 검색할 수 있습니다. 자료별 수록 범위와 기준일은 [자동 집계 목록](./docs/INVENTORY.md)을 확인하세요.

| 자료 | 이 저장소에 수록된 범위 |
| --- | --- |
| 문서 | <!-- INV:DOCUMENTS_TOTAL -->19<!-- /INV:DOCUMENTS_TOTAL -->종을 작성 주기·범위·발주처 등에 따라 나눈 문서 ID <!-- INV:DOCID_MASTER -->94<!-- /INV:DOCID_MASTER -->개 |
| 서식 | 한글·PDF·엑셀·Markdown <!-- INV:FORMS_TOTAL -->132<!-- /INV:FORMS_TOTAL -->건의 목록. 일부는 원본을 내려받을 링크로 제공 |
| 핵심 법령·고시 | <!-- INV:LAW_BUNDLE_COUNT -->10<!-- /INV:LAW_BUNDLE_COUNT -->개에서 선별한 조문 <!-- INV:LAW_ARTICLES -->90<!-- /INV:LAW_ARTICLES -->개. 법령별로 수록 범위와 동기화 날짜가 다름 |
| KOSHA Guide | 본문 <!-- INV:KOSHA_BODY -->1,040<!-- /INV:KOSHA_BODY -->건. 폐지된 자료도 포함하므로 사용 전 상태 확인 |
| 작업과 근거의 연결 | 작업·위험요인·대책·법령·문서 등 <!-- INV:GRAPH_TOTAL -->5,924<!-- /INV:GRAPH_TOTAL -->개 항목과 <!-- INV:GRAPH_EDGES -->46,298<!-- /INV:GRAPH_EDGES -->개 연결 |

재배포 조건에 따라 별도 자료를 받아야 하는 도구도 있습니다. 예를 들어 `search_sif_archive`를 쓰려면 원본 데이터를 따로 준비해야 합니다.

</details>

## 개발과 기여

| 찾는 내용 | 문서 |
| --- | --- |
| 제품 범위와 현장 업무 흐름 | [설계 원칙](./docs/IDENTITY.md) · [문서 작성과 보관](./docs/LEGAL-DUTY-LIFECYCLE.md) · [사용 예시](./examples/) |
| 도구와 데이터 구조 | [아키텍처](./docs/ARCHITECTURE.md) · [작업과 근거의 연결](./docs/OPERATIONAL-ONTOLOGY.md) · [JSON-LD 작성법](./docs/JSONLD-AUTHORING-GUIDE.md) |
| 다른 서비스에 엔진 연결 | [`createSafetyEngine`으로 서비스의 저장소 사용하기](./docs/HOST-STORAGE.md) |
| 문제 신고와 기여 | [이슈](https://github.com/ratelworks/agent-safety-oss/issues) · [기여 방법](./CONTRIBUTING.md) · [보안 신고](./SECURITY.md) · [변경 기록](./CHANGELOG.md) |

<details>
<summary><strong>소스에서 실행하기</strong> · Git과 Node.js 필요</summary>

```sh
git clone https://github.com/ratelworks/agent-safety-oss.git
cd agent-safety-oss
npm ci
npm run build
node build/cli.js tools
```

화면을 열려면 `node build/cli.js viewer`를 실행합니다. AI 비서에 연결하려면 [AI 비서에 연결하기](#ai-비서에-연결하기)의 설정에서 `command`를 `node`로 바꾸고 `args`에는 빌드한 `build/cli.js`의 **절대 경로**와 `serve`를 순서대로 넣습니다. 아직 배포하지 않은 변경은 [변경 기록](./CHANGELOG.md)의 맨 위에 적습니다.

</details>

<details>
<summary><strong>제공·개발과 수상 이력</strong></summary>

황룡건설(주) 안전보건기획부가 현장 사례를 제공하고 업무 흐름을 검증합니다. 주식회사 라텔웍스가 도구를 설계·개발하고 오픈소스를 유지합니다.

| 시기 | 수상 내역 |
| --- | --- |
| 2025.07 | AI·스마트 산업안전기술 우수사례 경진대회 **대상**(고용노동부장관상) · 황룡건설(주), 개발 ㈜라텔웍스 |
| 2025.09 | 위험성평가 우수사례 발표대회 **우수상**(대전지방고용노동청장상) · 황룡건설(주), 개발 ㈜라텔웍스 |
| 2026.01 | 사이드임팩트 2025 AI 트랙 **우승**(브라이언임팩트재단) · ㈜라텔웍스 |

</details>

코드는 [MIT 라이선스](./LICENSE)로 배포합니다. 법령, 공공자료, 발주기관 기준의 출처와 재사용 조건은 [NOTICE](./NOTICE.md)와 각 기관의 공시 원문에서 확인하세요.
