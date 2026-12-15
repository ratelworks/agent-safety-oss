import { z } from "zod";
import type { ToolDefinition, McpToolResult } from "../lib/types.js";
import { getDocument, neighborsByEdge } from "../lib/graph-nodes-loader.js";
import { COMMON_RESPONSE_META } from "../config/constants.js";
// Issue #6 lateral (2026-05-22) — industry 자연어 alias
import { aliasedEnum, INDUSTRY_ALIASES } from "../lib/input-aliases.js";

// 파일 최상단 상수 — 사업장 조건 + 작업 조건이 특정 법정문서·조문 적용 대상인지 자동 판정
//
// 입력:
//   docId      — 검사 대상 법정문서
//   scale      — 사업장 규모 (workforce/constructionValue/industry)
//   workConditions — 작업 조건 (depthM, height, ...)
//
// 출력:
//   document.verdict — applies(대상) / not_applicable(대상 아님) / needs_input(입력 필요) / check(사람 확인)
//   document.applies — verdict 가 applies 일 때만 true
//   document.reason  — 판정 근거, missingInputs — 넣으면 가릴 수 있는 값, checks — 사람이 확인할 것
//   crossCutting     — 사업장 규모·작업 조건에 걸리는 공통 의무 (해당 / 해당 없음 / 입력 필요 / 사람 확인)

const ScaleSchema = z
  .object({
    workforce: z.number().int().min(0).optional().describe("상시 근로자 수"),
    constructionValue: z.number().min(0).optional().describe("총 공사금액 (억원)"),
    industry: aliasedEnum(
      ["construction", "manufacturing", "service", "other"] as const,
      INDUSTRY_ALIASES,
    ).optional().describe("업종. 자연어 alias 허용: 건설→construction, 제조→manufacturing, 서비스→service, 기타→other."),
    subcontractor: z.boolean().optional().describe("건설업에서 관계수급인(하도급)이면 true, 발주자에게서 처음 도급받았거나 자기공사면 false. 안전관리자 선임 기준 금액이 다르다 (시행령 별표 3)."),
  })
  .optional();

const WorkConditionsSchema = z
  .object({
    depthM: z.number().min(0).optional().describe("굴착·터파기 깊이(m). graph 룰 applic:excavation_2m_plus 평가"),
    heightM: z.number().min(0).optional().describe("작업 높이(m). graph 룰 applic:fall_protection_2m 평가"),
    workType: z.string().optional().describe("작업 종류 슬러그 (excavation 등)"),
    edgeOpen: z.boolean().optional().describe("개구부·단부 노출 여부. graph 룰 applic:edge_work·fall_protection_2m 평가"),
    confinedSpace: z.boolean().optional().describe("밀폐공간 작업 여부. graph 룰 applic:confined_space 평가 (송기마스크·산소측정 강제)"),
    hotWork: z.boolean().optional().describe("화기작업 (용접·용단·연마) 여부. graph 룰 applic:hot_work 평가 (화기허가서·소화기 강제)"),
    hazardousChemical: z.boolean().optional().describe("화학물질 취급 여부. graph 룰 applic:chemicals_handling·hazard_factor_exposed 평가"),
    contractor: z.boolean().optional().describe("도급 사업장 여부. graph 룰 applic:contractor 평가"),
    machineType: z.string().optional().describe("기계·기구 종류 (프레스, 크레인 등). graph 룰 applic:safety_certification_13·safety_inspection_11·voluntary_safety_confirmation_21 평가"),
    noiseExposure: z.boolean().optional().describe("소음 노출 여부. graph 룰 applic:hazard_factor_exposed 평가"),
    dustExposure: z.boolean().optional().describe("분진 노출 여부. graph 룰 applic:hazard_factor_exposed 평가"),
    vibrationExposure: z.boolean().optional().describe("진동 노출 여부. graph 룰 applic:hazard_factor_exposed 평가"),
    ongoingAssessmentSelected: z.boolean().optional().describe("위험성평가 상시평가 선택 여부. graph 룰 applic:ongoing_assessment_selected 평가"),
  })
  .optional();

const inputSchema = z.object({
  docId: z.string().min(1).describe("법정문서 docId"),
  scale: ScaleSchema,
  workConditions: WorkConditionsSchema,
});

type Input = z.infer<typeof inputSchema>;

// 판정은 lib/scale-applicability 한 곳에서 한다 — 문서 판정과 공통 의무가 같은 조건 노드를 같은 방식으로 평가한다.
// 조건이 읽는 입력이 없으면 적용·면제로 확정하지 않고 "입력 필요"로 낸다.
import type { ApplicabilityContext } from "../lib/applicability-rule.js";
import { judgeDocumentApplicability, judgeScaleApplicabilities } from "../lib/scale-applicability.js";
import { loadMaster } from "../lib/master-loader.js";

/** scale (사업장 규모) + workConditions (작업 조건) → 조건 평가 입력 */
function toContext(scale: Input["scale"], workConditions: Input["workConditions"]): ApplicabilityContext {
  return {
    workforce: scale?.workforce,
    constructionValue: scale?.constructionValue,
    industry: scale?.industry,
    subcontractor: scale?.subcontractor,
    workHeight: workConditions?.heightM,
    workDepth: workConditions?.depthM,
    workType: workConditions?.workType,
    edgeOpen: workConditions?.edgeOpen,
    confinedSpace: workConditions?.confinedSpace,
    hotWork: workConditions?.hotWork,
    hazardousChemical: workConditions?.hazardousChemical,
    contractor: workConditions?.contractor,
    machineType: workConditions?.machineType,
    noiseExposure: workConditions?.noiseExposure,
    dustExposure: workConditions?.dustExposure,
    vibrationExposure: workConditions?.vibrationExposure,
    ongoingAssessmentSelected: workConditions?.ongoingAssessmentSelected,
  };
}

const VERDICT_LINE: Record<string, string> = {
  applies: "✅ 대상 (작성 의무)",
  not_applicable: "대상 아님",
  needs_input: "입력 필요 — 아래 값을 넣어야 가릴 수 있습니다",
  check: "사람 확인 — 입력만으로는 가릴 수 없습니다",
};

async function handler(rawInput: unknown): Promise<McpToolResult> {
  const input: Input = inputSchema.parse(rawInput ?? {});

  const doc = await getDocument(input.docId);
  if (!doc) {
    return {
      content: [{ type: "text", text: `docId='${input.docId}' Document 노드 미발견.` }],
      structuredContent: { found: false, docId: input.docId },
      isError: true,
    } as McpToolResult;
  }

  const ctx = toContext(input.scale, input.workConditions);
  const scopeNote = typeof doc.applicableWhen?.scaleNotes === "string" ? doc.applicableWhen.scaleNotes : undefined;
  const masterScope = loadMaster().documents.find((d) => d.docId === input.docId)?.applicableScope;
  const docResult = await judgeDocumentApplicability(doc, masterScope ?? scopeNote, ctx);
  const scale = await judgeScaleApplicabilities(ctx);
  const crossCutting = {
    applies: scale.applies,
    exempts: scale.exempts,
    needsInput: scale.needsInput,
    checks: scale.checks,
    missingInputs: scale.missingInputs,
    triggeredRules: scale.triggeredRules,
    enforcedControls: scale.enforcedControls,
  };

  // graphology BFS — Document.requires Activity 노드들의 causedBy Hazard 추적 (위험성평가 통합)
  const requiredActivities = await neighborsByEdge(doc["@id"], "requires");
  const relatedHazards: string[] = [];
  for (const actId of requiredActivities) {
    const hzs = await neighborsByEdge(actId, "causedBy");
    relatedHazards.push(...hzs);
  }
  const uniqueHazards = Array.from(new Set(relatedHazards));

  const payload = {
    docId: input.docId,
    title: doc.title,
    document: { ...docResult, ...(scopeNote ? { scopeNote } : {}) },
    crossCutting,
    inputScale: input.scale,
    inputWorkConditions: input.workConditions,
    relatedActivities: requiredActivities,
    relatedHazards: uniqueHazards, // 그래프 BFS 2-hop — Document → Activity → Hazard
    graphologyHops: { requires: 1, hazards: 2 },
    _meta: COMMON_RESPONSE_META,
  };

  const text = [
    `# 적용성 판정 — ${doc.title} (docId=${doc.docId})`,
    `결과: ${VERDICT_LINE[docResult.verdict]}`,
    `근거: ${docResult.reason}`,
    ...(docResult.missingInputs.length > 0 ? [`넣을 값: ${docResult.missingInputs.join(", ")}`] : []),
    ...(docResult.checks.length > 0 ? ["확인할 것:", ...docResult.checks.map((c) => `  · ${c}`)] : []),
    ...(scopeNote ? [`문서의 조건 메모: ${scopeNote}`] : []),
    "",
    `## 사업장 규모·작업 조건에 걸리는 공통 의무`,
    ...(crossCutting.applies.length > 0
      ? ["[해당]", ...crossCutting.applies.map((a) => `  + ${a}`)]
      : []),
    ...(crossCutting.exempts.length > 0
      ? ["[해당 없음]", ...crossCutting.exempts.map((e) => `  - ${e}`)]
      : []),
    ...(crossCutting.checks.length > 0
      ? ["[사람 확인]", ...crossCutting.checks.map((e) => `  ? ${e}`)]
      : []),
    ...(crossCutting.needsInput.length > 0
      ? [`[입력 필요] 넣으면 가릴 수 있는 값: ${crossCutting.missingInputs.join(", ")}`, ...crossCutting.needsInput.map((e) => `  ? ${e}`)]
      : []),
    ...(crossCutting.enforcedControls.length > 0
      ? ["", "## 적용 룰에 따른 강제 통제수단 (자동 도출)",
         ...crossCutting.enforcedControls.map((c) => `  → ${c}`)]
      : []),
    "",
    JSON.stringify(payload, null, 2),
  ].join("\n");

  return {
    content: [{ type: "text", text }],
    structuredContent: payload,
  } as McpToolResult;
}

export const queryApplicabilityTool: ToolDefinition = {
  name: "query_applicability",
  title: "법정문서·조문 적용성 자동 판정 (50인·50억·작업조건)",
  description:
    "사업장 규모(workforce/constructionValue/industry/subcontractor) + 작업 조건(depthM/heightM/workType) 입력 시 특정 법정문서(docId)가 대상인지 가리고, 같은 조건에 걸리는 공통 의무를 함께 안내. 판정은 네 값 — applies(대상)·not_applicable(대상 아님)·needs_input(입력 필요)·check(사람 확인). 조건을 가릴 입력이 없으면 적용·면제로 확정하지 않고 넣을 값을 알려 준다. 작업 시작 전 사전 점검에 활용.",
  inputSchema,
  handler,
};
