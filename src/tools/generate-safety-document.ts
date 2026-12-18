// ─────────────────────────────────────────────────────────────────────────────
// generate-safety-document.ts (P-PAPER-2a — Generic Renderer v0.7)
//
// 안전관리 법정문서 *완성 본문* 생성 도구. 54종 모든 의무 문서 cover.
//
// review_safety_document(검수)와 직교: review는 *입력 검증*, generate는 *출력 합성*.
//
// 본 OSS 비전: 현장 실무자(50억 미만 현장 현장소장 + 안전관리자)의
//             54종 법정문서 작성을 *수기 → 페이퍼리스* 단계로 도약.
//
// v0.7 변경:
//   - work_plan_excavation 전용 renderer → Document.sections 기반 generic renderer
//   - 모든 docId 자동 처리 (sections 메타가 정의된 모든 Document)
//
// 환각 차단:
//   - 모든 KOSHA·법령·처벌 인용은 그래프 노드 IRI 통해 결정론적
//   - LLM 추론이 아닌 그래프 탐색 결과
// ─────────────────────────────────────────────────────────────────────────────

import { reviewSignalPlan } from "../lib/work-plan-signals.js";
import { getNodeSync } from "../lib/graph-nodes-loader.js";
import { saveDclx, saveHwpxFromDoclang, type HwpxExportResult } from "../lib/hwpx-export.js";
import { z } from "zod";
import type { ToolDefinition, McpToolResult } from "../lib/types.js";
import {
  getDocument,
  getNode,
  neighborsByEdge,
  listDocuments,
  type DocumentNode,
  type DocumentSection,
  type AnyNode,
  type NodeWithFacets,
} from "../lib/graph-nodes-loader.js";
import { renderIri } from "../lib/iri-renderer.js";
import { extractArticleBody, extractAnnexBody } from "../lib/law-body-extractor.js";
import { buildReport, validateDocumentInput, type ValidationIssue, type ValidationReport } from "../lib/input-validator.js";
import { blankApprovalRoles, resolveApprovalChain, responsibleNameFromSigns, ROLE_GROUPS } from "../lib/approval-chain.js";
import { applyTbmStructure } from "../lib/tbm-record.js";
import { COMMON_RESPONSE_META } from "../config/constants.js";
// Issue #5 lateral (2026-05-22) — KST 기준 작성일 fallback
import { kstToday } from "../lib/datetime-kst.js";
import { findSecondNamedWork, getWorkSteps, pickFocusSteps, stepNameHasWord, stepWordsOf, type ResolvedWorkSteps } from "../lib/work-steps.js";
import { resolveWorkConditions, resolveConditionsByIri, RULE_SCOPE, type ResolvedCondition } from "../lib/work-conditions.js";
import { applyInputMigrations, readInputMigrations } from "../lib/input-migrations.js";
import { fieldDetailTable } from "../lib/field-detail.js";
import { conditionRuleLine, mergeConditionMeasures, pendingGuideNote, CONDITION_MEASURES_TITLE, CONTROL_GENERAL_NOTE, CONTROL_TABLE_HEADERS, CONTROL_TIER_LABELS, HAZARD_TABLE_HEADERS, HAZARDS_UNDECIDED_TEXT, hazardCategoryLabel, hazardSectionTitle, koshaGuideRows, legalExcerpt, META_TABLE_TITLE, numberedSections, sectionHeadingWithSource, resolveDraftFieldValue, serializeSafetyDocumentToDoclang, workConditionRows, type SafetyDocumentDoclangInput, type WorkConditionMeasures, type WorkStepTable } from "../lib/doclang-serializer.js";

/** 지침 노드를 근거로 실어도 되는 검증 상태 — 그 밖(확인 대기·임시·상태 없음)은 근거로 싣지 않고 따로 알린다 */
const GUIDE_CONFIRMED_STATUSES: readonly string[] = ["verified", "kosha_verified", "kosha_live_verified"];
/** 위계 단계 이름뿐인 대책 노드의 분류 값 (노드 _meta.category) */
const CONTROL_TIER_NODE_CATEGORY = "eric_pp_hierarchy";
/** 작업 단계별 표에서 한 줄(단계·재해유형)에 적는 근거 수 */
/** 서류에 싣는 별표 본문 상한 — 작업계획서의 별표 4 처럼 그 서류가 갖출 항목 목록이면 잘리지 않게 */
const ANNEX_BODY_MAX_CHARS = 2000;
const WORK_STEP_BASIS_PER_ROW = 3;
/** 적용 KOSHA Guide 표에 싣는 행 수 (결재본 Markdown) */
const KOSHA_LIST_MAX = 30;
/** 공종을 하나로 정하지 못했을 때 보여 줄 후보 수 */
const MAX_TIED_CANDIDATES = 5;
/** 대책·조건 조치의 근거 표기에서 KOSHA Guide 번호를 꺼낸다 — "KOSHA Guide D-C-9-2026 10" → D-C-9-2026 */
const GUIDE_REF_PATTERN = /KOSHA Guide ([A-Z](?:-[A-Z])?-\d+-\d{4})/g;
/** 위험성평가 결과를 적는 서류 — 단계 표에 현장이 채울 결과 칸을 붙인다 (시행규칙 제37조의3제2호) */
const RISK_RESULT_DOC = /risk_assessment|daily_tbm/;
const RISK_RESULT_COLUMNS = ["위험성 수준 결정 결과", "개선대책 이행 결과"] as const;
/** 작업 조건을 읽는 초안 칸 — 작업명과 함께 조건 이름(강풍·야간작업 등)을 찾는다 */
const CONDITION_DRAFT_KEYS = ["workConditions", "conditions", "작업조건", "작업 조건", "weather", "날씨"];
/** 작업계획서 작성 의무 조문(제38조) — 작업계획서 자체가 그 이행이라 서류에 이어진 조건의 조치 줄로는 싣지 않는다 */
const PLAN_WRITING_DUTY_ARTICLE = "art:기준규칙:38";
/** 장비 이름을 찾지 않는 초안 칸 — 현장·회사 이름에 든 낱말을 장비 이름으로 읽지 않는다 */
const NAME_ONLY_DRAFT_KEYS = new Set(["documentNumber", "documentId", "siteName", "projectName", "companyName", "compileDate", "planDate", "compiler", "supervisor", "metadata"]);
/** 그날 작업만 다루는 서류 — 작업명이 단계를 가리키면 그 단계만 싣는다 */
const SINGLE_DAY_DOC = /^daily_tbm$/;

const inputSchema = z.object({
  docId: z.string().describe("작성할 법정문서 docId — listDocuments / getSafetyDocumentGuide 로 확인"),
  draft: z
    .record(z.string(), z.unknown())
    .optional()
    .default({})
    .describe("작업 조건 + 사용자 작성 본문 (key·value 자유 형식). workName(작업명)이 공종·작업 단계를 가리키면 단계별 위험요인 표를 붙이고, workConditions(예: [\"강풍\", \"야간작업\"])나 작업명에 든 작업 조건은 그 조건에서 이 작업이 지켜야 할 조치를 근거 조문·기준값과 함께 싣는다. useProfile=true 시 사업장·결재선 등은 SSoT 자동 채움."),
  useProfile: z
    .boolean()
    .optional()
    .default(true)
    .describe("SSoT 사이트 프로파일 자동 채움 사용 여부 (기본 true). register_site 등으로 등록한 사업장·직원·장비·결재선 정보가 자동 적용됨."),
  siteId: z
    .string()
    .optional()
    .describe("자동 채움에 사용할 사업장 ID. 미지정 시 첫 등록 사업장 사용."),
  projectId: z
    .string()
    .optional()
    .describe("자동 채움에 사용할 현장 ID. 미지정 시 사업장의 첫 현장 사용."),
  format: z
    .enum(["dclx", "hwpx", "md", "doclang"])
    .default("dclx")
    .describe("출력 형식. dclx(기본)=정본을 DocLang 아카이브(.dclx) 파일로 저장하고 경로와 미리보기 Markdown 을 돌려줌 · hwpx=정본(.dclx)을 저장하고 그 정본에서 한글 파일을 만듦 · md=Markdown 본문만(파일 없음) · doclang=정본과 같은 DocLang 0.11 XML 글자만(파일 없음). 정본·한글 파일에는 결재·제출용 본문만 들어간다(작성 안내·검사 상태 제외, 빈 칸은 빈칸)."),
  scale: z
    .object({
      workforce: z.number().optional(),
      constructionValue: z.number().optional(),
      industry: z.string().optional(),
    })
    .optional()
    .describe("현장 규모 — 적용성 추론용 (profile 미사용 시)"),
});

type Input = z.infer<typeof inputSchema>;
type OutputFormat = Input["format"];
/** 글자로 돌려주는 형식 — dclx·hwpx 는 파일로 저장한다 */
type TextFormat = Exclude<OutputFormat, "hwpx" | "dclx">;

interface KoshaGuideInfo {
  iri: string;
  guideNo: string;
  title: string;
  /** 현행 여부나 본문을 확인하지 못한 지침 노드 — 근거로 싣지 않고 따로 알린다 */
  pending?: boolean;
}

async function loadKoshaGuides(iris: string[]): Promise<KoshaGuideInfo[]> {
  const out: KoshaGuideInfo[] = [];
  for (const iri of iris) {
    const node = (await getNode(iri)) as
      | (AnyNode & { _meta?: { guideNo?: string }; title?: string; label?: string; verificationStatus?: string })
      | undefined;
    if (!node) continue;
    out.push({
      iri,
      guideNo: String(node._meta?.guideNo ?? iri.split("/").pop() ?? ""),
      title: String(node.title ?? node.label ?? renderIri(iri) ?? iri),
      ...(GUIDE_CONFIRMED_STATUSES.includes(String(node.verificationStatus ?? "")) ? {} : { pending: true }),
    });
  }
  return out;
}

interface ControlInfo {
  iri: string;
  slug: string;
  label: string;
  ericLevel: number;
}

async function appendControl(
  controlIri: string,
  seen: Set<string>,
  out: ControlInfo[],
): Promise<void> {
  if (seen.has(controlIri)) return;
  seen.add(controlIri);
  const node = (await getNode(controlIri)) as
    | (AnyNode & { slug?: string; label?: string; title?: string; ericLevel?: number })
    | undefined;
  if (!node) return;
  out.push({
    iri: controlIri,
    slug: String(node.slug ?? ""),
    label: String(node.label ?? node.title ?? controlIri),
    ericLevel: Number(node.ericLevel ?? 4),
  });
}

async function loadControls(
  guideIris: string[],
  directControlIris: string[] = [],
): Promise<ControlInfo[]> {
  const seen = new Set<string>();
  const out: ControlInfo[] = [];
  for (const cIri of directControlIris) {
    await appendControl(cIri, seen, out);
  }
  for (const gIri of guideIris) {
    const mitigated = await neighborsByEdge(gIri, "mitigatedBy");
    for (const cIri of mitigated) {
      await appendControl(cIri, seen, out);
    }
  }
  out.sort((a, b) => a.ericLevel - b.ericLevel);
  return out;
}

/** 대책 노드가 스스로 밝힌 쓰임 */
interface ControlUse {
  /** 어느 작업에서 쓰는 대책인가 (비어 있으면 작업을 가리지 않는 대책) */
  activities: string[];
  /** 대책이 아니라 위계 단계 이름뿐인 노드인가 ("Eliminate (제거)" 등 — 표의 우선순위 칸이 이미 싣는다) */
  tierName: boolean;
}

async function controlUse(controlIri: string): Promise<ControlUse> {
  const node = (await getNode(controlIri)) as (AnyNode & { appliesToActivity?: string[]; _meta?: { category?: string } }) | undefined;
  return { activities: node?.appliesToActivity ?? [], tierName: node?._meta?.category === CONTROL_TIER_NODE_CATEGORY };
}

/**
 * 작업을 짚은 서류의 권장 대책 후보 — 서류 종류의 안내서에 이어진 대책에 그 작업의 위험요인에 이어진 대책을 더하고,
 * 대책 노드가 밝힌 쓰임으로 가려 순서를 정한다.
 *   · 다른 작업의 대책(쓰임에 이 작업이 없는 것)과 위계 단계 이름뿐인 노드는 싣지 않는다 — 굴착의 흙막이 지보공을 철골작업에 싣지 않는다
 *   · 위계마다 이 작업에 쓰는 대책을 먼저, 작업을 가리지 않는 대책을 그 뒤에 싣는다
 *   · 같은 묶음 안에서는 작업 단계에 자주 나오는 위험요인의 대책부터 위험요인마다 고르게 돌아가며 싣는다(횟수 ÷ (이미 실은 수 + 1) 이 큰 쪽)
 * 서류에 직접 이어 둔 대책(서류 종류의 대책)은 가리지 않고 맨 앞에 둔다. 공종의 작업 분류를 모르면 쓰임으로 가리지 않는다.
 */
async function controlsForWork(
  controls: ControlInfo[],
  hazards: HazardInfo[],
  hazardCounts: Record<string, number>,
  workActivities: string[],
  docControlIris: Set<string>,
): Promise<ControlInfo[]> {
  const all = [...controls];
  const seen = new Set(all.map((c) => c.iri));
  for (const h of hazards) {
    for (const cIri of h.mitigatedBy) await appendControl(cIri, seen, all);
  }
  const use = new Map<string, ControlUse>();
  for (const c of all) use.set(c.iri, await controlUse(c.iri));
  const known = workActivities.length > 0;
  const forThisWork = (iri: string): boolean => known && (use.get(iri)?.activities ?? []).some((a) => workActivities.includes(a));
  const forAnyWork = (iri: string): boolean => !known || (use.get(iri)?.activities ?? []).length === 0;
  const byIri = new Map(all.map((c) => [c.iri, c]));

  const ranked = all.filter((c) => docControlIris.has(c.iri));
  const taken = new Set(ranked.map((c) => c.iri));
  const tiers = [...new Set(all.map((c) => c.ericLevel))].sort((a, b) => a - b);
  for (const tier of tiers) {
    for (const fits of [forThisWork, forAnyWork]) {
      const queues = hazards.map((h, order) => ({
        order,
        weight: hazardCounts[h.iri] ?? 1,
        list: h.mitigatedBy.filter((iri) => byIri.get(iri)?.ericLevel === tier && !use.get(iri)?.tierName && fits(iri)),
        used: 0,
      }));
      for (;;) {
        let best: (typeof queues)[number] | undefined;
        for (const q of queues) {
          q.list = q.list.filter((iri) => !taken.has(iri));
          if (q.list.length === 0) continue;
          const score = q.weight / (q.used + 1);
          const bestScore = best ? best.weight / (best.used + 1) : -1;
          // 점수가 같으면 아직 덜 실은 위험요인, 그다음 먼저 나온 위험요인
          if (!best || score > bestScore || (score === bestScore && (q.used < best.used || (q.used === best.used && q.order < best.order)))) best = q;
        }
        if (!best) break;
        const iri = best.list[0];
        taken.add(iri);
        ranked.push(byIri.get(iri)!);
        best.used++;
      }
    }
  }
  // 위험요인에 이어지지 않은 후보(서류 종류의 안내서에서 온 것) — 이 작업에 쓰거나 작업을 가리지 않는 것만 남긴다
  for (const c of all) {
    if (taken.has(c.iri) || use.get(c.iri)?.tierName) continue;
    const linkedToHazard = hazards.some((h) => h.mitigatedBy.includes(c.iri));
    if (!linkedToHazard && (forThisWork(c.iri) || forAnyWork(c.iri))) ranked.push(c);
  }
  return ranked.sort((a, b) => a.ericLevel - b.ericLevel);
}

interface HazardInfo {
  iri: string;
  slug: string;
  label: string;
  category: string;
  mitigatedBy: string[];  // 직접 매핑된 control IRIs
  koshaArchiveFacets: string[];  // KOSHA 자료실 facet IRIs (Phase A-2)
}

type HazardRawNode = NodeWithFacets & {
  slug?: string;
  label?: string;
  category?: string;
  description?: string;
};

function hazardFromNode(iri: string, node: HazardRawNode): HazardInfo {
  return {
    iri,
    slug: String(node.slug ?? ""),
    label: String(node.label ?? ""),
    category: String(node.category ?? ""),
    mitigatedBy: node.mitigatedBy ?? [],
    koshaArchiveFacets: node.koshaArchiveFacets ?? [],
  };
}

// decision 006 — 위험요인 환각 차단: 행정성 문서는 guidedBy→causedBy 위험 폴백을 금지한다.
// 위험요인이 본질적으로 불필요한 문서(선임·게시·대장·신청·교육·보고·협의체)에
// 근거 없는 위험을 그래프 추론인 양 출처 달아 제시 = over-dump = 환각.
// 작업성 문서(작업계획서·점검표·인허가·위험성평가)는 특정 작업 위험을 다루므로 폴백 유지.
const ADMINISTRATIVE_HAZARD_CATEGORIES = new Set<string>([
  "administrative", // 행정 일반 (관리규정·정책·게시물 등)
  "register",       // 대장·게시물 (선임 게시·관리대장)
  "report",         // 보고·진단보고
  "appointment",    // 선임서 (안전관리자·명예감독관·조정자 등)
  "application",    // 신청서 (인증·검사 신청)
  "education",      // 교육일지
  "council",        // 협의체·심의위원회
]);

// docId 패턴 → 행정성 위험 폴백 차단 여부 (documentCategory 메타 없는 fallback 노드용).
// inferCategoryFromDocId(양식 스타일용)와 분리 — 여기서는 *위험 폴백* 결정만 한다.
// 보수적 원칙(decision 006): 확실한 행정문서만 차단, 애매하면 작업성으로 두어 폴백 허용.
function isAdministrativeDocIdForHazard(docId: string): boolean {
  // (1) 최우선 — docId 의 *말미 토큰*이 문서 종류를 결정한다.
  //     예: safety_inspection_application 은 중간에 "inspection"이 있어도 본질은 신청서(application).
  //     선임(appointment)·신청(application)·접수(filing)·게시(posting)·정보제공(provision)·
  //     보고(report)·대장(register) 으로 끝나면 행정문서 → 위험 폴백 차단.
  if (/(_appointment|_application|_filing|_posting|_provision|_report|_register)$/.test(docId)) {
    return true;
  }
  // (2) 작업성 신호 — 점검(inspection/check/checklist)·작업계획·인허가·위험성평가는 폴백 허용.
  //     weekly_joint_inspection 등 합동점검도 작업성으로 둔다(decision 006 — 애매 문서는 작업성).
  if (/(^|_)(work_plan|work_permit|inspection|check|checklist|risk_assessment|hazardous_risk)/.test(docId)) {
    return false;
  }
  // (3) 기타 확실한 행정 신호 — 정책·규정·진단(보고서가 아닌 형태) 등.
  if (/(^|_)(policy|regulation|diagnosis)(_|$)/.test(docId)) {
    return true;
  }
  return false;
}

// 문서 성격(category) + docId 로 위험 폴백 허용 여부 판정 (decision 006).
// documentCategory 메타가 있으면 그것을 우선, 없으면 docId 패턴으로 추론.
function allowGuideFallback(category: string | undefined, docId: string): boolean {
  // decision 006: category 정규화(trim·소문자) — JSON 저작 시 대소문자/공백 드리프트로
  // 행정문서 위험 억제가 우회(over-dump 환각)되는 것을 방지.
  const c = category?.trim().toLowerCase();
  if (c) {
    return !ADMINISTRATIVE_HAZARD_CATEGORIES.has(c);
  }
  return !isAdministrativeDocIdForHazard(docId);
}

// docHazardIris(doc.hasHazard) 가 있으면 화이트리스트 모드 — KOSHA Guide causedBy 확장 안 함.
// 비어 있을 때만 KOSHA Guide의 causedBy로 추론 (over-dump 방지).
// allowFallback=false(행정성 문서, decision 006): 화이트리스트가 없으면 위험 0 — 폴백 금지.
async function loadHazards(
  guideIris: string[],
  docHazardIris: string[] = [],
  allowFallback: boolean = true,
): Promise<HazardInfo[]> {
  const seen = new Set<string>();
  const out: HazardInfo[] = [];
  const whitelist = docHazardIris.length > 0;
  for (const hIri of docHazardIris) {
    if (seen.has(hIri)) continue;
    seen.add(hIri);
    const node = (await getNode(hIri)) as HazardRawNode | undefined;
    if (node) out.push(hazardFromNode(hIri, node));
  }
  if (whitelist) return out;
  // decision 006 — 행정성 문서는 화이트리스트가 없으면 위험 0 (guidedBy→causedBy 폴백 차단).
  if (!allowFallback) return out;
  for (const gIri of guideIris) {
    const causedBy = await neighborsByEdge(gIri, "causedBy");
    for (const hIri of causedBy) {
      if (seen.has(hIri)) continue;
      seen.add(hIri);
      const node = (await getNode(hIri)) as HazardRawNode | undefined;
      if (node) out.push(hazardFromNode(hIri, node));
    }
  }
  return out;
}

// ─── Generic renderer ───
function buildSectionsFromRequiredFields(doc: DocumentNode): DocumentSection[] {
  // sections 메타 미정의 시 requiredFields 로 단일 섹션 합성 (호환 fallback)
  // legalSource·label에 IRI가 있으면 renderIri 적용 (가독성)
  const sourceText = (doc.legalBasis ?? []).map(renderIri).join(" · ");
  return [
    {
      title: "본문",
      legalSource: sourceText,
      fields: doc.requiredFields.map((f) => ({
        key: f.key,
        label: f.label,
        required: true,
        // requiredFields[].source 는 IRI 일 수 있음 → 가독 변환
        // 단 일반 텍스트(예: "별표 4 6호 사전조사 가")는 그대로
      })),
    },
  ];
}

// docId 패턴 → category 자동 추론 (fallback 노드용)
function inferCategoryFromDocId(docId: string): string {
  if (docId.startsWith("work_plan_")) return "construction_work";
  if (docId.startsWith("work_permit_")) return "permit";
  if (docId.startsWith("hazardous_risk_prevention")) return "construction_work";
  if (docId.endsWith("_register")) return "register";
  if (docId.endsWith("_report")) return "report";
  if (
    docId.startsWith("safety_health_") ||
    docId === "severe_accident_compliance" ||
    docId === "industrial_accident_report" ||
    docId === "health_safety_committee" ||
    docId === "contractor_safety_council" ||
    docId === "weekly_joint_inspection" ||
    docId === "monthly_education_log" ||
    docId === "health_examination_records" ||
    docId === "work_environment_measurement"
  ) {
    return "administrative";
  }
  return "construction_work";
}


function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

function setIfEmpty(draft: Record<string, any>, key: string, value: unknown): void {
  if (!isEmptyValue(value) && isEmptyValue(draft[key])) draft[key] = value;
}

function formatCellValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value) && value.every((item) => item && typeof item === "object" && !Array.isArray(item))) {
    return `${value.length}건 (아래 상세표 참조)`;
  }
  try {
    // decision 005/결함정정: 파이프 이스케이프는 formatMarkdownCell 이 단일 책임으로 처리한다.
    // 여기서 미리 이스케이프하면 formatMarkdownCell 과 이중 이스케이프(\\\|)되어 셀이 깨진다.
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatExampleValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function renderExampleLines(example: unknown): string[] {
  const text = formatExampleValue(example);
  if (!text.includes("\n") && text.length <= 160) return [`  - ${text}`];
  return [
    "  - 예시 JSON:",
    "    ```json",
    ...text.split(/\r?\n/).map((line) => `    ${line}`),
    "    ```",
  ];
}

function formatMarkdownCell(value: unknown): string {
  const text = formatCellValue(value) ?? "";
  return text.replace(/\\/g, "\\\\").replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|");
}

// draft 필드 해석은 doclang-serializer의 resolveDraftFieldValue 가 단일 소스 —
// md/doclang 두 렌더가 같은 필드에 다른 값을 넣는 drift 를 구조적으로 방지한다.
function getRawFieldValue(input: Input, fieldKey: string, fieldLabel?: string): unknown {
  return resolveDraftFieldValue((input.draft ?? {}) as Record<string, unknown>, fieldKey, fieldLabel);
}

function renderFieldDetailTable(field: { key: string; label: string }, value: unknown): string[] {
  const table = fieldDetailTable(field.key, value);
  if (!table) return [];
  return [
    "",
    `### ${field.label} 상세`,
    "",
    `| ${table.headers.join(" | ")} |`,
    `| ${table.headers.map(() => "---").join(" | ")} |`,
    ...table.rows.map((row) => `| ${row.map((cell) => formatMarkdownCell(cell)).join(" | ")} |`),
  ];
}

function normalizeDraftAliases(input: Input): void {
  const draft = (input.draft ?? {}) as Record<string, any>;
  const metadata = (draft.metadata ?? {}) as Record<string, any>;

  setIfEmpty(draft, "documentNumber", metadata.documentNumber ?? draft.documentId);
  setIfEmpty(draft, "siteName", metadata.siteName ?? metadata.projectName);
  setIfEmpty(draft, "projectName", metadata.projectName ?? metadata.siteName);
  setIfEmpty(draft, "compileDate", metadata.compileDate ?? metadata.planDate ?? metadata.assessmentDate ?? metadata.date);
  setIfEmpty(draft, "planDate", metadata.planDate ?? metadata.assessmentDate ?? metadata.date);
  setIfEmpty(draft, "compiler", metadata.compiler ?? metadata.author ?? metadata.supervisor);
  setIfEmpty(draft, "supervisor", metadata.supervisor);

  // 사용자 metadata 가 autoFillFromProfile 의 profile stale 데이터를
  // 우선하도록 normalize 단계에서 draft 평면 키로 미리 옮긴다.
  setIfEmpty(draft, "businessNumber", metadata.businessNumber);
  setIfEmpty(draft, "address", metadata.address);
  setIfEmpty(draft, "siteAddress", metadata.siteAddress ?? metadata.address);
  setIfEmpty(draft, "contractAmount", metadata.contractAmount);
  setIfEmpty(draft, "contractPeriod", metadata.contractPeriod);
  setIfEmpty(draft, "constructionType", metadata.constructionType);
  setIfEmpty(draft, "constructionScale", metadata.constructionScale ?? metadata.scale);
  setIfEmpty(draft, "projectInfo", metadata.projectInfo);
  setIfEmpty(draft, "department", metadata.department);
  setIfEmpty(draft, "principalName", metadata.principalName ?? metadata.ownerName);
  setIfEmpty(draft, "ownerName", metadata.ownerName ?? metadata.principalName);
  setIfEmpty(draft, "workerCount", metadata.workerCount);
  setIfEmpty(draft, "industryCode", metadata.industryCode);

  const approvalChain = Array.isArray(draft.approvalChain) ? draft.approvalChain : [];
  const findApprover = (...keywords: string[]) =>
    approvalChain.find((a: any) => keywords.some((kw) => String(a?.role ?? "").includes(kw)));
  const formatSign = (a: any): string | undefined =>
    a?.name ? `${a.name}${a.title || a.role ? ` (${a.title ?? a.role}, 서명)` : " (서명)"}` : undefined;

  const compiler = findApprover(...ROLE_GROUPS.compiler);
  const supervisor = findApprover(...ROLE_GROUPS.supervisor);
  const principal = findApprover(...ROLE_GROUPS.principal);

  setIfEmpty(draft, "compiler_sign", formatSign(compiler));
  setIfEmpty(draft, "reporterSign", formatSign(compiler));
  setIfEmpty(draft, "supervisor_sign", formatSign(supervisor));
  setIfEmpty(draft, "principal_sign", formatSign(principal));
  setIfEmpty(draft, "principalSign", formatSign(principal));
  setIfEmpty(draft, "principalName", principal?.name);
}

function listDocInputFields(doc: DocumentNode): Array<{ key: string; label?: string }> {
  const sectionFields = (doc.sections ?? [])
    .flatMap((sec) => sec.fields ?? [])
    .filter((f) => typeof f?.key === "string")
    .map((f) => ({ key: f.key, label: f.label }));
  if (sectionFields.length > 0) return sectionFields;
  return (doc.requiredFields ?? [])
    .filter((f) => typeof f?.key === "string")
    .map((f) => ({ key: f.key, label: f.label }));
}

function normalizeA2UIDraftAliases(input: Input, doc: DocumentNode): void {
  const draft = (input.draft ?? {}) as Record<string, any>;
  const fields = listDocInputFields(doc);
  const fieldPathMap = (draft.fieldPathMap ?? draft._a2uiFieldPathMap ?? {}) as Record<string, unknown>;
  const aliases: Record<string, string> = {};
  for (let i = 0; i < fields.length; i += 1) {
    aliases[`field-${i}-input`] = fields[i].key;
  }
  for (const [from, to] of Object.entries(fieldPathMap)) {
    if (typeof to === "string" && to) aliases[from] = to;
  }
  for (const [from, to] of Object.entries(aliases)) {
    if (from in draft) setIfEmpty(draft, to, draft[from]);
    if (draft.raw && typeof draft.raw === "object" && from in draft.raw) setIfEmpty(draft, to, draft.raw[from]);
  }
  for (const f of fields) {
    if (f.label && f.label in draft) setIfEmpty(draft, f.key, draft[f.label]);
  }
}

function getFieldValue(input: Input, fieldKey: string, fieldLabel?: string): string | undefined {
  return formatCellValue(getRawFieldValue(input, fieldKey, fieldLabel));
}

function renderApprovalChain(chain: any): string {
  if (!chain || !Array.isArray(chain) || chain.length === 0) return "(미작성 — 사업주·관리감독자·근로자대표 서명 필수)";
  // 형식이 잘못된 항목(null 등)은 건너뛴다 — 형식 오류는 입력 검증이 따로 알린다
  return chain
    .filter((a: any) => a && typeof a === "object")
    .map(
      (a: any) =>
        `| ${formatMarkdownCell(a.role ?? "")} | ${isEmptyValue(a.name) ? "(미작성)" : formatMarkdownCell(a.name)} | ${a.signed ? "✓" : "(미서명)"} | ${isEmptyValue(a.date) ? "(미기재)" : formatMarkdownCell(a.date)} |`,
    )
    .join("\n");
}

function renderEmergencyContacts(c: any): string {
  const e = (c ?? {}) as { fire?: string; labor?: string; hospital?: string; owner?: string };
  return [
    `- 소방·구급: ${e.fire ?? "119"}`,
    `- 관할 지방고용노동청: ${e.labor ?? "(미기재 — 작성 필수)"}`,
    `- 응급의료기관: ${e.hospital ?? "(미기재 — 작성 필수)"}`,
    `- 사업주 비상연락: ${e.owner ?? "(미기재 — 작성 필수)"}`,
  ].join("\n");
}

/** 문서 메타 칸 하나 — 값이 비면 Markdown 본문은 placeholder 를, 정본은 빈칸을 싣는다 */
export interface DocumentMetaRow {
  label: string;
  value?: unknown;
  placeholder?: string;
}

/**
 * 문서 메타 칸(문서번호·현장명·작성일·기간·책임자) — Markdown 본문과 정본(DocLang)이 같은 칸 이름·값을 쓴다.
 * 행정 문서(선임·게시·보고 등)는 "사업장명/소재지·유효 기간·작성책임자", 작업 문서는 "현장명·작업기간·작업지휘자/책임자".
 */
function documentMetaRows(doc: DocumentNode, draft: Record<string, any>): DocumentMetaRow[] {
  const metadata = (draft.metadata ?? {}) as Record<string, any>;
  const siteName = draft.siteName ?? draft.projectName ?? metadata.siteName ?? metadata.projectName;
  const planDate = draft.compileDate ?? draft.planDate ?? metadata.planDate ?? metadata.assessmentDate ?? kstToday();
  const supervisor = draft.supervisor ?? draft.compiler ?? responsibleNameFromSigns(draft) ?? metadata.supervisor;
  const metaCat = (doc._meta as { documentCategory?: string } | undefined)?.documentCategory;
  // decision 006: 라벨(행정/작업) 판정을 위험 폴백 분류기 allowGuideFallback 과 일원화한다
  const isAdmin = !allowGuideFallback(metaCat, doc.docId);
  const periodValue = draft.workPeriod ?? draft.validPeriod ?? draft.effectivePeriod ?? metadata.workPeriod ?? metadata.validPeriod ?? metadata.effectivePeriod;
  // 문서번호는 받은 것만 싣는다 — 번호 체계는 현장·회사가 정하므로 지어내지 않는다
  const docNumber = draft.documentNumber ?? draft.documentId;
  const rows: DocumentMetaRow[] = [
    { label: "문서번호", value: docNumber, placeholder: "(미기재)" },
    { label: isAdmin ? "사업장명/소재지" : "현장명", value: siteName, placeholder: "(미작성)" },
    { label: "작성일", value: planDate },
  ];
  if (!isAdmin || !isEmptyValue(periodValue)) rows.push({ label: isAdmin ? "유효 기간" : "작업기간", value: periodValue, placeholder: "(미기재 — 작성 필수)" });
  if (supervisor) rows.push({ label: isAdmin ? "작성책임자" : "작업지휘자/책임자", value: supervisor });
  return rows;
}

/** 위계별로 보여 줄 대책 수 (관리적·공학적은 4개씩, 제거·대체·보호구는 2개씩) */
const CONTROL_TIER_CAP: Record<number, number> = { 1: 2, 2: 2, 3: 4, 4: 4, 5: 2 };
const CONTROL_DISPLAY_MAX = 15;

/**
 * 서류에 싣는 권장 대책 — 문서·위험요소에 직접 연결된 대책을 위계 순으로 먼저, 모자라면 일반 대책으로 채운다(위계별 상한, 모두 15개).
 * Markdown 본문과 정본이 같은 대책을 싣는다.
 */
function selectDisplayedControls(controls: ControlInfo[], directControlIris: Set<string>, hazards: HazardInfo[]) {
  const directlyMapped = new Set<string>(directControlIris);
  for (const h of hazards) {
    for (const c of (h as any).mitigatedBy ?? []) {
      if (typeof c === "string") directlyMapped.add(c);
    }
  }
  const direct = controls.filter((c) => directlyMapped.has(c.iri));
  const indirect = controls.filter((c) => !directlyMapped.has(c.iri));
  const tierUsed: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const selected: ControlInfo[] = [];
  const take = (c: ControlInfo): void => {
    const cap = CONTROL_TIER_CAP[c.ericLevel] ?? 3;
    if ((tierUsed[c.ericLevel] ?? 0) < cap) {
      selected.push(c);
      tierUsed[c.ericLevel] = (tierUsed[c.ericLevel] ?? 0) + 1;
    }
  };
  for (const c of [...direct].sort((a, b) => a.ericLevel - b.ericLevel)) take(c);
  if (selected.length < CONTROL_DISPLAY_MAX) {
    for (const c of indirect.sort((a, b) => a.ericLevel - b.ericLevel)) {
      if (selected.length >= CONTROL_DISPLAY_MAX) break;
      take(c);
    }
  }
  return { directlyMapped, direct, indirect, selected };
}

async function renderGeneric(
  doc: DocumentNode,
  input: Input,
  kosha: KoshaGuideInfo[],
  hazards: HazardInfo[],
  controls: ControlInfo[],
  directControlIris: Set<string>,
  legalBodyByIri: Map<string, string | undefined>,
  // decision 006 — 행정성 문서로 위험 폴백이 차단됐는지 (hazards 비었을 때 메시지 결정용)
  hazardFallbackSuppressed: boolean = false,
  workStepTable?: WorkStepTable,
  hazardsFromWork = false,
  hazardsUndecided = false,
  // 서류에 이어진 작업 조건의 조치 — 작업명이 없어도 싣는다
  documentConditions: WorkConditionMeasures[] = [],
  pendingGuides: KoshaGuideInfo[] = [],
  // 행 표가 대신 싣는 글 칸 — 본문 표에서 뺀다
  hiddenFields: ReadonlySet<string> = new Set(),
): Promise<string> {
  const d = (input.draft ?? {}) as Record<string, any>;
  const sections = doc.sections && doc.sections.length > 0 ? doc.sections : buildSectionsFromRequiredFields(doc);

  const lines: string[] = [];
  lines.push(`# ${doc.title}`);
  lines.push("");
  if (doc.legalBasis && doc.legalBasis.length > 0) {
    // v0.8: IRI 사람 가독 변환
    lines.push(`> 법적 근거: ${doc.legalBasis.map(renderIri).join(" · ")}`);
    lines.push("");
  }
  if (doc.description) {
    lines.push(`> ${doc.description}`);
    lines.push("");
  }

  // 행정 메타·결재선·작업조건은 번호 없이 표기 — sections 가 자체 번호(별지 ①~⑤·GHS 16항 등)를
  // 가질 수 있어 충돌 방지 (BLOCKER cosmetic 정정 2026-04-29). sections 본문은 자체 번호 또는
  // 자동 번호(secNo) 중 하나로 일관 처리.
  // decision 005 / 결함 정정: 문서메타 표의 모든 셀을 formatMarkdownCell 로 일원화.
  // siteName="A | 사망 | 50세" 같은 파이프 포함 값이 2열표를 4열로 붕괴시키거나,
  // supervisor 줄바꿈이 행을 누출시키는 것을 방지 (파이프 \| 이스케이프, 줄바꿈 <br>).
  lines.push(`## ${META_TABLE_TITLE}`);
  lines.push("");
  lines.push(`| 항목 | 내용 |`);
  lines.push(`|---|---|`);
  for (const row of documentMetaRows(doc, d)) {
    lines.push(`| ${row.label} | ${isEmptyValue(row.value) ? (row.placeholder ?? "") : formatMarkdownCell(row.value)} |`);
  }
  lines.push("");

  // 결재선
  lines.push(`## 결재선`);
  lines.push("");
  lines.push(`| 역할 | 성명 | 서명 | 일자 |`);
  lines.push(`|---|---|---|---|`);
  if (d.approvalChain && d.approvalChain.length > 0) {
    lines.push(renderApprovalChain(d.approvalChain));
  } else {
    // 빈 결재표의 역할·순서는 문서가 정한 결재선 — 없는 문서만 기본 세 역할
    for (const role of blankApprovalRoles(doc)) lines.push(`| ${formatMarkdownCell(role)} | (미작성) | (미서명) | (미기재) |`);
  }
  lines.push("");

  // 작업 조건 — workConditions 입력 있을 때 자동 노출
  // 작업 조건 — 항목별 값(객체)이면 항목마다, 조건 이름 목록·글("강풍")이면 한 줄로 (정본과 같은 칸)
  const conditionRows = workConditionRows(d.workConditions);
  if (conditionRows.length > 0) {
    lines.push(`## 작업 조건`);
    lines.push("");
    lines.push(`| 항목 | 값 |`);
    lines.push(`|---|---|`);
    // formatMarkdownCell 로 일원화 — 파이프·줄바꿈 이스케이프 (표 무결)
    for (const [label, v] of conditionRows) lines.push(`| ${formatMarkdownCell(label)} | ${formatMarkdownCell(v)} |`);
    lines.push("");
  }

  // 4+. 양식 섹션 자동 렌더 (inputGuide 포함 — LLM 빈칸 작성 보조)
  // 절 번호는 정본과 한 벌(numberedSections) — 공통 절은 빼고, 제 번호가 있는 절은 그 번호를 쓴다
  for (const { section: sec, title: numberedTitle } of numberedSections(sections)) {
    const heading = `## ${sectionHeadingWithSource(numberedTitle, sec.legalSource)}`;
    lines.push(heading);
    lines.push("");

    // 행 표가 대신 싣는 글 칸은 뺀다(같은 내용을 두 번 싣지 않는다)
    const shownFields = (sec.fields ?? []).filter((f) => !hiddenFields.has(f.key));
    const fieldsWithGuide = shownFields.filter((f) => {
      const v = getFieldValue(input, f.key, f.label);
      return (!v || v === "") && f.inputGuide;
    });

    if (shownFields.length > 0) {
      lines.push(`| 항목 | 내용 |`);
      lines.push(`|---|---|`);
      for (const f of shownFields) {
        // 값 셀을 formatMarkdownCell 로 일원화 — 파이프·줄바꿈 이스케이프 (표 무결).
        // 미작성 placeholder 는 이스케이프 불필요하나 라벨/값 모두 일관 처리.
        const v = getFieldValue(input, f.key, f.label);
        const cell =
          v !== undefined && v !== ""
            ? formatMarkdownCell(v)
            : (f.placeholder ?? (f.required ? "(미작성 — 필수)" : "(미작성)"));
        lines.push(`| ${formatMarkdownCell(f.label)} | ${cell} |`);
      }
      for (const f of shownFields) {
        const rawValue = getRawFieldValue(input, f.key, f.label);
        lines.push(...renderFieldDetailTable({ key: f.key, label: f.label }, rawValue));
      }
    }

    if (fieldsWithGuide.length > 0) {
      lines.push("");
      lines.push(`> 📝 **빈칸 작성 가이드** (LLM이 사용자 input + 그래프 컨텍스트로 채울 수 있도록):`);
      lines.push("");
      for (const f of fieldsWithGuide) {
        lines.push(`**[${f.label}]**`);
        if (f.inputGuide) lines.push(`- 작성 방법: ${f.inputGuide}`);
        if (f.standardFormat) lines.push(`- 표준 형식: \`${f.standardFormat}\``);
        if (f.examples && f.examples.length > 0) {
          lines.push(`- 예시:`);
          for (const ex of f.examples as unknown[]) lines.push(...renderExampleLines(ex));
        }
        if (f.checkPoints && f.checkPoints.length > 0) {
          lines.push(`- 체크포인트: ${f.checkPoints.join(" / ")}`);
        }
        lines.push("");
      }
    }

    if (sec.notes && sec.notes.length > 0) {
      lines.push("");
      for (const n of sec.notes) lines.push(`> ${n}`);
    }
    lines.push("");
  }

  // 부속 정보(위험요소·통제·KOSHA·법령·비상·통지)는 모두 라벨로 표기 — 양식 본문 번호와 충돌 방지.
  // 위험 요소 — 화이트리스트(hasHazard)는 그래프 직접 매핑, 그 외엔 KOSHA Guide causedBy 추론.
  // decision 006 — 행정성 문서는 위험 폴백을 차단하므로 hazards 가 비면 "위험요인 미해당"으로 표기
  // (근거 없는 위험을 그래프 추론인 양 제시하는 환각 방지).
  const hazardHeader = `## ${hazardSectionTitle(hazards.length, hazardFallbackSuppressed || hazardsUndecided, kosha.length, hazardsFromWork ? workStepTable?.work : undefined)}`;
  lines.push(hazardHeader);
  lines.push("");
  if (hazards.length === 0) {
    lines.push(
      hazardsUndecided
        ? `> ${HAZARDS_UNDECIDED_TEXT}`
        : hazardFallbackSuppressed
          ? `> 본 문서는 행정·선임·게시·보고 성격으로 특정 작업 위험요인을 다루지 않습니다 (위험요인 미해당).`
          : `> (그래프 매핑된 Hazard 없음)`,
    );
  } else {
    lines.push(`| ${HAZARD_TABLE_HEADERS.join(" | ")} |`);
    lines.push(`|---|---|`);
    for (const h of hazards) lines.push(`| ${h.label} | ${hazardCategoryLabel(h.category)} |`);
  }
  lines.push("");

  // 작업 단계별 위험요인·근거 — 위의 위험 요소 표는 문서 종류에 묶인 것이라 작업이 무엇이든 같다.
  // 이 구획이 그 작업의 단계별 내용을 채운다 (초안에 작업명이 있고 작업을 다루는 문서일 때만).
  const conditionMeasures = mergeConditionMeasures(documentConditions, workStepTable?.conditions);
  if (conditionMeasures.length > 0) {
    lines.push(`## ${CONDITION_MEASURES_TITLE}`);
    lines.push("");
    for (const c of conditionMeasures) {
      lines.push(`### 작업 조건 — ${c.title}`);
      for (const r of c.rules) lines.push(`- ${conditionRuleLine(r)}`);
      lines.push("");
    }
  }
  if (workStepTable) {
    lines.push(`## ${workStepTable.title}`);
    lines.push("");
    // 공종을 정하지 못하면 행이 없다 — 빈 표 대신 안내만 싣는다
    if (workStepTable.rows.length > 0) {
      const fill = workStepTable.fillColumns ?? [];
      lines.push(`| ${[...workStepTable.headers, ...fill].join(" | ")} |`);
      lines.push(`|${"---|".repeat(workStepTable.headers.length + fill.length)}`);
      for (const row of workStepTable.rows) lines.push(`| ${row[0]} | ${row[1]} | ${row[2].join("<br>")} |${fill.map(() => "  |").join("")}`);
      lines.push("");
    }
    lines.push(`> ${workStepTable.notice}`);
    lines.push("");
  }

  // 권장 안전대책 (ERIC-PP) — 위험요소와 직접 연관된 control만 우선 표시.
  // 서류에 이어진 조건의 조치(근거 조문이 붙은 것)가 실리면 재해유형에서 끌어온 대책 이름 표는 싣지 않는다.
  if (documentConditions.length === 0) {
    lines.push(`## 권장 안전대책 (ERIC-PP 위계 — 그래프 추론)`);
    lines.push(
      `> **ERIC-PP 5계층** — 1. 제거 (Elimination) > 2. 대체 (Substitution) > 3. 공학적 (Engineering) > 4. 관리적 (Administrative) > 5. 보호구 (PPE). 위계가 높을수록 효과적이며, 가능한 한 상위 계층 통제부터 적용한다 (ISO 45001:2018 § 8.1.2).`,
    );
    lines.push("");
    if (controls.length === 0) {
      lines.push(`> (그래프 매핑된 Control 없음)`);
    } else {
      const { directlyMapped, direct, indirect, selected } = selectDisplayedControls(controls, directControlIris, hazards);
      const labelMap = CONTROL_TIER_LABELS;

      lines.push(`> 직접 매핑 ${direct.length}개 + 일반 ${indirect.length}개 중 위계별 선별 ${selected.length}개 표시`);
      lines.push("");
      lines.push(`| ${CONTROL_TABLE_HEADERS.join(" | ")} |`);
      lines.push(`|---|---|:---:|`);
      for (const c of selected) {
        const note = directlyMapped.has(c.iri) ? "" : CONTROL_GENERAL_NOTE;
        lines.push(`| ${labelMap[c.ericLevel] ?? c.ericLevel} | ${c.label} | ${note} |`);
      }
    }
    lines.push("");
  }

  // 적용 KOSHA Guide — 이 작업의 대책 근거로 인용한 지침을 먼저, 서류 종류에 연결된 지침을 뒤에
  const guideTable = koshaGuideRows(kosha, workStepTable?.guides);
  lines.push(`## 적용 KOSHA Guide (${guideTable.rows.length}건)`);
  lines.push("");
  if (guideTable.rows.length === 0) {
    lines.push(`> (매핑된 KOSHA Guide 없음)`);
  } else {
    lines.push(`| ${guideTable.headers.join(" | ")} |`);
    lines.push(`|${"---|".repeat(guideTable.headers.length)}`);
    for (const r of guideTable.rows.slice(0, KOSHA_LIST_MAX)) lines.push(`| ${r.join(" | ")} |`);
    if (guideTable.rows.length > KOSHA_LIST_MAX) lines.push(`| ... | (외 ${guideTable.rows.length - KOSHA_LIST_MAX}건) |${guideTable.headers.slice(2).map(() => " |").join("")}`);
  }
  const pendingNote = pendingGuideNote(pendingGuides);
  if (pendingNote) {
    lines.push("");
    lines.push(`> ${pendingNote}`);
  }
  lines.push("");

  // 법령 근거 — v0.8: IRI 가독 변환 + 본문 발췌
  if (doc.legalBasis && doc.legalBasis.length > 0) {
    lines.push(`## 법령 근거`);
    lines.push("");
    for (const l of doc.legalBasis) {
      lines.push(`### ${renderIri(l)}`);
      // 결재본 인쇄 면적 절약 — 200자 발췌 (handler 가 400자로 한 번 읽어서 전달)
      const fullBody = legalBodyByIri.get(l);
      if (fullBody) {
        lines.push("");
        lines.push("```");
        lines.push(legalExcerpt(fullBody));
        lines.push("```");
      }
      lines.push("");
    }
    // 수록 판본 — 인용한 조문이 어느 시행일 기준인지 밝힌다. 생성 시점의 현행 여부는 확인하지 않는다
    const editions = legalEditionsNote(doc.legalBasis);
    if (editions) {
      lines.push(`_${editions}_`);
      lines.push("");
    }
    if (doc.penaltyOnMissing) {
      const penalties = Array.isArray(doc.penaltyOnMissing) ? doc.penaltyOnMissing : [doc.penaltyOnMissing];
      lines.push(`### 위반 시 처벌`);
      for (const p of penalties) lines.push(`- ${renderIri(p)}`);
      lines.push("");
    }
  }

  // 비상연락망
  lines.push(`## 비상연락망`);
  lines.push("");
  lines.push(renderEmergencyContacts(d.emergencyContacts ?? {}));
  lines.push("");

  // 근로자 통지 (적용 시)
  if (d.workerNotification) {
    lines.push(`## 근로자 통지`);
    lines.push("");
    const wn = (d.workerNotification ?? {}) as Record<string, unknown>;
    lines.push(`- 통지 방법: ${wn["method"] ?? "(미기재 — TBM·게시·서명 권장)"}`);
    lines.push(`- 통지 일자: ${wn["date"] ?? "(미기재)"}`);
    lines.push(`- 통지 증빙: ${wn["evidence"] ?? "(미기재)"}`);
    lines.push("");
  }

  return lines.join("\n");
}

interface DocumentRenderContext {
  doc: DocumentNode;
  input: Input;
  sections: DocumentSection[];
  kosha: KoshaGuideInfo[];
  hazards: HazardInfo[];
  controls: ControlInfo[];
  directControlIris: Set<string>;
  legalBodyByIri: Map<string, string | undefined>;
  hazardFallbackSuppressed: boolean;
  documentCategory: string;
  missingRequiredCount: number;
  /** 필수 항목 미작성 외의 자동 검사 오류 수 (날짜·결재선·화학물질 코드 등) */
  otherErrorCount: number;
  /** 행 표가 대신 싣는 글 칸 — 본문 표에서 뺀다 (TBM 의 위험요인·위험성 수준·개선대책) */
  hiddenFields: ReadonlySet<string>;
  /** 초안의 작업명에 맞는 공종의 단계별 재해유형·근거 표 (없으면 구획을 넣지 않는다) */
  workStepTable?: WorkStepTable;
  /** hazards 를 작업 단계 자료로 채웠는가 (아니면 서류 종류에 연결된 위험) */
  hazardsFromWork?: boolean;
  /** 작업명은 있으나 공종을 정하지 못해 식별된 위험 요소를 비웠는가 */
  hazardsUndecided?: boolean;
  /** 서류에 이어진 작업 조건의 조치 (없으면 빈 목록) */
  documentConditions: WorkConditionMeasures[];
  /** 서류에 이어져 있으나 현행 여부·본문을 확인하지 못한 지침 (근거로 싣지 않는다) */
  pendingGuides: KoshaGuideInfo[];
}

/**
 * 초안의 작업명과 작업 조건 칸에서 조건 이름을 찾아, 이 작업에 해당하는 조치와 작업 종류와 무관한 조치를 모은다.
 * 다른 작업에만 해당하는 조치는 빼고, 법령 조치를 권고보다 앞에 둔다.
 */
async function workConditionMeasures(
  draft: Record<string, unknown>,
  workName: string,
  works: Array<{ iri?: string; activity?: string }>,
): Promise<WorkConditionMeasures[]> {
  const texts = [workName];
  for (const key of CONDITION_DRAFT_KEYS) {
    const v = draft[key];
    if (typeof v === "string" && v.trim()) texts.push(v);
    else if (Array.isArray(v)) texts.push(...v.filter((x): x is string => typeof x === "string" && x.trim().length > 0));
  }
  const { conditions } = await resolveWorkConditions(texts, works.map((w) => ({ iri: w.iri, activity: w.activity })));
  return toConditionMeasures(conditions);
}

/** 조건의 조치를 서류에 싣는 꼴로 — 다른 작업에만 해당하는 조치는 빼고, 법령 조치를 권고보다 앞에 둔다 */
function toConditionMeasures(conditions: ResolvedCondition[], skipBasisIri?: string): WorkConditionMeasures[] {
  return conditions
    .map((c) => ({
      title: c.title,
      rules: c.rules
        .filter((r) => r.scope !== RULE_SCOPE.otherWork && r.basisIri !== skipBasisIri)
        .map((r) => ({ requirement: r.requirement, basis: r.basis, ...(r.threshold ? { threshold: r.threshold } : {}), mandatory: r.legalWeight === "mandatory", ...(r.basisHeading ? { heading: r.basisHeading } : {}) }))
        .sort((a, b) => Number(b.mandatory) - Number(a.mandatory)),
    }))
    .filter((c) => c.rules.length > 0);
}

/** 초안 입력의 글 값 — 현장·회사 이름 칸은 뺀다 (장비 이름을 찾는 데 쓴다) */
function draftTexts(draft: Record<string, unknown>): string[] {
  const texts: string[] = [];
  const take = (v: unknown): void => {
    if (typeof v === "string" && v.trim()) texts.push(v);
    else if (Array.isArray(v)) v.forEach(take);
    else if (v && typeof v === "object") Object.values(v).forEach(take);
  };
  for (const [key, v] of Object.entries(draft)) if (!NAME_ONLY_DRAFT_KEYS.has(key)) take(v);
  return texts;
}

/**
 * 서류에 이어진 작업 조건의 조치 — 그 서류가 다루는 작업에서 늘 지켜야 할 조치는 작업명이 없어도 싣고,
 * 장비별 조건은 초안 입력에 그 장비 이름이 있을 때만 싣는다(쓰지 않는 장비의 조치를 서류에 넣지 않는다).
 */
async function documentConditionMeasures(doc: DocumentNode, draft: Record<string, unknown>): Promise<WorkConditionMeasures[]> {
  const always = doc.usesCondition ?? [];
  const whenNamed = doc.usesConditionWhenNamed ?? [];
  if (always.length + whenNamed.length === 0) return [];
  const named = whenNamed.length > 0 ? (await resolveWorkConditions(draftTexts(draft))).conditions.map((c) => c.condition) : [];
  const conditions = await resolveConditionsByIri([...always, ...whenNamed.filter((iri) => named.includes(iri))]);
  return toConditionMeasures(conditions, PLAN_WRITING_DUTY_ARTICLE);
}

/** 대책·조건 조치의 근거 글에서 인용한 KOSHA Guide — 인용 순서대로 한 번씩 */
async function citedGuides(texts: string[]): Promise<Array<{ guideNo: string; title: string }>> {
  const nos: string[] = [];
  for (const text of texts) for (const m of text.matchAll(GUIDE_REF_PATTERN)) if (!nos.includes(m[1])) nos.push(m[1]);
  return (await loadKoshaGuides(nos.map((no) => `doc:kosha_guide/${no}`))).map((g) => ({ guideNo: g.guideNo, title: g.title }));
}

/** 공종 하나의 단계별 행 — 작업명이 가리키는 단계를 앞에 두고, 그날 작업만 다루는 서류는 그 단계만 싣는다 */
function stepRows(workName: string, ws: ResolvedWorkSteps, docId: string): {
  rows: WorkStepTable["rows"];
  focus: string[];
  narrowed: boolean;
  ordered: ResolvedWorkSteps["steps"];
} {
  // 작업명의 낱말이 다른 단계 이름에도 있으면("지브 조립 및 해체" → 해체·운전) 단계를 줄이지 않는다
  const focus = pickFocusSteps(workName, ws);
  // 고른 단계 이름의 낱말과 글자가 똑같은 말("데크플레이트 설치" 의 설치, "거푸집 동바리 해체" 의 동바리)은 다른 단계를 가리키는 말로 치지 않는다.
  // 앞부분만 겹치는 말("화약" 과 "화약고")은 그대로 센다 — 잘못 고른 단계로 TBM 을 줄이지 않게
  const focusWords = new Set(focus.flatMap((f) => stepWordsOf(f)));
  const words = workName.split(/[\s.,()·]+/).filter((w) => w.length >= 2 && !ws.work.includes(w) && !focusWords.has(stepWordsOf(w)[0] ?? ""));
  const namesOtherStep = ws.steps.some((s) => !focus.includes(s.name) && words.some((w) => stepNameHasWord(s.name, w) || (s.altLabels ?? []).includes(w)));
  const narrowed = focus.length > 0 && SINGLE_DAY_DOC.test(docId) && !namesOtherStep;
  const ordered = [...ws.steps.filter((s) => focus.includes(s.name)), ...(narrowed ? [] : ws.steps.filter((s) => !focus.includes(s.name)))];
  const rows: WorkStepTable["rows"] = [];
  for (const step of ordered) {
    for (const h of step.hazards) {
      // 위험요인마다 한 줄 — 유해·위험요인과 감소대책(근거)
      for (const r of h.risks) {
        // 감소대책은 줄이지 않는다 — 공법·조건별 대책이 뒤쪽에 있어 앞에서 자르면 조용히 빠진다
        const measures = r.measures.map(
          (m) => `${m.variant ? `(${m.variant}) ` : ""}${m.measure}${m.controlLevel ? ` [${m.controlLevel}]` : ""}${m.basisRef ? ` (${m.basisRef.replace("산업안전보건기준에 관한 규칙", "안전보건규칙")})` : ""}`,
        );
        rows.push([step.name, `${h.hazardLabel} — ${r.statement}`, measures]);
      }
      if (h.risks.length > 0) continue;
      const basis = h.basis.slice(0, WORK_STEP_BASIS_PER_ROW).map((x) => {
        const title = x.kind === "kosha_guide" && x.text ? x.text.replace(/^[\d.]+\s+/, "") : x.title;
        return `${x.ref} ${title}${x.controlLevel ? ` (${x.controlLevel})` : ""}`.trim();
      });
      rows.push([step.name, h.hazardLabel, basis]);
    }
  }
  return { rows, focus, narrowed, ordered };
}

/** 초안의 작업명으로 공종을 찾아 단계별 표를 만든다. 행정 문서이거나 작업명·공종이 없으면 undefined. */
async function buildWorkStepTable(
  draft: Record<string, unknown>,
  hazardFallbackSuppressed: boolean,
  docId = "",
): Promise<WorkStepTable | undefined> {
  if (hazardFallbackSuppressed) return undefined;
  const metadata = (draft.metadata ?? {}) as Record<string, unknown>;
  const workName = [draft.workName, draft.workType, draft["작업명"], draft.work, metadata.workName].find(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  if (!workName) return undefined;
  const found = await getWorkSteps(workName);
  const headers: WorkStepTable["headers"] = ["단계", "유해·위험요인", "감소대책 [위계] (근거)"];
  // 공종을 못 찾았거나, 작업명 낱말 일부가 여러 공종 이름에 똑같이 맞아 하나로 정할 근거가 없으면 단계표를 붙이지 않는다
  // (틀린 공종의 단계표는 없는 것보다 해롭다). 작업 조건 조치는 공종과 상관없이 싣는다.
  const tied = found?.result.weakMatch && found.result.tiedWith?.length ? [found.result.work, ...found.result.tiedWith] : null;
  if (!found || tied) {
    const conditions = await workConditionMeasures(draft, workName, []);
    // 조건 조치가 없어도 구획을 만든다 — 공종을 못 찾았다는 사실을 적고, 서류 종류의 예시 위험을 이 작업의 위험처럼 싣지 않게
    const guides = await citedGuides(conditions.flatMap((c) => c.rules.map((r) => r.basis)));
    return {
      title: "작업 단계별 위험요인·근거 — 공종을 정하지 못함",
      headers,
      rows: [],
      ...(conditions.length > 0 ? { conditions } : {}),
      ...(guides.length > 0 ? { guides } : {}),
      notice: tied
        ? `작업명 "${workName}"과 낱말 일부만 겹치는 공종이 여럿(${tied.slice(0, MAX_TIED_CANDIDATES).join(", ")}${tied.length > MAX_TIED_CANDIDATES ? ` 외 ${tied.length - MAX_TIED_CANDIDATES}개` : ""})이라 공종을 하나로 정하지 못했습니다. 이 가운데 맞는 공종이 있으면 작업명에 그 공종 이름을 그대로 적으세요 — 그 공종의 단계별 위험요인 표를 붙입니다. 맞는 공종이 없으면 단계별 위험요인은 현장에서 직접 찾아 적어야 합니다.`
        : `작업명 "${workName}"에 맞는 공종을 찾지 못했습니다 — 단계별 위험요인은 현장에서 직접 찾아 적어야 합니다.`,
    };
  }
  const first = stepRows(workName, found.result, docId);
  // 작업명에 이름이 온전히 든 두 번째 공종 — 같은 장소에서 함께 하는 작업("강관비계 위에서 외벽 도장")
  const secondFound = await findSecondNamedWork(workName, found.result, found.otherCandidates);
  const second = secondFound ? stepRows(workName, secondFound.result, docId) : null;
  const { focus, narrowed, ordered } = first;
  // 조건별 조치는 인식한 공종 모두를 기준으로 가린다 — 첫 공종만 보면 둘째 공종을 가리키는 조치(철골작업의 풍속 제한 등)가 빠진다
  const conditions = await workConditionMeasures(draft, workName, secondFound ? [found.result, secondFound.result] : [found.result]);
  // 두 공종이면 단계 칸에 공종 이름을 붙여 어느 공종의 단계인지 보이게 한다
  const rows: WorkStepTable["rows"] = second
    ? [
        ...first.rows.map((r): WorkStepTable["rows"][number] => [`${found.result.work} · ${r[0]}`, r[1], r[2]]),
        ...second.rows.map((r): WorkStepTable["rows"][number] => [`${secondFound!.result.work} · ${r[0]}`, r[1], r[2]]),
      ]
    : first.rows;
  const guides = await citedGuides([...rows.flatMap((r) => r[2]), ...conditions.flatMap((c) => c.rules.map((r) => r.basis))]);
  const notices = (found.result.relatedNotices ?? [])
    .map((n) => `${n.law}${n.articles.length > 0 ? ` ${n.articles.map((x) => x.ref.split(" ").pop()).join("·")}` : ""}`)
    .join(", ");
  const stepHazardIris = [...ordered, ...(second?.ordered ?? [])].flatMap((s) => s.hazards.map((h) => h.hazard).filter((x): x is string => !!x));
  return {
    title: `작업 단계별 위험요인·근거 — ${found.result.work}${secondFound ? ` + ${secondFound.result.work}` : ""}`,
    headers,
    rows,
    ...(RISK_RESULT_DOC.test(docId) ? { fillColumns: [...RISK_RESULT_COLUMNS] } : {}),
    ...(conditions.length > 0 ? { conditions } : {}),
    ...(guides.length > 0 ? { guides } : {}),
    work: secondFound ? `${found.result.work}·${secondFound.result.work}` : found.result.work,
    hazardIris: [...new Set(stepHazardIris)],
    hazardCounts: stepHazardIris.reduce<Record<string, number>>((acc, iri) => ({ ...acc, [iri]: (acc[iri] ?? 0) + 1 }), {}),
    activities: [found.result.activity, secondFound?.result.activity].filter((x): x is string => !!x),
    notice:
      "공종의 작업 단계별 유해·위험요인과 감소대책을 근거와 함께 정리한 참고 자료입니다(안전보건공단 자료 기반). 현장 조건에 맞는지 확인하고, 여기 없는 위험요인도 추가로 찾아야 합니다. 위험성의 크기(빈도·강도)는 현장에서 판단해 적습니다." +
      (focus.length > 0
        ? narrowed
          ? ` 작업명이 가리키는 단계(${focus.join(", ")})만 실었습니다 — 그날 다른 단계도 하면 작업명에 적으세요.`
          : ` 작업명이 가리키는 단계(${focus.join(", ")})를 맨 앞에 두었습니다.`
        : "") +
      (secondFound
        ? ` 작업명에 공종 이름이 둘(${found.result.work}, ${secondFound.result.work}) 들어 있어 두 공종의 단계를 함께 실었습니다${second && second.focus.length > 0 ? ` — ${secondFound.result.work}에서 작업명이 가리키는 단계: ${second.focus.join(", ")}` : ""}.`
        : "") +
      (found.result.weakMatch
        ? ` 작업명의 낱말 일부만 공종 이름과 맞아 고른 공종입니다 — 다른 작업이면 작업명에 공종 이름을 그대로 적으세요${found.otherCandidates.length > 0 ? `(다른 후보: ${found.otherCandidates.slice(0, MAX_TIED_CANDIDATES).join(", ")})` : ""}.`
        : "") +
      (found.result.matchedBySynonym?.length ? ` 공종 이름이 아니라 현장 용어 사전의 낱말로 찾은 공종입니다 (찾은 낱말: ${found.result.matchedBySynonym.join(", ")}). 맞는 공종인지 확인하세요.` : "") +
      (notices ? ` 함께 볼 표준안전 작업지침(권고 기준): ${notices}.` : "") +
      (RISK_RESULT_DOC.test(docId) ? ` '${RISK_RESULT_COLUMNS.join("'·'")}' 칸은 시행규칙 제37조의3제2호에 따라 근로자와 공유하고 기록할 사항이므로 사업장이 정한 기준으로 판단해 적습니다(위험성평가 고시 제11조·제12조).` : ""),
  };
}

const SAFETY_DISCLAIMER = `본 문서는 agent-safety-oss 가 생성한 초안입니다. 결재·제출 전에 안전관리자 본인이 본문·법령 인용·필수 항목을 직접 검토하고, review_safety_document 도구로 환각·누락 확인, 중대재해·산업재해 관련 사항은 법무·노무 협의가 필요합니다. 작성 주체는 안전관리자이며 본 OSS 는 작성 보조만 수행합니다.`;
const MARKDOWN_SAFETY_DISCLAIMER = `\n\n---\n\n> ℹ️ **본 문서는 agent-safety-oss 가 생성한 초안입니다.** 결재·제출 전에 (1) 안전관리자 본인이 본문·법령 인용·필수 항목을 직접 검토하고, (2) \`review_safety_document\` 도구로 환각·누락 확인, (3) 중대재해·산업재해 관련 사항은 법무·노무 협의가 필요합니다. **작성 주체는 안전관리자이며 본 OSS 는 작성 보조만 수행합니다.**\n`;

/** 자동 검사 상태 문구 — 통과해도 "결재 가능"이라고 하지 않는다(담당자 검토·서명은 자동 검사 범위 밖) */
function usabilityStatusText(missingRequiredCount: number, otherErrorCount: number): string {
  if (missingRequiredCount > 0) {
    return `결재 사용 불가 — 필수 항목 ${missingRequiredCount}건 미작성${otherErrorCount > 0 ? `, 그 밖의 자동 검사 오류 ${otherErrorCount}건` : ""}. 결재 전 반드시 보강.`;
  }
  if (otherErrorCount > 0) {
    return `결재 사용 불가 — 필수 항목은 모두 작성됐으나 자동 검사 오류 ${otherErrorCount}건. 결재 전 반드시 수정.`;
  }
  return "필수 항목 모두 작성됨 · 자동 검사 통과 — 담당자 검토와 결재선 서명·날짜 확인이 남아 있습니다.";
}

/** 수록 판본 문장 — 인용한 조문이 어느 시행일 기준인지 (Markdown 본문과 정본이 같은 문장을 쓴다) */
function legalEditionsNote(legalBasis: string[] | undefined): string {
  const editions = legalEditionsOf(legalBasis ?? []);
  return editions.length > 0
    ? `수록 판본: ${editions.join(" · ")}. 이 문서를 만들 때 법령의 현행 여부는 확인하지 않습니다 — 법제처 국가법령정보센터에서 개정 여부를 확인하세요.`
    : "";
}

/** 인용 조문·별표의 법령별 수록 판본 — "산업안전보건법 (시행 2026-08-01)" */
function legalEditionsOf(legalBasis: string[]): string[] {
  const datesByLaw = new Map<string, Set<string>>();
  for (const iri of legalBasis) {
    const node = getNodeSync(iri) as { legislationIdentifier?: string; legislationDate?: string } | undefined;
    if (!node?.legislationIdentifier) continue;
    const dates = datesByLaw.get(node.legislationIdentifier) ?? new Set<string>();
    if (node.legislationDate) dates.add(node.legislationDate);
    datesByLaw.set(node.legislationIdentifier, dates);
  }
  return [...datesByLaw].map(([law, dates]) => (dates.size > 0 ? `${law} (시행 ${[...dates].sort().join(", ")})` : `${law} (시행일 표지 없음)`));
}

function renderUsabilityHeader(missingRequiredCount: number, otherErrorCount: number): string {
  const blocked = missingRequiredCount > 0 || otherErrorCount > 0;
  const text = usabilityStatusText(missingRequiredCount, otherErrorCount);
  return blocked
    ? `> 🚫 **${text.replace(" — ", "** — ")} 항목은 \`structuredContent.validation.issues\` 참조.\n\n`
    : `> ✅ **${text.replace(" — ", "** — ")}\n\n`;
}

async function renderMarkdownOutput(context: DocumentRenderContext): Promise<string> {
  const body = await renderGeneric(
    context.doc,
    context.input,
    context.kosha,
    context.hazards,
    context.controls,
    context.directControlIris,
    context.legalBodyByIri,
    context.hazardFallbackSuppressed,
    context.workStepTable,
    context.hazardsFromWork,
    context.hazardsUndecided,
    context.documentConditions,
    context.pendingGuides,
    context.hiddenFields,
  );
  return (
    renderUsabilityHeader(context.missingRequiredCount, context.otherErrorCount) +
    body +
    (context.doc.retention ? `\n---\n*보존: ${context.doc.retention}*` : "") +
    MARKDOWN_SAFETY_DISCLAIMER
  );
}

/** 정본(.dclx 의 document.xml) — 결재·제출용 DocLang. 한글 파일은 이것에서 만든다 */
function renderCanonicalDoclang(context: DocumentRenderContext): string {
  return renderDoclangOutput(context, true);
}

function renderDoclangOutput(context: DocumentRenderContext, canonical = false): string {
  const draft = (context.input.draft ?? {}) as Record<string, unknown>;
  const statusText = usabilityStatusText(context.missingRequiredCount, context.otherErrorCount);
  const serializerInput: SafetyDocumentDoclangInput = {
    document: context.doc,
    draft,
    sections: context.sections,
    kosha: context.kosha,
    hazards: context.hazards,
    hazardsFromWork: context.hazardsFromWork ?? false,
    hazardsUndecided: context.hazardsUndecided ?? false,
    ...(() => {
      // Markdown 본문과 같은 대책을 같은 순서로 싣는다
      const shown = selectDisplayedControls(context.controls, context.directControlIris, context.hazards);
      return { controls: shown.selected, directControlIris: shown.directlyMapped };
    })(),
    legalBodyByIri: context.legalBodyByIri,
    hazardFallbackSuppressed: context.hazardFallbackSuppressed,
    documentCategory: context.documentCategory,
    workStepTable: context.workStepTable,
    documentConditions: context.documentConditions,
    pendingGuides: context.pendingGuides,
    missingRequiredCount: context.missingRequiredCount,
    statusText,
    safetyDisclaimer: SAFETY_DISCLAIMER,
    metaRows: documentMetaRows(context.doc, draft),
    legalEditionsNote: legalEditionsNote(context.doc.legalBasis),
    canonical,
    hiddenFields: [...context.hiddenFields],
  };
  return serializeSafetyDocumentToDoclang(serializerInput);
}

const DOCUMENT_RENDERERS: Record<TextFormat, (context: DocumentRenderContext) => Promise<string> | string> = {
  md: renderMarkdownOutput,
  doclang: renderCanonicalDoclang,
};

// 검증 결과 푸터 (v0.14 — 사용자 입력 사실성 검증)
// 향후 검증 UI 보강 시 호출 예정 (P-PAPER-2b). 현재 inactive — 함수 보존.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function _renderValidation(report: ValidationReport, retention?: string): string {
  const lines: string[] = [];
  lines.push("");
  lines.push(`---`);
  lines.push(`## 입력 검증 결과 (v0.14)`);
  lines.push("");
  if (report.summary.errors === 0 && report.summary.warnings === 0) {
    lines.push(`✓ 입력 형식 검증 통과 (CAS·H-code·날짜·결재선 모두 정상)`);
  } else {
    if (report.errors.length > 0) {
      lines.push(`### ✗ 오류 (${report.errors.length}건) — 정정 후 재제출 권장`);
      for (const e of report.errors) {
        lines.push(`- **${e.field}**: ${e.message}${e.suggested ? ` → ${e.suggested}` : ""}`);
      }
    }
    if (report.warnings.length > 0) {
      lines.push("");
      lines.push(`### ⚠ 경고 (${report.warnings.length}건) — 검토 권장`);
      for (const w of report.warnings) {
        lines.push(`- ${w.field}: ${w.message}`);
      }
    }
  }
  lines.push("");
  lines.push(`---`);
  lines.push(`> 본 문서는 agent-safety-oss \`generate_safety_document\` 도구로 *결정론적*으로 생성되었습니다.`);
  lines.push(`> KOSHA Guide·법령 인용은 모두 그래프 IRI 매핑 기반 — 환각 통로 0.`);
  lines.push(`> ⚠ **본 OSS는 *초안 도구*입니다. 최종본은 안전관리자 검토 후 인쇄·서명·제출하세요.**`);
  lines.push(`> 입력 *내용 사실성* (수치·법규 분류·도메인 지식)은 사용자 책임. 본 도구는 *형식 검증*만.`);
  if (retention) lines.push(`> 보존: ${retention}`);
  return lines.join("\n");
}

async function handler(rawInput: unknown): Promise<McpToolResult> {
  const input: Input = inputSchema.parse(rawInput ?? {});

  // A2UI 경로 보강: doc + A2UI alias normalize 를 profile 이전 실행.
  // 교차 검증 가 짚은 P0-1 잔여 위험 — A2UI field-N-input 으로
  // 들어온 사용자 값이 profile 자동채움 이후 setIfEmpty 에 막혀 profile 값을 이기지
  // 못하던 회귀를 해소. 순서: parse → doc → flat normalize → A2UI flat → profile fill.
  const doc = await getDocument(input.docId);
  if (!doc) {
    const available = (await listDocuments())
      .filter((d) => !d["@id"].startsWith("doc:kosha_guide"))
      .map((d) => d.docId)
      .slice(0, 50);
    return {
      content: [{
        type: "text",
        text: `[NOT_FOUND] docId='${input.docId}' Document 노드 미발견.\n\n사용 가능 docId:\n${available.map((s) => `  - ${s}`).join("\n")}`,
      }],
      structuredContent: { error: "doc_not_found", docId: input.docId, availableDocIds: available },
      isError: true,
    } as McpToolResult;
  }

  normalizeDraftAliases(input);
  normalizeA2UIDraftAliases(input, doc);
  // 양식 개정으로 없어지거나 형식이 바뀐 칸 — 옛 입력 키는 오류 없이 노드 선언대로 처리 (무시·앞자리만 유지)
  const inputMigrationNotes = applyInputMigrations(input.draft as Record<string, unknown> | undefined, readInputMigrations(doc));

  // v0.4 — SSoT 사이트 프로파일 자동 채움 (사용자 input + A2UI alias 평탄화 이후)
  if (input.useProfile !== false) {
    try {
      const { loadProfile, autoFillFromProfile } = await import("../lib/site-profile.js");
      const profile = await loadProfile();
      if (profile.sites.length > 0 || profile.projects.length > 0) {
        const result = autoFillFromProfile(input.draft as Record<string, unknown>, {
          siteId: input.siteId,
          projectId: input.projectId,
          profile,
          docId: input.docId,
        });
        (input as any).draft = result.draft;
        normalizeDraftAliases(input);
        result.appliedFields;
      }
    } catch (e) {
      // 프로파일 미등록 또는 오류 — 자동 채움 skip, 사용자 입력만 사용
    }
  }

  // TBM — 위험요인·위험성 수준·개선대책·이행 결과를 행으로 묶고 참석자 성명 목록을 표로 (다른 문서는 그대로)
  const fieldLabel = (key: string): string => (doc.sections ?? []).flatMap((sec) => sec.fields ?? []).find((field) => field.key === key)?.label ?? key;
  const tbm = applyTbmStructure(doc.docId, (input.draft ?? {}) as Record<string, unknown>, fieldLabel);

  // 결재선 — 역할·순서는 문서가 정한 결재선, 이름은 초안의 결재선 목록 → 서명 칸 순으로 찾는다.
  // 이름만으로 서명된 것으로 치지 않는다. 두 곳의 이름이 다르면 검토 결과에 확인 필요로 알린다.
  const approval = resolveApprovalChain(doc as Parameters<typeof resolveApprovalChain>[0], (input.draft ?? {}) as Record<string, unknown>);
  if (!approval.malformed && approval.named) (input.draft as Record<string, unknown>).approvalChain = approval.rows;

  // 그래프 추론
  // decision 006 — 문서 성격 판정: 행정성 문서는 위험 폴백 차단(화이트리스트만).
  // 주의: 위험 폴백 결정은 *원본 documentCategory 메타* + docId 패턴만 사용한다.
  // inferCategoryFromDocId(양식 스타일용)는 weekly_joint_inspection 등을 administrative 로
  // 분류해 위험 폴백을 잘못 차단하므로 hazard 결정에 쓰지 않는다.
  const documentCategoryMeta = (doc._meta as { documentCategory?: string } | undefined)?.documentCategory;
  const documentCategory = documentCategoryMeta ?? inferCategoryFromDocId(doc.docId);
  const hazardFallbackAllowed = allowGuideFallback(documentCategoryMeta, doc.docId);
  // 확인 대기 지침 노드는 근거로 세지 않는다 — 표·건수·위험요인 추론에서 빼고 따로 알린다
  const linkedGuides = await loadKoshaGuides(doc.guidedBy ?? []);
  const kosha = linkedGuides.filter((g) => !g.pending);
  const pendingGuides = linkedGuides.filter((g) => g.pending);
  const guidedByIris = kosha.map((g) => g.iri);
  const hazards = await loadHazards(
    guidedByIris,
    (doc as DocumentNode & { hasHazard?: string[] }).hasHazard ?? [],
    hazardFallbackAllowed,
  );
  const docControlIris = ((doc as DocumentNode & { mitigatedBy?: string[] }).mitigatedBy ?? []);
  const directControlIris = new Set<string>(docControlIris);
  const controls = await loadControls(guidedByIris, Array.from(directControlIris));

  // decision 006 — 위험 폴백이 차단됐고 화이트리스트도 없어 위험이 비워진 경우 (렌더 메시지용)
  const hasWhitelist = ((doc as DocumentNode & { hasHazard?: string[] }).hasHazard ?? []).length > 0;
  const hazardFallbackSuppressed = !hazardFallbackAllowed && !hasWhitelist;

  // 법령 본문 발췌 — IRI당 1회 (400자) → 결재본은 200자 slice, structuredContent는 400자
  const legalBodyByIri = new Map<string, string | undefined>();
  await Promise.all((doc.legalBasis ?? []).map(async (l) => {
    let body: string | undefined;
    if (l.startsWith("art:")) body = await extractArticleBody(l, 400);
    else if (l.startsWith("annex:")) body = await extractAnnexBody(l, ANNEX_BODY_MAX_CHARS);
    legalBodyByIri.set(l, body);
  }));

  // v0.14 — 사용자 입력 사실성 검증 (구조화 데이터로만 노출, 결재본에는 미포함)
  const inputValidation = validateDocumentInput(
    input.docId,
    input.draft as Parameters<typeof validateDocumentInput>[1],
    {
      requiredFields: doc.requiredFields as Array<{ key: string; label: string; source?: string }> | undefined,
      sections: doc.sections as Array<{ title?: string; fields?: Array<{ key: string; label?: string; required?: boolean }> }> | undefined,
    },
  );
  // 확인이 필요한 것(결재선 이름 불일치 등)은 경고의 맨 앞에 — 응답에 싣는 항목 수가 제한돼도 빠지지 않게
  const signals = reviewSignalPlan(doc, input.draft);
  const confirmNotices: ValidationIssue[] = [
    ...(signals?.checks ?? []).filter(check => check.status !== "pass").map((check): ValidationIssue => ({
      field: "signalReview", severity: "error", message: check.rule + " · " + check.reason,
    })),
    ...approval.notices.map((notice): ValidationIssue => ({ field: `approvalChain.${notice.role}`, severity: "warning", message: notice.message })),
    ...tbm.notices.map((notice): ValidationIssue => ({ field: notice.field, severity: "warning", message: notice.message })),
  ];
  const validation: ValidationReport = buildReport([
    ...inputValidation.errors,
    ...confirmNotices,
    ...inputValidation.warnings,
    ...inputValidation.info,
  ]);
  // v0.15: 결재본 본문은 깨끗이 — 보존 한 줄만 푸터로
  // 필수 항목 미작성 검증 (validation.errors 中 sections. prefix)
  const missingRequiredCount = validation.errors.filter(
    (i) => i.field.startsWith("sections."),
  ).length;
  const otherErrorCount = validation.errors.length - missingRequiredCount;
  const sections = doc.sections && doc.sections.length > 0 ? doc.sections : buildSectionsFromRequiredFields(doc);
  const workStepTable = await buildWorkStepTable((input.draft ?? {}) as Record<string, unknown>, hazardFallbackSuppressed, input.docId);
  // 작업을 짚었으면 식별된 위험 요소는 서류 종류의 예시가 아니라 그 작업 단계의 재해유형이다
  const workHazards = workStepTable?.hazardIris?.length ? await loadHazards([], workStepTable.hazardIris, false) : [];
  // 작업을 짚었으면 권장 대책도 그 작업의 위험요인에 이어진 대책에서 고른다 — 서류 종류의 안내서에 없다는 이유로 빠지지 않게(가설전기작업의 절연·접지 등)
  const renderControls = workHazards.length > 0
    ? await controlsForWork(controls, workHazards, workStepTable?.hazardCounts ?? {}, workStepTable?.activities ?? [], directControlIris)
    : controls;
  // 작업명이 있는데 공종을 정하지 못했으면(단계표 행 없음) 서류 종류의 예시 위험을 이 작업의 위험처럼 싣지 않는다
  const hazardsUndecided = !!workStepTable && workStepTable.rows.length === 0;
  const documentConditions = await documentConditionMeasures(doc, (input.draft ?? {}) as Record<string, unknown>);
  const renderContext: DocumentRenderContext = {
    doc,
    input,
    sections,
    kosha,
    hazards: workHazards.length > 0 ? workHazards : hazardsUndecided ? [] : hazards,
    hazardsFromWork: workHazards.length > 0,
    hazardsUndecided,
    controls: renderControls,
    pendingGuides,
    directControlIris,
    legalBodyByIri,
    hazardFallbackSuppressed,
    documentCategory,
    missingRequiredCount,
    otherErrorCount,
    workStepTable,
    documentConditions,
    hiddenFields: new Set(tbm.hiddenFields),
  };
  const markdownBody = await DOCUMENT_RENDERERS.md(renderContext);
  let hwpxFile: HwpxExportResult | undefined;
  let dclxFile: HwpxExportResult | undefined;
  let fullBody: string;
  if (input.format === "dclx" || input.format === "hwpx") {
    // 정본은 DocLang — 한글 파일은 이 정본에서 만든다 (Markdown 을 거치지 않는다)
    const documentXml = renderCanonicalDoclang(renderContext);
    dclxFile = await saveDclx(input.docId, documentXml);
    const status = usabilityStatusText(missingRequiredCount, otherErrorCount);
    if (input.format === "hwpx") {
      hwpxFile = await saveHwpxFromDoclang(input.docId, documentXml, doc.title);
      const official = hwpxFile.officialForm;
      fullBody = official
        ? `정본(.dclx)을 저장하고, 법정 서식 원본(${official.form})의 칸에 정본의 값을 채운 HWPX(한글) 파일을 만들었습니다.\n\n- 한글 파일: ${hwpxFile.path} (${hwpxFile.bytes} bytes)\n- 정본: ${dclxFile.path} (${dclxFile.bytes} bytes)\n- 서식 원본: ${official.sourceUrl}\n- 상태: ${status}\n\n` +
          "서식의 칸 배치·병합은 그대로이고 칸의 글자만 바뀝니다. 입력하지 않은 칸과 서명 칸은 비어 있습니다." +
          (official.notInForm.length > 0
            ? `\n\n서식에 칸이 없어 한글 파일에 넣지 못한 값 (정본에는 있습니다):\n${official.notInForm.map((n) => `- ${n}`).join("\n")}`
            : "")
        : `정본(.dclx)을 저장하고 그 정본에서 HWPX(한글) 파일을 만들었습니다.\n\n- 한글 파일: ${hwpxFile.path} (${hwpxFile.bytes} bytes)\n- 정본: ${dclxFile.path} (${dclxFile.bytes} bytes)\n- 상태: ${status}\n\n` +
          "파일에는 결재·제출용 본문만 들어 있습니다(작성 안내와 검사 상태 제외, 빈 칸은 손으로 채울 빈칸). 한글에서 열어 내용과 서식을 확인한 뒤 사용하세요.";
    } else {
      fullBody =
        `${markdownBody}\n\n---\n\n> 📄 **정본(.dclx)을 저장했습니다**: ${dclxFile.path} (${dclxFile.bytes} bytes) — DocLang 아카이브. 위 Markdown 은 작성 안내를 넣은 미리보기이고, 정본에는 결재·제출용 본문만 들어 있습니다. ` +
        "한글 파일이 필요하면 format: \"hwpx\" 로 다시 부릅니다.";
    }
  } else {
    fullBody = input.format === "md" ? markdownBody : await DOCUMENT_RENDERERS[input.format](renderContext);
  }

  // 폼 UI 자동 채움 카드 — handler 시작에서 캐시한 400자 본문 재사용
  const legalArticles = (doc.legalBasis ?? []).map((l) => ({
    iri: l,
    name: renderIri(l),
    bodyExcerpt: legalBodyByIri.get(l),
  }));

  const docNode = doc as Record<string, any>;

  // hazard·activity·equipment 노드의 koshaArchiveFacets 합집합 — 자료실 트리 대신 IRI traversal
  const activityIris = (docNode.appliesToActivities ?? []) as string[];
  const equipmentIris = (docNode.involves ?? []) as string[];
  const traversed = (await Promise.all([...activityIris, ...equipmentIris].map((i) => getNode(i)))) as Array<NodeWithFacets | undefined>;
  const facetSet = new Set<string>([
    ...hazards.flatMap((h) => h.koshaArchiveFacets),
    ...traversed.flatMap((n) => n?.koshaArchiveFacets ?? []),
  ]);

  const graphContext = {
    documentNode: docNode["@id"] ?? `doc:?/${input.docId}`,
    legalBasis: (doc.legalBasis ?? []) as string[],
    appliesToActivities: (docNode.appliesToActivities ?? []) as string[],
    cycle: docNode.cycle ?? null,
    relatedHazards: hazards.map((h) => h.iri),
    relatedControls: controls.map((c) => c.iri),
    relatedKoshaGuides: kosha.map((g) => g.iri),
    koshaArchiveFacets: Array.from(facetSet),
    references: (docNode.references ?? []) as string[],
    informedBy: (docNode.informedBy ?? []) as string[],
    citedIn: (docNode.cited_in ?? []) as string[],
    evaluatedBy: (docNode.evaluatedBy ?? []) as string[],
    involves: (docNode.involves ?? []) as string[],
    sources: ["src:law_go_kr", "src:kosha_portal"],
    relatedAssessmentMethod: (docNode.evaluatedBy ?? []).find((id: string) =>
      id.startsWith("method:") && !id.startsWith("method:kras_step_") && !id.includes("risk_matrix")
    ) ?? null,
    suggestedNextTools: [
      ...(input.docId.includes("risk_assessment") ? ["choose_assessment_method", "get_risk_assessment_schema"] : []),
      ...((doc.legalBasis ?? []).length > 0 ? ["get_safety_law_article"] : []),
      ...(kosha.length > 0 ? ["get_kosha_guide_md"] : []),
      ...(facetSet.size > 0 ? ["search_kosha_archive", "list_kosha_archive_facets"] : []),
      "review_safety_document",
    ],
  };

  return {
    content: [{ type: "text", text: fullBody }],
    structuredContent: {
      docId: input.docId,
      title: doc.title,
      koshaGuideCount: kosha.length,
      hazardCount: renderContext.hazards.length,
      controlCount: controls.length,
      sectionsCount: (doc.sections ?? []).length,
      legalBasisCount: (doc.legalBasis ?? []).length,
      bodyMarkdownLength: markdownBody.length,
      ...(dclxFile ? { dclxPath: dclxFile.path, dclxBytes: dclxFile.bytes } : {}),
      ...(hwpxFile ? { hwpxPath: hwpxFile.path, hwpxBytes: hwpxFile.bytes } : {}),
      ...(hwpxFile?.officialForm ? { officialForm: hwpxFile.officialForm } : {}),
      // decision 006 — 위험 출처/폴백 차단 여부 (환각 차단 관찰용)
      documentCategory,
      hazardSource: hasWhitelist ? "whitelist" : hazardFallbackAllowed ? "guide_fallback" : "suppressed_administrative",
      inferred: {
        hazards,
        controls,
        kosha,
        legalArticles,
      },
      ...(signals ? { signalReview: signals } : {}),
      validation: {
        errors: validation.summary.errors,
        warnings: validation.summary.warnings,
        issues: [...validation.errors, ...validation.warnings].slice(0, 10),
      },
      graphContext,
      ...(inputMigrationNotes.length > 0 ? { inputMigrations: inputMigrationNotes } : {}),
      _meta: COMMON_RESPONSE_META,
    },
  };
}

export const generateSafetyDocumentTool: ToolDefinition = {
  name: "generate_safety_document",
  description:
    "법정 안전관리 문서의 **초안 본문**을 결정론적으로 생성한다. v0.7 — Document.sections 기반 generic renderer로 모든 docId 자동 처리. 그래프 추론(KOSHA·Hazard·Control·법령) + 작업 조건 합성. 기본으로 문서의 정본을 DocLang 아카이브(.dclx)로 저장하고 미리보기 Markdown 을 돌려준다 — 정본에는 결재·제출용 본문만 들어간다. 사용자가 한글 파일을 원하면 `format: hwpx` 로 정본과 함께 그 정본에서 만든 한글 파일을 저장한다. 파일 없이 본문만 필요하면 `format: md`, 정본 XML 글자만 필요하면 `format: doclang`. PDF·docx 변환은 클라이언트. **⚠️ 작성 보조: 본 도구 단독 결과는 초안일 뿐, 결재 가능 여부 확인은 `review_safety_document` 호출 필수. 작성 주체는 안전관리자이며 MCP는 보조. 중대재해·산업재해 관련 문서는 법무·노무 검토 필요.**",
  inputSchema,
  handler,
};
