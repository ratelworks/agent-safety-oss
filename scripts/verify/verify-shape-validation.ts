#!/usr/bin/env tsx
/**
 * verify-shape-validation.ts — 표준 검증(SHACL)이 문서를 실제로 검사하는지 확인한다
 *
 * 검증기가 대상을 하나도 잡지 못하면 위반 0건으로 통과한다. 이 시험은 그 상태를 막는다.
 *
 *   1. 일반 문서·가이드 문서가 각자의 규칙 대상(DocumentGeneral·DocumentGuide)으로 잡힌다
 *   2. 필수 값(docId)을 뺀 사본은 위반으로 나온다 (일반 문서·가이드 문서 모두)
 *   3. 일반 문서의 작성 항목은 구획·칸 목록(sections)으로 검사한다 — 없거나 비었거나 칸 없는 구획이 있으면 위반,
 *      옛 필드 목록(requiredFields)이 없는 것은 위반이 아니다
 *   4. 문맥 정의에 없는 타입 이름, @id 없는 노드는 입력 점검에 걸린다
 *   5. 대상이 0개인 규칙은 실패로 센다
 *   6. 파일마다 따로 붙는 익명 노드가 하나로 합쳐지지 않는다
 *
 * 사용: tsx scripts/verify/verify-shape-validation.ts
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DOC_GENERAL_CLASS, DOC_GUIDE_CLASS, buildDataset, validateSources, type NodeSource } from "./validate-shapes.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const NODES = join(__dirname, "..", "..", "src", "ontology", "graph", "nodes");
const SAFETY_NS = "https://safety.ratelworks.org/ontology/v1/";
const GENERAL_FILE = "documents/daily-tbm.jsonld";
/** 중첩 객체(조건 규칙)를 가진 조건 노드 — 파일마다 익명 노드가 하나씩 생긴다 */
const CONDITION_FILES = ["conditions/adjacent_equipment.jsonld", "conditions/blasting_zone.jsonld", "conditions/buried_utilities.jsonld"];

const failures: string[] = [];
let checked = 0;
function expect(ok: boolean, message: string): void {
  checked++;
  if (!ok) failures.push(message);
}

function load(file: string): NodeSource {
  return { file, raw: JSON.parse(readFileSync(join(NODES, file), "utf8")) };
}
function without(source: NodeSource, key: string): NodeSource {
  const raw = { ...source.raw };
  delete raw[key];
  return { file: source.file, raw };
}
function withValue(source: NodeSource, key: string, value: unknown): NodeSource {
  return { file: source.file, raw: { ...source.raw, [key]: value } };
}
const pathOf = (v: { path: string }) => v.path.replace(SAFETY_NS, "");

const general = load(GENERAL_FILE);
const guideFile = `documents/guides/${readdirSync(join(NODES, "documents", "guides")).filter((f) => f.endsWith(".jsonld")).sort()[0]}`;
const guide = load(guideFile);

// ── 1. 대상으로 잡힌다 ──────────────────────────────────────────────
{
  const ok = await validateSources([general, guide], { requireAllTargets: false });
  expect(ok.graph.typeCounts.get(DOC_GENERAL_CLASS) === 1, `일반 문서가 DocumentGeneral 대상으로 잡히지 않는다 (${ok.graph.typeCounts.get(DOC_GENERAL_CLASS) ?? 0}개)`);
  expect(ok.graph.typeCounts.get(DOC_GUIDE_CLASS) === 1, `가이드 문서가 DocumentGuide 대상으로 잡히지 않는다 (${ok.graph.typeCounts.get(DOC_GUIDE_CLASS) ?? 0}개)`);
  expect(ok.targetCounts.get(DOC_GENERAL_CLASS) === 1 && ok.targetCounts.get(DOC_GUIDE_CLASS) === 1, "규칙별 대상 수에 문서 두 건이 잡혀야 한다");
  expect(ok.violations.length === 0 && ok.problems.length === 0, `정상 문서 두 건이 위반으로 나온다: ${ok.violations.map((v) => `${pathOf(v)} ${v.message}`).join(" / ")} ${ok.problems.join(" / ")}`);
  expect(ok.conforms, "정상 문서 두 건은 통과해야 한다");
}

// ── 2. 필수 값을 빼면 실패한다 ──────────────────────────────────────
for (const [name, source] of [["일반 문서", general], ["가이드 문서", guide]] as const) {
  const bad = await validateSources([without(source, "docId")], { requireAllTargets: false });
  expect(!bad.conforms, `${name}에서 docId 를 뺐는데 통과한다 — 검증이 이 문서를 검사하지 않는다`);
  expect(bad.violations.some((v) => pathOf(v) === "docId"), `${name}에서 docId 를 뺐는데 docId 위반이 없다 (나온 위반: ${bad.violations.map(pathOf).join(", ") || "없음"})`);
}
{
  const bad = await validateSources([without(general, "legalBasis")], { requireAllTargets: false });
  expect(bad.violations.some((v) => pathOf(v) === "legalBasis"), "일반 문서에서 근거 조문을 뺐는데 위반이 없다");
}

// ── 3. 작성 항목은 구획·칸 목록으로 검사한다 ────────────────────────
{
  const sectionCases: Array<[string, NodeSource]> = [
    ["구획·칸 목록을 뺐는데", without(general, "sections")],
    ["구획·칸 목록이 빈 목록인데", withValue(general, "sections", [])],
    ["칸이 없는 구획이 있는데", withValue(general, "sections", [{ title: "빈 구획", fields: [] }])],
  ];
  for (const [name, source] of sectionCases) {
    const bad = await validateSources([source], { requireAllTargets: false });
    expect(!bad.conforms && bad.violations.some((v) => pathOf(v) === "sections"), `일반 문서에서 ${name} sections 위반이 없다 (나온 위반: ${bad.violations.map(pathOf).join(", ") || "없음"})`);
  }
  expect(Array.isArray(general.raw.sections) && Array.isArray(general.raw.requiredFields), "이 시험은 구획·칸 목록과 옛 필드 목록을 모두 가진 문서로 해야 뜻이 있다");
  const noLegacy = await validateSources([without(general, "requiredFields")], { requireAllTargets: false });
  expect(noLegacy.conforms && noLegacy.violations.length === 0, `옛 필드 목록이 없다는 이유로 위반이 나온다: ${noLegacy.violations.map((v) => `${pathOf(v)} ${v.message}`).join(" / ")}`);
}

// ── 4. 입력 점검 ────────────────────────────────────────────────────
{
  const unknownType = await validateSources([{ file: "x/unknown-type.jsonld", raw: { ...general.raw, "@type": ["Document", "NoSuchTypeName"] } }], { requireAllTargets: false });
  expect(unknownType.problems.some((p) => p.includes("RDF 에 실린다")), "문맥 정의에 없는 타입 이름이 조용히 사라진다 — 입력 점검에 걸려야 한다");
  expect(!unknownType.conforms, "타입이 사라진 노드가 있으면 통과하면 안 된다");
  const noId = await validateSources([without(general, "@id")], { requireAllTargets: false });
  expect(noId.problems.some((p) => p.includes("@id")) && !noId.conforms, "@id 없는 노드가 조용히 빠진다 — 입력 점검에 걸려야 한다");
}

// ── 5. 대상이 0개인 규칙 ────────────────────────────────────────────
{
  const partial = await validateSources([general], { requireAllTargets: true });
  expect(partial.problems.some((p) => p.includes("DocumentGuide") && p.includes("0개")), "가이드 문서가 하나도 없는데 대상 0개를 알리지 않는다");
  expect(!partial.conforms, "대상이 0개인 규칙이 있으면 전체 검증은 실패여야 한다");
}

// ── 6. 익명 노드가 파일끼리 합쳐지지 않는다 ─────────────────────────
{
  const countBlankSubjects = async (files: string[]): Promise<number> => {
    const graph = await buildDataset(files.map(load));
    const subjects = new Set<string>();
    for (const q of graph.dataset) if (q.subject.termType === "BlankNode") subjects.add(q.subject.value);
    return subjects.size;
  };
  let separate = 0;
  for (const file of CONDITION_FILES) separate += await countBlankSubjects([file]);
  const together = await countBlankSubjects(CONDITION_FILES);
  expect(separate >= CONDITION_FILES.length, `조건 노드마다 중첩 객체가 있어야 이 시험이 뜻이 있다 (익명 노드 ${separate}개)`);
  expect(together === separate, `파일을 따로 바꾸면 익명 노드 ${separate}개인데 함께 바꾸면 ${together}개 — 서로 다른 파일의 중첩 객체가 합쳐졌다`);
}

// ── 결과 ────────────────────────────────────────────────────────────
if (failures.length > 0) {
  console.error(`❌ 표준 검증 점검 실패 ${failures.length}건 (확인 ${checked}건)`);
  for (const f of failures) console.error(`   ${f}`);
  process.exit(1);
}
console.log(`[shape-validation] ${checked} 통과 / 0 실패`);
