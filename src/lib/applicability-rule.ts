/**
 * applicability-rule.ts — Applicability 노드의 condition 결정론적 evaluator
 *
 * 외부 평가 보고서 (2026-05-20) — 결정론적 추론 규칙 레이어 부재 해소.
 *
 * 평가자 진단:
 *   "산안기준규칙 §42 (높이 2m 이상 → 안전대) 같은 명확한 법적 규칙이
 *    텍스트로만 존재. LLM 추론 의존 → 버전마다 결과 달라짐."
 *
 * 해결:
 *   Applicability 노드에 condition (JSON Logic) 명시. LLM 전에
 *   시스템이 먼저 '법적 필수' 결정론적 확정.
 *
 * Condition schema:
 *   { "all": [...] }                              — 모두 AND
 *   { "any": [...] }                              — 하나라도 OR
 *   { "not": {...} }                              — 부정
 *   { "var": "workforce", "op": ">=", "value": 5 } — 단일 비교
 *
 * Supported ops: ==, !=, >=, <=, >, <, in, not_in, has, exists
 *
 * 판정은 세 값이다 — 참 / 거짓 / 가릴 수 없음(조건이 읽는 입력이 없음).
 * 입력이 없다고 "면제"로 떨어지면 안 되므로, 의무 판정에는 evaluateConditionTri 를 쓴다.
 *
 * 도구 입력으로 받을 수 없는 조건(업종이 별표에 있는지 등)은 단일 비교에 "ask" 문장을 단다.
 * 그 값이 없으면 "입력 필요"가 아니라 사람이 확인할 항목으로 낸다.
 *
 * Example (산안기준규칙 §42 추락방호):
 *   {
 *     "all": [
 *       { "var": "workHeight", "op": ">=", "value": 2, "unit": "m" },
 *       { "var": "edgeOpen", "op": "==", "value": true }
 *     ]
 *   }
 */

export type ConditionLeaf = {
  var: string;
  op: "==" | "!=" | ">=" | "<=" | ">" | "<" | "in" | "not_in" | "has" | "exists";
  value?: unknown;
  unit?: string;
  /** 도구 입력으로 받지 않는 조건 — 값이 없으면 이 문장을 사람이 확인할 항목으로 낸다 */
  ask?: string;
};

export type ConditionGroup =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export type Condition = ConditionLeaf | ConditionGroup;

/**
 * 도구가 입력으로 받는 값의 이름. 조건이 읽는 값이 비었을 때 이 목록에 있으면 "입력 필요"로 내고,
 * 목록에 없고 ask 문장도 없는 내부 표시값은 종전대로 거짓으로 본다.
 */
export const APPLICABILITY_INPUTS: ReadonlySet<string> = new Set([
  "workforce", "constructionValue", "industry", "subcontractor",
  "workHeight", "workDepth", "workType", "edgeOpen", "confinedSpace", "hotWork",
  "hazardousChemical", "contractor", "machineType",
  "noiseExposure", "dustExposure", "vibrationExposure", "ongoingAssessmentSelected",
]);

export interface ApplicabilityContext {
  workforce?: number;
  constructionValue?: number; // 억원
  industry?: "construction" | "manufacturing" | "service" | "other";
  workHeight?: number; // m
  workDepth?: number; // m
  edgeOpen?: boolean;
  confinedSpace?: boolean;
  hotWork?: boolean;
  hazardousChemical?: boolean;
  workType?: string;
  contractor?: boolean;
  /** 건설업에서 관계수급인(하도급)인지 */
  subcontractor?: boolean;
  [k: string]: unknown;
}

/**
 * Condition 평가 — 결정론적 boolean.
 * 누락된 var 는 false (closed-world assumption). 의무 판정에는 쓰지 않는다 — 입력이 없으면
 * "해당 없음"으로 떨어진다. 의무 판정은 evaluateConditionTri.
 */
export function evaluateCondition(
  condition: Condition,
  ctx: ApplicabilityContext,
): boolean {
  // Group: all
  if ("all" in condition) {
    return condition.all.every((c) => evaluateCondition(c, ctx));
  }
  // Group: any
  if ("any" in condition) {
    return condition.any.some((c) => evaluateCondition(c, ctx));
  }
  // Group: not
  if ("not" in condition) {
    return !evaluateCondition(condition.not, ctx);
  }

  // Leaf
  const leaf = condition as ConditionLeaf;
  const value = ctx[leaf.var];
  const target = leaf.value;

  switch (leaf.op) {
    case "==":
      return value === target;
    case "!=":
      return value !== target;
    case ">=":
      return typeof value === "number" && typeof target === "number" && value >= target;
    case "<=":
      return typeof value === "number" && typeof target === "number" && value <= target;
    case ">":
      return typeof value === "number" && typeof target === "number" && value > target;
    case "<":
      return typeof value === "number" && typeof target === "number" && value < target;
    case "in":
      return Array.isArray(target) && target.includes(value);
    case "not_in":
      return Array.isArray(target) && !target.includes(value);
    case "has":
      return Array.isArray(value) && value.includes(target);
    case "exists":
      return value !== undefined && value !== null;
    default:
      return false;
  }
}

export interface ApplicabilityNode {
  "@id": string;
  "@type"?: string | string[];
  label?: string;
  condition?: Condition;
  enforces?: string[]; // control IRIs
  legalBasis?: string[]; // article IRIs
  legalWeight?: "mandatory" | "recommended" | "reference";
  exemptionNote?: string;
}

/** 조건 판정 — 해당 / 해당 없음 / 입력이 없어 가릴 수 없음 / 입력으로는 가릴 수 없어 사람이 확인 */
export type ApplicabilityVerdict = "applies" | "not_applicable" | "needs_input" | "check";

export interface EvaluationResult {
  applicabilityId: string;
  label: string;
  /** verdict 가 applies 일 때만 true — 입력이 없어 가릴 수 없는 경우도 false 이므로 면제 여부는 verdict 로 본다 */
  applies: boolean;
  verdict: ApplicabilityVerdict;
  /** 넣어야 가릴 수 있는 입력 이름 (verdict 가 needs_input 일 때) */
  missing: string[];
  /** 사람이 확인할 항목 (verdict 가 check 또는 needs_input 일 때) */
  asks: string[];
  legalBasis: string[];
  legalWeight: "mandatory" | "recommended" | "reference";
  enforces: string[]; // 적용 시 강제되는 control IRIs
  /** verdict 가 not_applicable 일 때만 — 해당하지 않는 까닭 */
  reason?: string;
}

export interface TriEvaluation {
  /** true = 조건 충족, false = 불충족, null = 조건이 읽는 입력이 없어 가릴 수 없음 */
  value: boolean | null;
  /** value 가 null 일 때 비어 있던 입력 이름 */
  missing: string[];
  /** value 가 null 일 때 사람이 확인할 항목 (ask 문장) */
  asks: string[];
}

const TRI_TRUE: TriEvaluation = { value: true, missing: [], asks: [] };
const TRI_FALSE: TriEvaluation = { value: false, missing: [], asks: [] };

function unknownOf(parts: TriEvaluation[]): TriEvaluation {
  return {
    value: null,
    missing: [...new Set(parts.flatMap((p) => p.missing))],
    asks: [...new Set(parts.flatMap((p) => p.asks))],
  };
}

/**
 * Condition 평가 — 세 값. 조건이 읽는 입력이 비어 있으면 거짓이 아니라 "가릴 수 없음"이다.
 * (exists 는 입력이 있는지를 묻는 연산이라 언제나 참·거짓으로 떨어진다)
 */
export function evaluateConditionTri(condition: Condition, ctx: ApplicabilityContext): TriEvaluation {
  if ("all" in condition) {
    const parts = condition.all.map((c) => evaluateConditionTri(c, ctx));
    if (parts.some((p) => p.value === false)) return TRI_FALSE;
    return parts.some((p) => p.value === null) ? unknownOf(parts.filter((p) => p.value === null)) : TRI_TRUE;
  }
  if ("any" in condition) {
    const parts = condition.any.map((c) => evaluateConditionTri(c, ctx));
    if (parts.some((p) => p.value === true)) return TRI_TRUE;
    return parts.some((p) => p.value === null) ? unknownOf(parts.filter((p) => p.value === null)) : TRI_FALSE;
  }
  if ("not" in condition) {
    const inner = evaluateConditionTri(condition.not, ctx);
    return inner.value === null ? inner : inner.value ? TRI_FALSE : TRI_TRUE;
  }
  const leaf = condition as ConditionLeaf;
  const value = ctx[leaf.var];
  if (leaf.op !== "exists" && (value === undefined || value === null)) {
    if (leaf.ask) return { value: null, missing: [], asks: [leaf.ask] };
    if (APPLICABILITY_INPUTS.has(leaf.var)) return { value: null, missing: [leaf.var], asks: [] };
  }
  return evaluateCondition(leaf, ctx) ? TRI_TRUE : TRI_FALSE;
}

/**
 * Applicability 노드 list 를 context 로 평가 — 모든 룰 결과 반환.
 */
export function evaluateAllApplicabilities(
  nodes: ApplicabilityNode[],
  ctx: ApplicabilityContext,
): EvaluationResult[] {
  return nodes
    .filter((n) => n.condition !== undefined)
    .map((node) => evaluateApplicability(node, ctx));
}

/** Applicability 노드 하나를 context 로 평가한다 */
export function evaluateApplicability(node: ApplicabilityNode, ctx: ApplicabilityContext): EvaluationResult {
  const tri: TriEvaluation = node.condition === undefined ? { value: null, missing: [], asks: [] } : evaluateConditionTri(node.condition, ctx);
  // 입력이 비어 있으면 입력 필요, 입력은 다 있는데 사람이 확인할 항목만 남으면 사람 확인
  const verdict: ApplicabilityVerdict =
    tri.value === true ? "applies" : tri.value === false ? "not_applicable" : tri.missing.length === 0 && tri.asks.length > 0 ? "check" : "needs_input";
  return {
    applicabilityId: node["@id"],
    label: node.label ?? node["@id"],
    applies: verdict === "applies",
    verdict,
    missing: tri.missing,
    asks: tri.asks,
    legalBasis: node.legalBasis ?? [],
    legalWeight: node.legalWeight ?? "reference",
    enforces: verdict === "applies" ? (node.enforces ?? []) : [],
    reason: verdict === "not_applicable" ? (node.exemptionNote ?? "조건에 해당하지 않음") : undefined,
  };
}
