# 두 안전평가의 문서 작성과 증빙 관리

`assess_safety_evidence`는 한 회사 안에서 원본 한 건을 본사, 해당 현장, 고용노동부 명부에서 재사용합니다. 기본 실행은 로컬 계산입니다. 저장과 서명은 사용자가 관리합니다. 개인정보가 든 원본과 결과물은 접근이 제한된 곳에 보관하세요.

## 준비 순서

1. `year`는 실적연도입니다. `siteIds`와 `levelPeriod`에 국토부 대상 현장과 자료 기간을 지정합니다. 기간을 생략하면 실적연도 전체가 임시 범위입니다. `profile`에 신청 조건·순위·명부 확인 여부와 업체 공통 정보 `header`를 입력합니다.
2. `level.hq.items`와 `level.sites[].items`의 `requirements`에서 세부 증빙을 고릅니다. `id`를 증빙의 `document`로 쓰고 `fields`에 같은 이름의 칸을 채웁니다. 사업주 방문과 인력 등은 `documentFields`의 종류별 항목을 씁니다. `headerFields`가 공통 칸입니다. 수기 채점은 인용한 세부 증빙 배점 이내에서 합니다. 예를 들어 본사 A1.2의 방문 근거는 최대 3점입니다.
   - 안전·보건관리자가 계속 선임 중이면 `fields`에 `"선임상태":"선임 중"`을 넣고 `종료일`은 생략합니다. 종료한 경우에는 실제 종료일을 적습니다. 두 경우 모두 해당 연도 근무일수를 확인합니다.
3. `uploads`에는 파일명 `name`과 본문 `base64`를 한 번 넣습니다. 각 증빙의 `attachments`에 `role`과 파일 바이트의 `sha256`, 해당 시 `expires`를 지정합니다. 건별 15MB, 합계 96MB 이내입니다. 파일명이나 보관 위치만 있으면 원본 확인 전으로 남습니다. 내부 작성 서류에는 결재본을 붙이고 `approved`로 서명 확인을 기록합니다. 실제 문서와 실적을 대조한 뒤 `verified`를 지정합니다. `checks`에서 누락과 만료를 확인합니다.
4. 방문 사진의 해시를 `visit.photoRef`로 씁니다. 참석자는 본사 두 줄, 현장 두 줄 순서로 각 줄에 소속/직급/성명을 적습니다. 점검 내용·위험·지원은 한 줄씩 대응합니다. 이행 여부는 이행 또는 미이행으로 씁니다. 인력의 `personId`에는 사내 식별자를 사용합니다. 명부에 현장 이동이 있으면 선임 기간별로 기록하고 인원은 한 번만 셉니다.
5. `bundle`에 `{"agency":"level"}` 또는 `{"agency":"prevention"}`을 주면 도구 응답의 `structuredContent.bundle.base64`에 작성용 ZIP이 옵니다. 사업주가 서명한 별지 원본은 각 별지마다 활동 증빙과 구분해 첨부하고 `signedForms`에 별지별 `number`, 현재 응답의 `sourceHash`, 서명 파일의 `sha256`을 넣습니다. 정보가 달라지면 재대조해야 합니다. 검토본은 `stage`를 `reviewed`로 설정합니다. 국토부는 인용한 근거, 고용부는 적용 별지 서명본과 반영한 증빙을 묶습니다. 작성용 초안은 검토본에 들어가지 않습니다.

## 독립 실행 예시

```sh
node build/cli.js call assess_safety_evidence --year 2026 --siteIds '["S1"]' --profile '{"eligible":true,"safetyRequired":false}'
```

로컬 프로그램은 다음처럼 한글 작성 양식과 증빙목록을 내려받습니다.

```js
import { writeFileSync } from 'node:fs';
import { makeAssessmentBundle } from 'agent-safety-oss/assessment';
const input = {year:2026, siteIds:['S1'], evidence:[{
  id:'plan', date:'2026-01-02', kind:'other', document:'HQ-A1.4-3',
  title:'연간 안전계획', detail:'연간 과제 검토', fields:{'중점 과제':'개구부 점검'},
}]};
const result = makeAssessmentBundle(input,{agency:'level'});
writeFileSync(result.name,result.bytes);
```

## 기준과 한계

- 2027년도 시공자 본사 19개·현장 20개 항목에 [건설공사 안전관리 업무수행 지침 제69조 및 별표 14](https://www.law.go.kr/admRulInfoP.do?admRulSeq=2100000216960)의 세부 질문을 연결했습니다. 63개 질문의 자료 이름과 작성칸은 준비용 권장 구성입니다. 해당 연도 해설서 및 현장별 해당 여부를 대조하세요.
- [고용노동부고시 제2023-45호](https://www.law.go.kr/admRulInfoP.do?admRulSeq=2100000228660)의 별표 1·2 및 별지 1~4호를 사용합니다. 동봉한 HWPX는 국가법령정보센터 HWP 서식을 변환한 작성용입니다. 발급기관 증명서, 공식 승인서와 서명은 담당자가 확보합니다. 형식·해시 대조는 문서 내용이나 서명의 진위를 보증하지 않습니다.
- 두 평가는 별도 산정합니다. 서명본과 첨부, 최신 공고의 요건을 제출 전에 확인하세요. 기관 접수·공식 확정·개별 공고의 입찰 가점은 자동 처리하지 않습니다.
