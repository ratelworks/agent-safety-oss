// 신호방법·유도·출입 통제·작업지휘를 서로 대체하지 않는지 두 공개 도구에서 대조한다.
import "./isolated-storage.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateSafetyDocumentTool } from "../../src/tools/generate-safety-document.js";
import { reviewSafetyDocumentTool } from "../../src/tools/review-safety-document.js";

const CONSTRUCTION = "work_plan_vehicle_construction";
const CARGO = "work_plan_vehicle_cargo";
const HEAVY = "work_plan_heavy_lifting";
const GUIDE = { role: "guide", person: "유도 담당 A", stage: "후진", method: "무전", point: [4, 3], candidate: false };
const COMMAND = { role: "commander", person: "작업 반장 B", stage: "하역", location: "현장 표지 2번", candidate: false };
const SIGNAL = { ...GUIDE, role: "signal", stage: "인양" };
const SAFE_INPUT = { equipment: "굴착기", contactRisk: true, accessBlocked: true, rolloverRisk: false, posts: [] };
const ASSIGNMENT = "후진 시 유도 담당 A · 무전 · 표지 1번";
type Finding = { status: string; reason: string; rule: string; legalBasis?: string };
type Report = { signalReview: { status: string; approved: boolean; checks: Finding[] }; checks: Finding[]; overall: string };
let count = 0;

async function verify(docId: string, input: Record<string, unknown> | null, status: "hold" | "reviewed", pattern?: RegExp, article?: number) {
  const draft = { signalPlan: input ? ASSIGNMENT : "담당자 미지정", signalReview: input };
  const reply = await reviewSafetyDocumentTool.handler({ docId, draft });
  const report = reply.structuredContent as unknown as Report;
  const signals = report.signalReview;
  const memo = JSON.stringify({ input, signals });
  assert.equal(signals.approved, false);
  assert.equal(signals.status, status, memo);
  assert.deepEqual(signals.checks, report.checks.filter(c => c.rule.startsWith("신호·유도 ")));
  if (status === "hold") assert.notEqual(report.overall, "pass", memo);
  if (pattern) assert.ok(signals.checks.some(c => pattern.test(c.rule + c.reason) && (!article || c.legalBasis === "art:기준규칙:" + article)), memo);
  for (const check of signals.checks) {
    if (!check.legalBasis) continue;
    const no = check.legalBasis.split(":").pop();
    const node = JSON.parse(readFileSync(`src/ontology/graph/nodes/articles/기준규칙-§${no}.jsonld`, "utf8"));
    assert.equal(node["@id"], check.legalBasis);
    assert.ok(node.description.includes(`제${no}조`));
  }
  count++;
}

for (const id of [CONSTRUCTION, CARGO, HEAVY]) await verify(id, null, "hold", /배치 근거/);
await verify(CONSTRUCTION, SAFE_INPUT, "reviewed");
await verify(CONSTRUCTION, { ...SAFE_INPUT, accessBlocked: null }, "hold", /출입 통제/, 200);
await verify(CONSTRUCTION, { ...SAFE_INPUT, accessBlocked: false, posts: [COMMAND] }, "hold", /접촉 방지/, 200);
await verify(CONSTRUCTION, { ...SAFE_INPUT, rolloverRisk: true, posts: [SIGNAL] }, "hold", /전도 위험/, 199);
await verify(CONSTRUCTION, { ...SAFE_INPUT, accessBlocked: false, posts: [GUIDE] }, "reviewed");
for (const [change, reason] of [
  [{ method: "" }, /신호방법/], [{ point: null }, /위치/], [{ person: "미지정" }, /담당자/],
  [{ candidate: true }, /배치 후보/], [{ issues: ["시야 차단"] }, /시야 차단/], [{ stage: "" }, /작업 단계/],
  [{ point: [0, Infinity] }, /입력 오류/], [{ role: "other" }, /입력 오류/],
] as const) {
  await verify(CONSTRUCTION, { ...SAFE_INPUT, accessBlocked: false, posts: [{ ...GUIDE, ...change }] }, "hold", reason);
}
const pile = { ...SAFE_INPUT, equipment: "항타기", pileSetup: false };
await verify(CONSTRUCTION, pile, "hold", /신호방법/, 40);
await verify(CONSTRUCTION, { ...pile, posts: [SIGNAL] }, "reviewed");
await verify(CONSTRUCTION, { ...pile, pileSetup: true, posts: [SIGNAL] }, "hold", /작업지휘자/, 39);
const truck = { ...SAFE_INPUT, equipment: "지게차", accessBlocked: false, posts: [COMMAND] };
await verify(CARGO, truck, "hold", /접촉 방지/, 172);
await verify(CARGO, { ...truck, posts: [{ ...COMMAND, directing: true, method: "무전" }] }, "reviewed");
await verify(CARGO, { ...truck, rolloverRisk: true }, "hold", /유도자/, 171);
await verify(CARGO, { ...truck, posts: [GUIDE] }, "hold", /작업지휘자/, 39);
await verify(CARGO, { ...truck, accessBlocked: true, posts: [], commanderException: "isolated", commanderReason: "다른 근로자 접근 불가" }, "hold", /예외/, 39);
await verify(CARGO, { ...truck, equipment: "고소작업대", occupiedTravel: true }, "hold", /탑승 이동/, 186);
const lift = { equipment: "이동식 크레인", posts: [COMMAND] };
await verify(HEAVY, lift, "hold", /신호방법/, 40);
await verify(HEAVY, { ...lift, posts: [SIGNAL] }, "hold", /작업지휘자/, 39);
await verify(HEAVY, { ...lift, posts: [COMMAND, SIGNAL] }, "reviewed");
await verify(HEAVY, { ...lift, posts: [GUIDE, COMMAND, { ...SIGNAL, method: null }] }, "hold", /인양.*신호방법/, 40);
await verify(HEAVY, { ...lift, posts: [GUIDE, COMMAND] }, "hold", /신호방법/, 40);
await verify(CONSTRUCTION, { ...SAFE_INPUT, posts: [{ ...GUIDE, person: "후보 A" }] }, "hold", /담당자/);
await verify(HEAVY, { ...lift, equipment: "타워크레인" }, "hold", /타워크레인/, 146);
await verify(HEAVY, { equipment: "인력 운반", teamHandling: true, posts: [COMMAND] }, "hold", /신호방법/, 40);

const conflict = await reviewSafetyDocumentTool.handler({
  docId: HEAVY, draft: { signalPlan: ASSIGNMENT, workCommander: "미지정", signalReview: { ...lift, posts: [COMMAND, SIGNAL] } },
});
assert.equal((conflict.structuredContent as unknown as Report).signalReview.status, "hold");
const generated = await generateSafetyDocumentTool.handler({
  docId: HEAVY, draft: { signalPlan: "인양점 신호 담당 미지정", signalReview: lift }, format: "md", useProfile: false,
});
const data = generated.structuredContent as unknown as Report;
assert.equal(data.signalReview.status, "hold");
assert.ok(generated.content.some(c => "text" in c && c.text.includes("인양점 신호 담당 미지정")));
const other = await reviewSafetyDocumentTool.handler({ docId: "work_plan_excavation", draft: {} });
assert.equal(other.structuredContent?.signalReview, undefined);
console.log(`신호·유도 조건 ${count}건 및 중량물 문서 생성·다른 서식 분리 통과`);
