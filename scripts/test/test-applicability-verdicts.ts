#!/usr/bin/env tsx
/**
 * test-applicability-verdicts.ts — 적용 여부 판정 회귀 시험
 *
 * 적용 여부 조회(query_applicability)와 의무 목록 진단(assess_my_obligations)이 같은 조건을
 * 같은 방식으로 가리는지, 입력이 없을 때 적용·면제로 확정하지 않는지를 고정한다.
 *
 *   1. 판정은 네 값이다 — 조건이 읽는 입력이 없으면 "입력 필요"이고 "대상 아님"이 아니다
 *   2. 안전관리자 선임 대상의 경계 (시행령 별표 3 — 인원·공사금액·관계수급인)
 *   3. 금액 기준이 있는 의무는 인원을 넣어도 판정이 바뀌지 않는다
 *   4. 굴착 깊이·위원회·관리규정·담당자·교육의 직전·경계·직후·미입력
 *   5. 산업안전보건관리비는 총공사금액 기준(고시 제3조)으로 가린다 — 기준값 표와 같은 값
 *   6. 같은 응답에서 문서 판정과 공통 의무가 서로 어긋나지 않는다 (대상과 해당 없음이 함께 나오지 않는다)
 *   7. 입력이 하나도 없으면 "해당 없음"이 한 건도 없고, 조건부 문서는 "대상"으로 나오지 않는다
 *   8. 의무 목록 진단이 같은 판정을 낸다
 *
 * 사용: tsx scripts/test/test-applicability-verdicts.ts   (build/ 를 쓰므로 npm run build 뒤에)
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Condition } from "../../build/lib/applicability-rule.js";

// 사업장 정보 폴더를 빈 임시 폴더로 격리한다 (도구를 불러오기 전에 정한다)
process.env.SAFETY_LOCAL_DIR = mkdtempSync(join(tmpdir(), "applicability-test-"));

const { queryApplicabilityTool } = await import("../../build/tools/query-applicability.js");
const { assessMyObligationsTool } = await import("../../build/tools/assess-my-obligations.js");
const { evaluateConditionTri } = await import("../../build/lib/applicability-rule.js");
const { loadMaster } = await import("../../build/lib/master-loader.js");
const { loadConstructionStartDutyTable } = await import("../../build/lib/construction-start-duties.js");

// ── 상수 ────────────────────────────────────────────────────────────
const MANAGER = "safety_health_manager_appointment";
const EXCAVATION = "work_plan_excavation";
const SAFETY_COST = "산업안전보건관리비";
/** 억원 → 원 */
const WON_PER_EOK = 100_000_000;

type Verdict = "applies" | "not_applicable" | "needs_input" | "check";
interface QueryOut {
  document: { verdict: Verdict; applies: boolean; reason: string; missingInputs: string[]; checks: string[]; condition?: string };
  crossCutting: { applies: string[]; exempts: string[]; needsInput: string[]; checks: string[]; missingInputs: string[]; triggeredRules: string[] };
}

const failures: string[] = [];
let checked = 0;
function expect(ok: boolean, message: string): void {
  checked++;
  if (!ok) failures.push(message);
}

async function query(docId: string, scale?: Record<string, unknown>, workConditions?: Record<string, unknown>): Promise<QueryOut> {
  const res = await queryApplicabilityTool.handler({ docId, ...(scale ? { scale } : {}), ...(workConditions ? { workConditions } : {}) });
  return res.structuredContent as unknown as QueryOut;
}
async function verdictOf(docId: string, scale?: Record<string, unknown>, workConditions?: Record<string, unknown>): Promise<Verdict> {
  return (await query(docId, scale, workConditions)).document.verdict;
}
async function expectVerdict(name: string, docId: string, want: Verdict, scale?: Record<string, unknown>, workConditions?: Record<string, unknown>): Promise<void> {
  const got = await verdictOf(docId, scale, workConditions);
  expect(got === want, `${name}: ${docId} ${JSON.stringify({ scale, workConditions })} → ${got} (기대 ${want})`);
}

// ── 1. 세 값 평가 ───────────────────────────────────────────────────
{
  const cond: Condition = { all: [{ var: "industry", op: "==", value: "construction" }, { var: "constructionValue", op: ">=", value: 50 }] };
  const empty = evaluateConditionTri(cond, {});
  expect(empty.value === null && empty.missing.includes("industry"), "입력이 없으면 가릴 수 없음이어야 한다 (거짓으로 떨어지면 면제로 보인다)");
  expect(evaluateConditionTri(cond, { industry: "service" }).value === false, "한 조건이 거짓이면 나머지 입력이 없어도 거짓");
  expect(evaluateConditionTri(cond, { industry: "construction", constructionValue: 50 }).value === true, "모두 참이면 참");
  const ask = evaluateConditionTri({ var: "listed", op: "==", value: true, ask: "업종 확인" }, {});
  expect(ask.value === null && ask.missing.length === 0 && ask.asks[0] === "업종 확인", "도구 입력이 아닌 조건은 입력 요청이 아니라 사람이 확인할 항목으로 나와야 한다");
}

// ── 2·3. 안전관리자 선임 대상 (시행령 별표 3) ──────────────────────
const MANAGER_CASES: Array<[string, Record<string, unknown> | undefined, Verdict]> = [
  ["정보 없음", undefined, "needs_input"],
  ["건설 49.9억", { industry: "construction", constructionValue: 49.9, subcontractor: false }, "not_applicable"],
  ["건설 50억 원도급", { industry: "construction", constructionValue: 50, subcontractor: false }, "applies"],
  ["건설 50억 하도급 여부 모름", { industry: "construction", constructionValue: 50 }, "needs_input"],
  ["건설 50억 관계수급인", { industry: "construction", constructionValue: 50, subcontractor: true }, "not_applicable"],
  ["건설 99.9억 관계수급인", { industry: "construction", constructionValue: 99.9, subcontractor: true }, "not_applicable"],
  ["건설 100억 관계수급인", { industry: "construction", constructionValue: 100, subcontractor: true }, "applies"],
  ["건설 100억 하도급 여부 모름", { industry: "construction", constructionValue: 100 }, "applies"],
  ["건설 금액 모름", { industry: "construction" }, "needs_input"],
  ["건설 0.1억", { industry: "construction", constructionValue: 0.1 }, "not_applicable"],
  ["제조 49명", { industry: "manufacturing", workforce: 49 }, "not_applicable"],
  ["제조 50명", { industry: "manufacturing", workforce: 50 }, "applies"],
  ["제조 인원 모름", { industry: "manufacturing" }, "needs_input"],
  ["서비스 1명", { industry: "service", workforce: 1 }, "not_applicable"],
  ["서비스 49명", { industry: "service", workforce: 49 }, "not_applicable"],
  ["서비스 50명", { industry: "service", workforce: 50 }, "check"],
];
for (const [name, scale, want] of MANAGER_CASES) await expectVerdict(`안전관리자 ${name}`, MANAGER, want, scale);
// 건설업은 공사금액으로 가린다 — 인원을 넣어도 판정이 같아야 한다
for (const [name, scale, want] of MANAGER_CASES) {
  if (scale?.industry !== "construction") continue;
  for (const workforce of [1, 10, 49, 50, 300]) {
    await expectVerdict(`안전관리자 ${name} + 인원 ${workforce}명 (금액 조건이 인원 입력으로 바뀌면 안 된다)`, MANAGER, want, { ...scale, workforce });
  }
}

// ── 4. 그 밖의 경계 ─────────────────────────────────────────────────
await expectVerdict("굴착 깊이 미입력", EXCAVATION, "needs_input");
await expectVerdict("굴착 1.9m", EXCAVATION, "not_applicable", undefined, { depthM: 1.9 });
await expectVerdict("굴착 2m", EXCAVATION, "applies", undefined, { depthM: 2 });
await expectVerdict("굴착 2.1m", EXCAVATION, "applies", undefined, { depthM: 2.1 });

const COMMITTEE = "safety_health_committee";
await expectVerdict("위원회 건설 119억", COMMITTEE, "not_applicable", { industry: "construction", constructionValue: 119 });
await expectVerdict("위원회 건설 120억 (토목 여부 확인)", COMMITTEE, "check", { industry: "construction", constructionValue: 120 });
await expectVerdict("위원회 건설 150억", COMMITTEE, "applies", { industry: "construction", constructionValue: 150 });
await expectVerdict("위원회 건설 인원만", COMMITTEE, "needs_input", { industry: "construction", workforce: 500 });
await expectVerdict("위원회 제조 49명", COMMITTEE, "not_applicable", { industry: "manufacturing", workforce: 49 });
await expectVerdict("위원회 제조 50명 (업종별 기준 확인)", COMMITTEE, "check", { industry: "manufacturing", workforce: 50 });
await expectVerdict("위원회 서비스 300명", COMMITTEE, "applies", { industry: "service", workforce: 300 });

const REGULATION = "safety_health_regulation";
await expectVerdict("관리규정 99명", REGULATION, "not_applicable", { industry: "construction", workforce: 99 });
await expectVerdict("관리규정 건설 100명", REGULATION, "applies", { industry: "construction", workforce: 100 });
await expectVerdict("관리규정 서비스 100명 (300명 업종 확인)", REGULATION, "check", { industry: "service", workforce: 100 });
await expectVerdict("관리규정 서비스 300명", REGULATION, "applies", { industry: "service", workforce: 300 });
await expectVerdict("관리규정 미입력", REGULATION, "needs_input");

const ASSISTANT = "safety_health_management_assistant_appointment";
await expectVerdict("담당자 제조 19명", ASSISTANT, "not_applicable", { industry: "manufacturing", workforce: 19 });
await expectVerdict("담당자 제조 20명 (안전·보건관리자 유무 확인)", ASSISTANT, "check", { industry: "manufacturing", workforce: 20 });
await expectVerdict("담당자 제조 49명", ASSISTANT, "check", { industry: "manufacturing", workforce: 49 });
await expectVerdict("담당자 제조 50명", ASSISTANT, "not_applicable", { industry: "manufacturing", workforce: 50 });
await expectVerdict("담당자 건설 30명 (건설업은 대상 업종이 아니다)", ASSISTANT, "not_applicable", { industry: "construction", workforce: 30 });

await expectVerdict("정기교육 4명", "monthly_education_log", "not_applicable", { workforce: 4 });
await expectVerdict("정기교육 5명", "monthly_education_log", "applies", { workforce: 5 });
await expectVerdict("정기교육 미입력", "monthly_education_log", "needs_input");
await expectVerdict("전 사업장 문서 — 인원을 넣지 않아도 대상", "initial_risk_assessment", "applies");
await expectVerdict("전 사업장 문서 — 근로자 0명", "initial_risk_assessment", "not_applicable", { workforce: 0 });
await expectVerdict("범위가 따로 적힌 문서는 사람 확인", "excavation_daily_check", "check", { industry: "service", workforce: 1 });

// ── 5. 산업안전보건관리비 (고시 제3조 — 기준값 표와 같은 값) ────────
{
  const applyFromEok = (await loadConstructionStartDutyTable()).values["safetyCost.applyFrom"].value / WON_PER_EOK;
  const cost = async (scale: Record<string, unknown>) => {
    const cc = (await query(MANAGER, scale)).crossCutting;
    return {
      applies: cc.applies.some((x) => x.includes(SAFETY_COST)),
      exempts: cc.exempts.some((x) => x.includes(SAFETY_COST)),
      needs: cc.needsInput.some((x) => x.includes(SAFETY_COST)),
    };
  };
  const below = await cost({ industry: "construction", constructionValue: applyFromEok - 0.01 });
  expect(!below.applies && below.exempts, `관리비: 기준(${applyFromEok}억) 바로 아래는 해당 없음이어야 한다`);
  const at = await cost({ industry: "construction", constructionValue: applyFromEok });
  expect(at.applies && !at.exempts, `관리비: 기준(${applyFromEok}억)부터 해당이어야 한다`);
  const unknown = await cost({ industry: "construction" });
  expect(!unknown.applies && !unknown.exempts && unknown.needs, "관리비: 공사금액이 없으면 입력 필요여야 한다 (모든 건설공사로 확정하지 않는다)");
  const service = await cost({ industry: "service", workforce: 10 });
  expect(!service.applies && !service.exempts && !service.needs, "관리비: 건설업이 아니면 안내하지 않는다");
}

// ── 6·7. 문서 판정과 공통 의무의 일치, 입력이 없을 때 ───────────────
const SCENARIOS: Array<[string, Record<string, unknown> | undefined]> = [
  ["정보 없음", undefined],
  ["서비스업 1명", { industry: "service", workforce: 1 }],
  ["건설업 10명 100억", { industry: "construction", workforce: 10, constructionValue: 100 }],
  ["건설업 10명 0.1억", { industry: "construction", workforce: 10, constructionValue: 0.1 }],
  ["건설업 300명 1,000억 원도급", { industry: "construction", workforce: 300, constructionValue: 1000, subcontractor: false }],
];
const master = loadMaster().documents as Array<{ docId: string; applicableScope: string }>;
const appliesEverywhere = new Set(master.map((d) => d.docId));
for (const [name, scale] of SCENARIOS) {
  for (const doc of master) {
    const out = await query(doc.docId, scale);
    const d = out.document;
    expect(d.applies === (d.verdict === "applies"), `${name} ${doc.docId}: applies 값은 verdict 가 applies 일 때만 참이어야 한다`);
    if (d.verdict !== "applies") appliesEverywhere.delete(doc.docId);
    if (d.condition) {
      const triggered = out.crossCutting.triggeredRules.includes(d.condition);
      // 문서가 대상이면 같은 조건이 공통 의무에서도 해당이어야 하고, 문서가 대상 아님·입력 필요면 해당으로 나오면 안 된다
      if (d.verdict === "applies") expect(triggered, `${name} ${doc.docId}: 문서는 대상인데 같은 조건(${d.condition})이 공통 의무에서 해당이 아니다`);
      if (d.verdict === "needs_input") expect(!triggered, `${name} ${doc.docId}: 문서는 입력 필요인데 같은 조건(${d.condition})이 공통 의무에서 해당이다`);
    }
    if (d.verdict === "needs_input") expect(d.missingInputs.length > 0, `${name} ${doc.docId}: 입력 필요인데 넣을 값이 비어 있다`);
    if (d.verdict === "check") expect(d.checks.length > 0, `${name} ${doc.docId}: 사람 확인인데 확인할 것이 비어 있다`);
    if (scale === undefined) expect(out.crossCutting.exempts.length === 0, `정보 없음 ${doc.docId}: 입력이 없는데 "해당 없음"이 ${out.crossCutting.exempts.length}건 나왔다`);
  }
}
// 세 조건 어디서나 "대상"인 문서는 대상 범위가 "전 사업장"으로 시작하는 문서뿐이어야 한다
for (const docId of appliesEverywhere) {
  const scope = master.find((d) => d.docId === docId)!.applicableScope;
  expect(scope.startsWith("전 사업장"), `${docId}: 입력과 무관하게 늘 대상인데 대상 범위가 「${scope}」다`);
}
expect(appliesEverywhere.size > 0, "전 사업장 문서가 한 건도 대상으로 나오지 않았다");

// ── 8. 의무 목록 진단 ───────────────────────────────────────────────
{
  const ALL = ["applies", "likely_applies", "likely_excludes", "depends_on_review"];
  const managerVerdict = async (input: Record<string, unknown>) => {
    const res = await assessMyObligationsTool.handler({ ...input, verdictFilter: ALL });
    const list = (res.structuredContent as unknown as { obligations: Array<{ docId: string; verdict: string; verdictReason: string }> }).obligations;
    return list.find((x) => x.docId === MANAGER)!;
  };
  for (const workforce of [undefined, 10, 300]) {
    const m = await managerVerdict({ industry: "construction", contractAmount: 100 * WON_PER_EOK, hasContractor: true, ...(workforce !== undefined ? { workforce } : {}) });
    expect(m.verdict === "applies", `의무 목록: 건설업 100억 + 인원 ${workforce ?? "미입력"} → ${m.verdict} (기대 applies — 인원 입력으로 선임 보고가 빠지면 안 된다)`);
  }
  const small = await managerVerdict({ industry: "construction", contractAmount: 10 * WON_PER_EOK, hasContractor: true, workforce: 300 });
  expect(small.verdict === "likely_excludes", `의무 목록: 건설업 10억 + 인원 300명 → ${small.verdict} (기대 likely_excludes — 건설업은 공사금액으로 가린다)`);
  const unknown = await managerVerdict({ industry: "construction", hasContractor: true, workforce: 300 });
  expect(unknown.verdict === "depends_on_review" && unknown.verdictReason.includes("공사금액"), `의무 목록: 건설업 금액 미입력 → ${unknown.verdict} / ${unknown.verdictReason} (기대 depends_on_review + 넣을 값 안내)`);
}

// ── 결과 ────────────────────────────────────────────────────────────
if (failures.length > 0) {
  console.error(`❌ 적용 여부 판정 시험 실패 ${failures.length}건 (확인 ${checked}건)`);
  for (const f of failures.slice(0, 40)) console.error(`   ${f}`);
  process.exit(1);
}
console.log(`적용 여부 판정 시험 통과 — 확인 ${checked}건`);
