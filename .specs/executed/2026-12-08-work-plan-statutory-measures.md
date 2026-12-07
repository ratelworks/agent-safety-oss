---
spec_id: 2026-12-08-work-plan-statutory-measures
status: executed
created: 2026-12-08
priority: P1
estimated_hours: 4
---

# 차량계 작업계획서 초안에 그 장비의 법정 조치를 싣는다

## 지금 상태

차량계 하역운반기계·차량계 건설기계 작업계획서 초안의 「권장 안전대책」 표는 서류에 이어진 지침과 재해유형에서 끌어온 대책 이름이다.
지게차 서류에 「추락방호망」「자동화·무인화」「화학물질 방호복」이, 굴착기 서류에 「LOTO」「인터록·연동장치」가 근거 없이 이름만 실린다.
현장에서 이 표를 보고 무엇을 해야 하는지 알 수 없다.

같은 번들에 그 장비로 일할 때 지켜야 할 조치가 조문 원문으로 이미 있다(안전보건규칙 제2편 제1장 제10절·제12절).
작업 조건 「차량계 건설기계 사용」은 조문 4개만 가지고 있고, 초안에 작업명을 적었을 때만 서류에 실린다.
차량계 하역운반기계에는 작업 조건이 없다.

## Requirements (EARS)

- R1. WHEN 서류가 작업 조건에 이어져 있을 때(서류 노드의 `usesCondition`), SYSTEM SHALL 작업명·조건 입력이 없어도 그 조건의 조치를 초안의 「작업 조건별 지켜야 할 조치」 구획에 싣는다.
- R2. WHEN 서류가 장비별 조건에 이어져 있고(`usesConditionWhenNamed`) 초안 입력에 그 장비 이름이 있을 때, SYSTEM SHALL 그 장비의 조치를 같은 구획에 싣는다. IF 입력에 그 장비 이름이 없으면, SYSTEM SHALL 싣지 않는다(쓰지 않는 장비의 조치를 서류에 넣지 않는다).
- R3. SYSTEM SHALL 작업 조건 「차량계 하역운반기계 사용」을 둔다 — 제38조제1항제2호, 제39조제1항, 제40조제1항제2호, 제98조제1항, 제99조제1항, 제171조, 제172조제1항, 제173조, 제174조, 제175조, 제176조, 제177조, 제178조제2항.
- R4. SYSTEM SHALL 작업 조건 「지게차 사용」을 둔다 — 제178조제1항, 제179조, 제180조, 제181조, 제182조, 제183조제1항.
- R5. SYSTEM SHALL 작업 조건 「차량계 건설기계 사용」에 제98조제1항, 제99조제1항, 제197조, 제198조, 제201조~제206조를 더한다.
- R6. SYSTEM SHALL 작업 조건 「굴착기 사용」을 둔다 — 제221조의2, 제221조의3제1항, 제221조의4, 제221조의5.
- R7. 조치 문장은 번들의 조문 원문 줄 그대로다(머리 문장과 호는 ' … ' 로 잇는다). 시험이 조치 문장마다 그 조문 원문에 있는지 본다.
- R8. WHEN 서류에 조건 조치가 실릴 때(R1), SYSTEM SHALL 그 서류의 「권장 안전대책」 표를 싣지 않는다 — 같은 서류에 근거 조문이 붙은 조치가 있다.
- R10. 서류에 이어진 조건의 조치 가운데 작업계획서 작성 의무 조문(제38조)은 조치 줄로 싣지 않는다 — 작업계획서 자체가 그 이행이다. (알림·작업지휘자는 서식 칸이 따로 있다.)
- R11. SYSTEM SHALL 조치 줄 맨 앞에 근거 조의 번호와 제목을 둔다("제172조(접촉의 방지) ① …") — 무엇에 관한 조치인지 먼저 보이게. 조치 문장이 조 번호로 시작하면 다시 붙이지 않는다. 작업 조건 조치를 싣는 모든 서류에 같다.
- R9. 차량계 하역운반기계 작업계획서는 「차량계 하역운반기계 사용」(장비 이름이 있으면 「지게차 사용」), 차량계 건설기계 작업계획서는 「차량계 건설기계 사용」(장비 이름이 있으면 「굴착기 사용」)에 잇는다.

## Acceptance Criteria

- [x] 새 시험 `mcp:test:work-plan-measures` — 고치기 전 38건 실패, 고친 뒤 46건 통과
- [x] 두 서류의 한글 파일·본문 초안에 조건 조치와 근거 조문이 있고 「권장 안전대책」 표가 없다
- [x] 장비 이름이 없으면 「지게차 사용」「굴착기 사용」 조치가 없고, 있으면 있다
- [x] 다른 작업계획서(굴착 등)의 초안은 그대로다
- [x] 기존 게이트(typecheck·graph·verify-all·oss-hygiene·test·hwpx·dclx·doclang) 통과

## Design

- 서류 → 조건 연결은 서류 노드의 두 목록이다. 조건을 찾는 길은 작업 조건 층 하나를 그대로 쓴다(이름 맞춤).
- 장비 이름은 초안 입력의 글 값 전체에서 찾는다(문서 정보의 현장 이름·회사 이름 칸은 뺀다).
- 초안에 작업명도 있어 같은 조건이 두 길로 잡히면 한 번만 싣는다.
- 조치 문장은 이주 스크립트가 조문 노드에서 줄을 뽑아 만든다(손으로 옮겨 적지 않는다).

## File Structure

- `src/ontology/graph/nodes/conditions/cargo_vehicle.jsonld` · `forklift.jsonld` · `excavator.jsonld` (신규)
- `src/ontology/graph/nodes/conditions/construction_vehicle.jsonld` (조치 추가)
- `src/ontology/graph/nodes/documents/work-plan-vehicle-cargo.jsonld` · `work-plan-vehicle-construction.jsonld` (연결)
- `src/ontology/graph/context.jsonld` (두 속성)
- `src/tools/generate-safety-document.ts` · `src/lib/doclang-serializer.ts` (구획 싣기·표 빼기)
- `scripts/migrations/add-vehicle-work-conditions.ts` (조치 뽑기, 다시 돌려도 같음)
- `scripts/test/test-work-plan-measures.ts` (신규) · `scripts/test/test-draft-readability.ts` (대책 표 머리는 그 표를 싣는 서류에서 본다)
- `src/lib/work-conditions.ts` (조건을 노드 주소로 가져오기, 근거 조의 제목) · `src/lib/graph-nodes-loader.ts` (서류 → 조건 연결)

## 하지 않는 것

- 다른 작업계획서 7종의 조건 연결 — 서류마다 조문을 대조해야 한다
- 「적용 KOSHA Guide」 표에서 장비와 무관한 지침을 가려내는 일
- 재해유형 노드 `crushing` 의 이름·설명 정리
- 조치 문장을 쉬운 말로 다시 쓰는 일 — 원문 그대로 싣는다
