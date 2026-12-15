#!/usr/bin/env tsx
/**
 * test-official-form-links.ts — 문서와 법정 서식(별지)의 연결 회귀 시험
 *
 * 문서가 다른 용도의 서식에 걸리면(예: 교육일지 → 석면해체·제거작업 증명서) 초안과 안내가
 * 그 서식을 "공식 양식"으로 내보낸다. 이 시험은 그 연결을 법령 원문 기준으로 고정한다.
 *
 *   1. 문서 노드의 서식 참조가 기대한 서식 번호와 같고, 그 서식의 법령상 제목이 용도에 맞는다
 *   2. 서식 참조가 있는 문서는 모두 기대 표에 있다 (새 연결은 제목 확인과 함께 표에 올린다)
 *   3. 법정 서식이 없는 문서는 서식 참조가 없고, 별지 번호를 공식 양식처럼 적지 않는다
 *   4. 의무 목록(마스터)의 서식 출처·제목이 적은 별지 번호가 문서 노드의 서식 참조와 같다
 *   5. 선임 문서는 직책에 따라 제출처가 갈린다 (보고: 관할 지방고용노동관서 / 담당자: 자체 비치)
 *   6. 양식 지도가 별지 번호를 적은 항목은 그 서식의 법령상 제목을 이름에 담고 있다
 *   7. 초안 맥락 조립 도구가 문서의 서식을 첫 장만이 아니라 모두 내보낸다
 *
 * 사용: tsx scripts/test/test-official-form-links.ts   (build/ 를 쓰므로 npm run build 뒤에)
 */
import { readFile, readdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { assembleDocContextTool } from "../../build/tools/assemble-doc-context.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const NODES = resolve(ROOT, "src", "ontology", "graph", "nodes");
const ANNEX_PREFIX = "annex:산안법시행규칙:서식";
/** "별지 제3호의2", "별지 24호" 같은 표기에서 번호를 뽑는다 */
const ANNEX_MENTION = /별지\s*제?\s*(\d+)\s*호(?:의\s*(\d+))?/g;

/**
 * 문서 → 법정 서식 (산업안전보건법 시행규칙 별지). titleHas 는 그 서식의 법령상 제목에 들어 있어야 하는 말.
 * 근거 조문: 선임 등 보고 = 시행규칙 제11조·제23조 / 산업재해조사표 = 제73조 / 안전인증 = 제108조 /
 * 자율안전확인 = 제120조 / 안전검사 = 제124조 / 작업환경측정 결과 보고 = 제188조 / 건강진단 결과 = 제209조
 */
const EXPECTED: Record<string, Array<{ form: string; titleHas: string }>> = {
  safety_health_manager_appointment: [
    { form: "2", titleHas: "선임 등 보고서" },
    { form: "3", titleHas: "선임 등 보고서(건설업)" },
    { form: "3의2", titleHas: "해임 등 보고서" },
  ],
  industrial_physician_appointment: [
    { form: "2", titleHas: "산업보건의 선임 등 보고서" },
    { form: "3", titleHas: "선임 등 보고서(건설업)" },
    { form: "3의2", titleHas: "해임 등 보고서" },
  ],
  industrial_accident_report: [{ form: "30", titleHas: "산업재해조사표" }],
  safety_certification_application: [{ form: "42", titleHas: "안전인증" }],
  voluntary_safety_confirmation_filing: [{ form: "48", titleHas: "자율안전확인 신고서" }],
  safety_inspection_application: [{ form: "50", titleHas: "안전검사 신청서" }],
  work_environment_measurement: [{ form: "82", titleHas: "작업환경측정 결과보고서" }],
  health_examination_records: [
    { form: "84", titleHas: "일반건강진단 결과표" },
    { form: "85", titleHas: "건강진단 결과표" },
  ],
};

/** 법정 서식이 없는 문서 — 서식 참조를 두지 않는다. allow 는 다른 문서의 서식을 가리키는 말로만 허용하는 번호 */
const NO_STATUTORY_FORM: Record<string, { allow: string[] }> = {
  monthly_education_log: { allow: [] },
  new_hire_education_log: { allow: [] },
  special_education_log: { allow: [] },
  supervisor_education_log: { allow: [] },
  work_change_education_log: { allow: [] },
  // 안전보건관리담당자는 고용노동부 보고 대상이 아니다 (시행령 제24조제4항 — 증명 서류 비치)
  safety_health_management_assistant_appointment: { allow: [] },
  // 근로자에게 알리는 일에는 서식이 없다. 관서 보고용 82·83호는 결과보고서 문서의 서식이다.
  work_environment_measurement_notification: { allow: ["82", "83"] },
};

/** 보고 대상 선임 문서와, 보고 대상이 아닌 선임 문서 */
const REPORTED_APPOINTMENTS = ["safety_health_manager_appointment", "industrial_physician_appointment"];
const KEPT_ON_SITE_APPOINTMENT = "safety_health_management_assistant_appointment";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed += 1;
}

interface DocNode { docId?: string; title?: string; annexReference?: string | string[]; [k: string]: unknown }
interface AnnexNode { "@id": string; title?: string }
interface MasterDoc { docId: string; title: string; formSource: string; formStrictness: string; submitTo: string }
interface FormEntry { formId: string; docId: string; title: string; officialName: string; format: string }

async function loadJsonDir<T>(dir: string): Promise<T[]> {
  const out: T[] = [];
  for (const f of await readdir(dir)) if (f.endsWith(".jsonld")) out.push(JSON.parse(await readFile(resolve(dir, f), "utf8")) as T);
  return out;
}
function strings(o: unknown, path: string[] = [], out: Array<[string, string]> = []): Array<[string, string]> {
  if (typeof o === "string") out.push([path.join("."), o]);
  else if (Array.isArray(o)) o.forEach((v, i) => strings(v, path.concat(String(i)), out));
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) strings(v, path.concat(k), out);
  return out;
}
const mentions = (s: string): string[] => [...s.matchAll(ANNEX_MENTION)].map((m) => (m[2] ? `${m[1]}의${m[2]}` : m[1]));
/** "별지 제2호·제3호 (해임 등 제3호의2)" 처럼 번호를 이어 적은 글에서 번호를 모두 뽑는다 */
const listedForms = (s: string): string[] =>
  s.includes("별지") ? [...new Set([...s.matchAll(/제\s*(\d+)\s*호(?:의\s*(\d+))?/g)].map((m) => (m[2] ? `${m[1]}의${m[2]}` : m[1])))] : [];
const forms = (n: DocNode): string[] => (Array.isArray(n.annexReference) ? n.annexReference : n.annexReference ? [n.annexReference] : []).map((iri) => iri.replace(ANNEX_PREFIX, ""));
const same = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");
/** 가운뎃점·괄호·빈칸 차이를 없앤 비교용 글 */
const norm = (s: string): string => s.replace(/[\s·ㆍ,()[\]<>.\-—]/g, "");

async function main(): Promise<void> {
  const docs = (await loadJsonDir<DocNode>(resolve(NODES, "documents"))).filter((d) => d.docId);
  const docById = new Map(docs.map((d) => [d.docId as string, d]));
  const annexById = new Map((await loadJsonDir<AnnexNode>(resolve(NODES, "annexes"))).map((a) => [a["@id"], a]));
  const master = (JSON.parse(await readFile(resolve(ROOT, "src", "ontology", "legal-duty-master.json"), "utf8")) as { documents: MasterDoc[] }).documents;
  const formsMap = (JSON.parse(await readFile(resolve(ROOT, "src", "ontology", "forms", "forms-map.json"), "utf8")) as { forms: FormEntry[] }).forms;

  // 1. 기대한 서식 번호·제목
  for (const [docId, expected] of Object.entries(EXPECTED)) {
    const node = docById.get(docId);
    if (!node) { check(`${docId}: 문서 노드가 있다`, false); continue; }
    const got = forms(node);
    check(`${docId}: 서식 참조가 법령 서식과 같다`, same(got, expected.map((e) => e.form)), `제${got.join("·")}호`);
    for (const e of expected) {
      const title = annexById.get(ANNEX_PREFIX + e.form)?.title ?? "";
      if (!norm(title).includes(norm(e.titleHas))) check(`${docId}: 별지 제${e.form}호 서식 제목이 용도에 맞다`, false, `'${title}' 에 '${e.titleHas}' 없음`);
    }
  }

  // 2. 서식 참조가 있는 문서는 모두 기대 표에 있다
  const undeclared = docs.filter((d) => forms(d).length > 0 && !EXPECTED[d.docId as string]).map((d) => d.docId);
  check("서식 참조가 있는 문서는 모두 기대 표에 올라 있다", undeclared.length === 0, undeclared.join(", "));

  // 3. 법정 서식이 없는 문서
  for (const [docId, { allow }] of Object.entries(NO_STATUTORY_FORM)) {
    const node = docById.get(docId);
    if (!node) { check(`${docId}: 문서 노드가 있다`, false); continue; }
    const stray = strings(node).flatMap(([path, s]) => mentions(s).filter((n) => !allow.includes(n)).map((n) => `제${n}호(${path})`));
    check(`${docId}: 법정 서식이 없는 문서 — 서식 참조·별지 번호가 없다`, forms(node).length === 0 && stray.length === 0, stray.slice(0, 3).join(", "));
  }

  // 4. 의무 목록의 별지 번호 = 문서 노드의 서식 참조
  const masterMismatch: string[] = [];
  for (const m of master) {
    const node = docById.get(m.docId);
    if (!node) continue;
    const got = forms(node);
    const fromSource = listedForms(m.formSource);
    const fromTitle = mentions(`${m.title} ${node.title ?? ""}`);
    if (fromSource.length > 0 && !same(fromSource, got)) masterMismatch.push(`${m.docId}: 서식 출처 제${fromSource.join("·")}호 ≠ 참조 제${got.join("·") || "없음"}호`);
    if (fromTitle.some((n) => !got.includes(n))) masterMismatch.push(`${m.docId}: 제목의 제${fromTitle.join("·")}호 ≠ 참조 제${got.join("·") || "없음"}호`);
    if (NO_STATUTORY_FORM[m.docId] && m.formStrictness === "법령강제") masterMismatch.push(`${m.docId}: 법정 서식이 없는데 서식 강제도가 법령강제`);
  }
  check("의무 목록이 적은 별지 번호가 문서의 서식 참조와 같다", masterMismatch.length === 0, masterMismatch.slice(0, 4).join(" / "));

  // 5. 선임 문서의 제출처
  const masterById = new Map(master.map((m) => [m.docId, m]));
  for (const docId of REPORTED_APPOINTMENTS) {
    const submitTo = masterById.get(docId)?.submitTo ?? "";
    check(`${docId}: 제출처가 관할 지방고용노동관서다`, submitTo.includes("지방고용노동관서"), submitTo);
  }
  const kept = masterById.get(KEPT_ON_SITE_APPOINTMENT)?.submitTo ?? "";
  check(`${KEPT_ON_SITE_APPOINTMENT}: 보고가 아니라 자체 비치다`, kept.startsWith("자체 비치"), kept);

  // 6. 양식 지도의 별지 번호
  const mapMismatch: string[] = [];
  for (const f of formsMap) {
    const label = `${f.officialName} ${f.title}`;
    for (const n of new Set(mentions(label))) {
      const title = annexById.get(ANNEX_PREFIX + n)?.title;
      // 서식 제목 끝의 "(상, 하반기)" 같은 덧말은 뺀다
      const core = title ? norm(title.replace(/\([^)]*\)\s*$/, "")) : "";
      if (!title || !norm(label).includes(core)) mapMismatch.push(`${f.formId}: 별지 제${n}호 = '${title ?? "서식 없음"}'`);
    }
    if (NO_STATUTORY_FORM[f.docId] && f.docId !== "work_environment_measurement_notification" && mentions(label).length > 0) mapMismatch.push(`${f.formId}: 법정 서식이 없는 문서에 별지 번호`);
  }
  check("양식 지도가 별지 번호를 적은 항목은 그 서식의 제목과 맞다", mapMismatch.length === 0, mapMismatch.slice(0, 4).join(" / "));
  const assistantBinary = formsMap.filter((f) => f.docId === KEPT_ON_SITE_APPOINTMENT && f.format !== "md").map((f) => f.formId);
  check("안전보건관리담당자 문서에 고용노동부 보고서 원본이 걸려 있지 않다", assistantBinary.length === 0, assistantBinary.join(", "));

  // 7. 조립 도구가 서식을 모두 내보낸다
  const r = (await assembleDocContextTool.handler({ docId: "safety_health_manager_appointment" })) as {
    content: Array<{ text: string }>;
    structuredContent?: { annexes?: Array<{ iri: string; found: boolean }> };
  };
  const text = r.content[0]?.text ?? "";
  const listed = r.structuredContent?.annexes ?? [];
  check("조립 도구가 선임 문서의 서식 세 장을 모두 내보낸다", listed.length === 3 && listed.every((a) => a.found), `${listed.length}장`);
  check("조립 도구의 글에 선임(제2호·제3호)과 해임(제3호의2) 서식이 다 나온다", ["서식 제2호", "서식 제3호 ", "서식 제3호의2"].every((s) => text.includes(s)));
  const edu = (await assembleDocContextTool.handler({ docId: "monthly_education_log" })) as { content: Array<{ text: string }> };
  check("교육일지 초안 맥락에 공식 양식 구역이 없다", !(edu.content[0]?.text ?? "").includes("공식 양식"));

  console.log(failed === 0 ? "\n문서·서식 연결 시험 통과" : `\n실패 ${failed}건`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
