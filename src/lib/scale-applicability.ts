/**
 * scale-applicability.ts — 문서가 대상인지, 사업장 규모·작업 조건에 어떤 공통 의무가 걸리는지 한 곳에서 가린다
 *
 * 적용 여부 조회·의무 목록 진단·문서 검토가 같은 조건 노드(Applicability)를 같은 방식으로 평가하도록
 * 판정을 여기에 모았다. 판정은 네 값이다 — 대상 / 대상 아님 / 입력 필요 / 사람 확인.
 * 조건이 읽는 입력이 없으면 "면제"가 아니라 "입력 필요"로 낸다.
 * 금액 기준은 착공 전 의무 판정이 쓰는 기준값 표(construction-start-duties.json)에서 읽는다.
 */
import {
  evaluateApplicability,
  type ApplicabilityContext,
  type ApplicabilityNode,
  type ApplicabilityVerdict,
  type EvaluationResult,
} from "./applicability-rule.js";
import { loadConstructionStartDutyTable, amountLabel } from "./construction-start-duties.js";
import { graphRepository } from "./graph-repository.js";

// ── 상수 ────────────────────────────────────────────────────────────
/** 공통 의무로 평가하는 조건 노드 */
export const APPLICABILITY_SLUGS = [
  "all_workplace", "5_workers_or_more", "education_scope_5_workers", "safety_health_committee_scope",
  "50_workers_or_construction", "safety_health_regulation_scope", "industrial_physician_scope",
  "safety_health_assistant_scope", "construction_all", "construction_50bn_plus",
  "construction_under_50bn", "all_workplace_with_excavation",
  "chemicals_handling", "contractor",
  "fall_protection_2m", "excavation_2m_plus", "confined_space", "hot_work", "edge_work",
  "hazard_factor_exposed", "safety_certification_13", "safety_inspection_11",
  "voluntary_safety_confirmation_21", "ongoing_assessment_selected",
] as const;

/** 조건이 읽는 입력 이름 → 사람이 읽는 이름 */
const INPUT_LABELS: Record<string, string> = {
  workforce: "상시근로자 수",
  constructionValue: "공사금액",
  industry: "업종",
  subcontractor: "관계수급인(하도급) 여부",
  workHeight: "작업 높이(m)",
  workDepth: "굴착 깊이(m)",
  workType: "작업 종류",
  edgeOpen: "개구부·단부 여부",
  confinedSpace: "밀폐공간 작업 여부",
  hotWork: "화기작업 여부",
  hazardousChemical: "화학물질 취급 여부",
  contractor: "도급 여부",
  machineType: "기계·기구 종류",
  noiseExposure: "소음 노출 여부",
  dustExposure: "분진 노출 여부",
  vibrationExposure: "진동 노출 여부",
  ongoingAssessmentSelected: "위험성평가 상시평가 선택 여부",
};

/**
 * 범위가 넓은 조건 노드 — 문서의 대상 범위 문구가 이 말로 시작할 때만 조건 충족을 "대상"으로 본다.
 * 문서 고유의 범위가 따로 적혀 있으면 그 범위는 기계로 가리지 못하므로 사람 확인으로 낸다.
 * null 은 조건을 충족해도 늘 사람 확인으로 내는 노드다 (건설업 여부만으로 대상이 정해지는 문서는 없다).
 */
const BROAD_NODES: Record<string, string | null> = {
  "applic:all_workplace": "전 사업장",
  "applic:construction_all": null,
};

/**
 * 문서에 직접 적힌 수치 조건 가운데 이 도구가 가리는 것 — 키 → 읽는 입력·비교.
 * 여기 없는 키(높이·지간·전압·금액 등)는 조합 방식이 문서마다 달라 가리지 않고 사람 확인으로 낸다.
 */
const NUMERIC_KEYS: Record<string, { input: string; op: ">=" | "<"; unit: string }> = {
  depthGte: { input: "workDepth", op: ">=", unit: "m" },
};
/** 조건이 아닌 설명 키 */
const NOTE_KEYS = new Set(["appliesTo", "scaleNotes", "appliesToNote", "depthUnit", "workType"]);
/** 억원 → 원 */
const WON_PER_EOK = 100_000_000;
const SAFETY_COST_LABEL = "산업안전보건관리비 계상·사용 (산업안전보건법 제72조)";

// ── 형식 ────────────────────────────────────────────────────────────
export interface ScaleJudgement {
  /** 해당하는 공통 의무 */
  applies: string[];
  /** 해당하지 않는 것 — 입력으로 확인된 것만 */
  exempts: string[];
  /** 입력이 없어 가리지 못한 것 */
  needsInput: string[];
  /** 입력으로는 가릴 수 없어 사람이 확인할 것 */
  checks: string[];
  /** needsInput 을 가리려면 넣어야 하는 입력 (합집합) */
  missingInputs: string[];
  triggeredRules: string[];
  enforcedControls: string[];
  /** 조건 노드별 판정 원본 */
  results: EvaluationResult[];
}

export interface DocumentJudgement {
  verdict: ApplicabilityVerdict;
  /** verdict 가 applies 일 때만 true */
  applies: boolean;
  reason: string;
  triggeredBy: string[];
  exemptedBy: string[];
  /** 넣으면 가릴 수 있는 입력 */
  missingInputs: string[];
  /** 사람이 확인할 것 */
  checks: string[];
  /** 평가한 조건 노드 */
  condition?: string;
}

interface DocumentConditions {
  applicableWhen?: Record<string, unknown>;
  exemptedWhen?: Record<string, unknown>;
}

// ── 작은 도구 ───────────────────────────────────────────────────────
/** 조건이 읽는 입력 이름을 사람이 읽는 이름으로 바꾼다 */
export function inputLabels(vars: string[]): string[] {
  return [...new Set(vars.map((v) => INPUT_LABELS[v] ?? v))];
}

/** 조건 노드 하나를 읽어 평가한다. 노드가 없거나 조건이 없으면 undefined */
export async function judgeApplicabilityNode(iri: string, ctx: ApplicabilityContext): Promise<EvaluationResult | undefined> {
  await graphRepository.ensureBuilt();
  const node = graphRepository.getNode(iri) as ApplicabilityNode | undefined;
  if (!node || node.condition === undefined) return undefined;
  return evaluateApplicability(node, ctx);
}

// ── 공통 의무 ───────────────────────────────────────────────────────
/** 사업장 규모·작업 조건에 걸리는 공통 의무를 모두 가린다 */
export async function judgeScaleApplicabilities(ctx: ApplicabilityContext): Promise<ScaleJudgement> {
  await graphRepository.ensureBuilt();
  const out: ScaleJudgement = { applies: [], exempts: [], needsInput: [], checks: [], missingInputs: [], triggeredRules: [], enforcedControls: [], results: [] };
  const enforced = new Set<string>();
  const missing = new Set<string>();

  for (const slug of APPLICABILITY_SLUGS) {
    const node = graphRepository.getNode(`applic:${slug}`) as ApplicabilityNode | undefined;
    if (!node || node.condition === undefined) continue;
    const r = evaluateApplicability(node, ctx);
    out.results.push(r);
    if (r.verdict === "applies") {
      out.applies.push(`${r.label} [${r.legalWeight}]${r.legalBasis.length > 0 ? ` (${r.legalBasis.join(", ")})` : ""}`);
      out.triggeredRules.push(r.applicabilityId);
      r.enforces.forEach((c) => enforced.add(c));
    } else if (r.verdict === "not_applicable") {
      out.exempts.push(`${r.label}: ${r.reason}`);
    } else if (r.verdict === "check") {
      out.checks.push(`${r.label}: ${r.asks.join(" / ")}`);
    } else {
      const labels = inputLabels(r.missing);
      labels.forEach((l) => missing.add(l));
      out.needsInput.push(`${r.label}: 입력 필요 — ${labels.join(", ")}`);
    }
  }

  // 산업안전보건관리비 — 건설공사이고 총공사금액이 기준 이상일 때 (고시 제3조)
  if (ctx.industry === "construction") {
    const applyFrom = (await loadConstructionStartDutyTable()).values["safetyCost.applyFrom"].value;
    if (typeof ctx.constructionValue !== "number") {
      missing.add(INPUT_LABELS.constructionValue);
      out.needsInput.push(`${SAFETY_COST_LABEL}: 입력 필요 — ${INPUT_LABELS.constructionValue} (총공사금액 ${amountLabel(applyFrom)} 이상인 공사에 적용)`);
    } else if (ctx.constructionValue * WON_PER_EOK >= applyFrom) {
      out.applies.push(`${SAFETY_COST_LABEL} — 총공사금액 ${amountLabel(applyFrom)} 이상인 건설공사 [mandatory]`);
    } else {
      out.exempts.push(`${SAFETY_COST_LABEL}: 총공사금액 ${amountLabel(ctx.constructionValue * WON_PER_EOK)} — ${amountLabel(applyFrom)} 미만`);
    }
  }

  out.enforcedControls = [...enforced];
  out.missingInputs = [...missing];
  return out;
}

// ── 문서 한 건 ──────────────────────────────────────────────────────
/**
 * 문서 한 건이 대상인지 가린다.
 * @param doc        문서 노드 (applicableWhen · exemptedWhen)
 * @param scopeText  문서의 대상 범위 문구 (의무 목록의 범위, 없으면 문서의 조건 메모)
 */
export async function judgeDocumentApplicability(
  doc: DocumentConditions,
  scopeText: string | undefined,
  ctx: ApplicabilityContext,
): Promise<DocumentJudgement> {
  const when = doc.applicableWhen ?? {};
  const triggeredBy: string[] = [];
  const exemptedBy: string[] = [];
  const missing: string[] = [];
  const checks: string[] = [];
  let conjuncts = 0;
  let condition: string | undefined;

  // 1) 연결된 조건 노드
  if (typeof when.appliesTo === "string" && when.appliesTo.startsWith("applic:")) {
    condition = when.appliesTo;
    const r = await judgeApplicabilityNode(condition, ctx);
    if (!r) {
      checks.push(`연결된 조건(${condition})을 읽지 못했다 — 근거 조문으로 확인`);
    } else {
      conjuncts++;
      if (r.verdict === "applies") {
        triggeredBy.push(r.label);
        const broad = BROAD_NODES[condition];
        const scope = (scopeText ?? "").trim();
        if (broad !== undefined && (broad === null || !scope.startsWith(broad))) {
          checks.push(scope ? `이 문서의 대상 범위 「${scope}」에 드는지` : "이 문서의 대상 범위 — 근거 조문으로 확인");
        }
      } else if (r.verdict === "not_applicable") {
        exemptedBy.push(`${r.label}: ${r.reason}`);
      } else {
        missing.push(...r.missing);
        checks.push(...r.asks);
      }
    }
  }

  // 2) 문서에 직접 적힌 수치 조건
  let numericKeys = 0;
  let numericKnown = 0;
  for (const [key, rule] of Object.entries(NUMERIC_KEYS)) {
    const threshold = when[key];
    if (typeof threshold !== "number") continue;
    conjuncts++;
    numericKeys++;
    const value = ctx[rule.input];
    const name = (INPUT_LABELS[rule.input] ?? rule.input).replace(/\(m\)$/, "");
    if (typeof value !== "number") {
      missing.push(rule.input);
      continue;
    }
    numericKnown++;
    const ok = rule.op === ">=" ? value >= threshold : value < threshold;
    const text = `${name} ${value}${rule.unit} — 기준 ${threshold}${rule.unit} ${rule.op === ">=" ? "이상" : "미만"}`;
    (ok ? triggeredBy : exemptedBy).push(ok ? text : `${text}에 들지 않음`);
  }

  // 3) 작업 종류 — 넣었으면 대조하고, 안 넣었으면 수치 조건이 없을 때만 묻는다
  if (typeof when.workType === "string") {
    if (typeof ctx.workType === "string") {
      conjuncts++;
      if (ctx.workType === when.workType) triggeredBy.push(`작업 종류 일치: ${when.workType}`);
      else exemptedBy.push(`작업 종류 ${ctx.workType} — 이 문서의 작업(${when.workType})이 아님`);
    } else if (numericKeys === 0) {
      conjuncts++;
      missing.push("workType");
      checks.push(`이 문서의 작업 종류는 ${when.workType} — 그 작업을 하면 작업 종류에 이 값을 넣는다`);
    }
  }

  // 4) 면제 조건
  const exempt = doc.exemptedWhen ?? {};
  if (typeof exempt.depthLt === "number" && typeof ctx.workDepth === "number" && ctx.workDepth < exempt.depthLt) {
    exemptedBy.push(`굴착 깊이 ${ctx.workDepth}m — 면제 기준 ${exempt.depthLt}m 미만`);
  }

  // 5) 이 도구가 가리지 못하는 조건
  const unread = Object.keys(when).filter((k) => !NOTE_KEYS.has(k) && !(k in NUMERIC_KEYS));
  const matchedByWorkType = typeof when.workType === "string" && ctx.workType === when.workType;
  if (unread.length > 0 && !matchedByWorkType) {
    checks.push(`문서에 적힌 조건(${unread.map((k) => `${k}=${String(when[k])}`).join(", ")})은 이 도구가 입력받지 않는다 — 근거 조문으로 확인`);
  }
  const exemptReasons = Array.isArray(exempt.reasons) ? (exempt.reasons as unknown[]).filter((x): x is string => typeof x === "string") : [];

  // 판정
  const missingInputs = inputLabels(missing);
  let verdict: ApplicabilityVerdict;
  if (exemptedBy.length > 0) verdict = "not_applicable";
  else if (missingInputs.length > 0) verdict = "needs_input";
  else if (conjuncts === 0) {
    verdict = "check";
    if (checks.length === 0) checks.push(scopeText ? `이 문서의 대상 범위 「${scopeText.trim()}」에 드는지 — 기계로 가릴 조건이 적혀 있지 않다` : "기계로 가릴 조건이 적혀 있지 않다 — 근거 조문으로 확인");
  } else if (checks.length > 0) verdict = "check";
  else if (exemptReasons.length > 0) {
    verdict = "check";
    checks.push(`제외 사유에 해당하지 않는지 — ${exemptReasons.join(" / ")}`);
  } else verdict = "applies";

  const reason =
    verdict === "applies" ? triggeredBy.join(" / ")
    : verdict === "not_applicable" ? exemptedBy.join(" / ")
    : verdict === "needs_input" ? `입력 필요 — ${missingInputs.join(", ")}`
    : `사람 확인 — ${checks.join(" / ")}${triggeredBy.length > 0 ? ` (충족한 조건: ${triggeredBy.join(" / ")})` : ""}`;

  return {
    verdict,
    applies: verdict === "applies",
    reason,
    triggeredBy,
    exemptedBy,
    missingInputs: verdict === "not_applicable" ? [] : missingInputs,
    checks: verdict === "not_applicable" || verdict === "applies" ? [] : checks,
    ...(condition ? { condition } : {}),
  };
}
