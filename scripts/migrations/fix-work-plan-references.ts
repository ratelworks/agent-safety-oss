#!/usr/bin/env tsx
/**
 * fix-work-plan-references.ts — 작업계획서가 싣는 근거(조문·KOSHA Guide)를 그 서류에 맞게 고친다 (1회성)
 *
 * 무엇을, 왜:
 *   1. 차량계 작업계획서의 근거 조문 — 안전보건규칙 제2편 제1장은 기계마다 절·관이 나뉜다.
 *      · 제168조(변형되어 있는 훅ㆍ샤클 등의 사용금지 등)는 제9절 양중기 제7관의 조문이다
 *        → 차량계 하역운반기계 작업계획서·그 활동의 근거에서 뺀다.
 *      · 제207조·제210조는 제12절 제2관 항타기 및 항발기의 조문이다
 *        → 차량계 건설기계 작업계획서(굴착기·불도저에도 쓰는 서류)의 근거에서 뺀다. 말뚝 활동과의 연결은 그대로 둔다.
 *      · 넣는 조문은 그 기계의 절에서 기계 종류를 가리지 않는 관의 것:
 *        제10절 제1관 총칙 제171조(전도 등의 방지)·제172조(접촉의 방지),
 *        제12절 제1관 제199조(전도 등의 방지)·제200조(접촉 방지).
 *   2. 작업지휘자 — 제39조제1항은 제38조제1항 제2호·제6호·제8호·제10호·제11호의 작업계획서를 작성한 경우
 *      작업지휘자를 지정하게 한다. 그 호의 작업계획서 5종에 제39조를 근거로 넣고, 작업지휘자 칸이 없는 3종에 칸을 넣는다.
 *   3. KOSHA Guide — 지침 본문의 적용범위가 그 작업 밖인 지침을 활동·서류에서 뗀다(DETACH 의 scope 가 본문의 적용범위).
 *      활동에서 물려받았던 위험요소·대책도 그 활동에서만 온 것은 함께 뗀다.
 *   4. 제목 — 차량계 하역운반기계 작업계획서(양식 이름과 같게).
 *   5. 자동 양식(.md)과 양식 목록에 옮겨 적힌 근거 조문 줄을 서류와 같게 맞춘다(양식 본문은 건드리지 않는다).
 *
 * 다시 돌려도 결과가 같다. 돌린 뒤: npm run build && npm run verify:inverse-edges && npm run mcp:test:work-plan-references
 */
import { readFile, writeFile, readdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const NODES = resolve(ROOT, "src", "ontology", "graph", "nodes");
const MASTER_PATH = resolve(ROOT, "src", "ontology", "legal-duty-master.json");
const UNREVIEWED_PATH = resolve(ROOT, "src", "ontology", "graph", "unreviewed-links.json");
const FORMS_DIR = resolve(ROOT, "src", "ontology", "forms");
const FORMS_MAP_PATH = resolve(FORMS_DIR, "forms-map.json");
/** 자동 양식(.md)과 양식 목록이 서류의 근거 조문을 옮겨 적은 자리 */
const FORM_BASIS_LINE = "> **법적 근거**: ";
const FORM_OFFICIAL_NAME = "agent-safety-oss 자동 생성 — ";
const BASIS_JOIN = " · ";
const DOC_PREFIX = "doc:ad_hoc/";
const GUIDE_PREFIX = "doc:kosha_guide/";
const COMMANDER_ARTICLE = "art:기준규칙:39";

/** 서류의 근거 조문 — remove 는 빼고, add 는 넣는다(afterAnnex 는 별표 바로 뒤, 나머지는 끝) */
const LEGAL_BASIS_CHANGES: Array<{ file: string; remove: string[]; afterAnnex: string[]; add: string[] }> = [
  { file: "work-plan-vehicle-cargo.jsonld", remove: ["art:기준규칙:168"], afterAnnex: [COMMANDER_ARTICLE], add: ["art:기준규칙:171", "art:기준규칙:172"] },
  { file: "work-plan-vehicle-construction.jsonld", remove: ["art:기준규칙:207", "art:기준규칙:210"], afterAnnex: [], add: ["art:기준규칙:199", "art:기준규칙:200"] },
  { file: "work-plan-excavation.jsonld", remove: [], afterAnnex: [COMMANDER_ARTICLE], add: [] },
  { file: "work-plan-bridge.jsonld", remove: [], afterAnnex: [COMMANDER_ARTICLE], add: [] },
  { file: "work-plan-demolition.jsonld", remove: [], afterAnnex: [COMMANDER_ARTICLE], add: [] },
  { file: "work-plan-heavy-lifting.jsonld", remove: [], afterAnnex: [COMMANDER_ARTICLE], add: [] },
];

/** 작업지휘자 칸 — 별표 4 에 그 항목이 없는 서류에 넣는다(「현장 추가 항목」 구획의 첫 칸) */
const COMMANDER_FIELD_KEY = "workCommander";
const COMMANDER_FIELD_LABEL = "작업지휘자 (안전보건규칙 제39조)";
const COMMANDER_GUIDE = "작업계획서에 따라 작업을 지휘하도록 지정한 작업지휘자의 소속·직책·성명을 적는다 (안전보건규칙 제39조제1항).";
const COMMANDER_GUIDE_CARGO_EXCEPTION =
  " 작업장소에 다른 근로자가 접근할 수 없거나, 한 대의 차량계 하역운반기계등을 운전하는 작업으로서 주위에 근로자가 없어 충돌 위험이 없으면 지정하지 않을 수 있다 — 그때는 그 사유를 적는다.";
const COMMANDER_EXAMPLE = "공사팀 홍길동 과장 — 작업 시작부터 끝까지 현장에서 지휘";
const COMMANDER_FIELD_DOCS: Array<{ file: string; cargoException: boolean }> = [
  { file: "work-plan-vehicle-cargo.jsonld", cargoException: true },
  { file: "work-plan-demolition.jsonld", cargoException: false },
  { file: "work-plan-heavy-lifting.jsonld", cargoException: false },
];
const EXTRA_SECTION_PREFIX = "3. 현장 추가 항목";

/** 제목 */
const RETITLE = { file: "work-plan-vehicle-cargo.jsonld", docId: "work_plan_vehicle_cargo", title: "차량계 하역운반기계 작업계획서" };

/** 활동과 조문의 연결 가운데 틀린 것 — 양중기 절의 조문과 차량계 하역운반기계 활동 */
const WRONG_REGULATES: Array<{ article: string; articleFile: string; activity: string; activityFile: string }> = [
  { article: "art:기준규칙:168", articleFile: "기준규칙-§168.jsonld", activity: "activity:vehicle_cargo", activityFile: "vehicle_cargo.jsonld" },
];

/**
 * 적용범위가 그 작업 밖인 지침 — scope 는 지침 본문의 적용범위(원문 일부).
 * activities 는 지침과 떼는 활동, docActivities 는 그 활동의 서류에서도 떼는 범위(활동에는 없고 서류에만 물려 있던 것 포함).
 */
const DETACH: Array<{ guide: string; scope: string; activities: string[]; docActivities?: string[] }> = [
  { guide: "E-M-3-2025", scope: "병ㆍ의원 종사 근로자에 대하여 적용한다", activities: ["activity:vehicle_construction"] },
  { guide: "E-M-6-2026", scope: "근로자 건강진단 중 유기화합물에 대한 생물학적 노출평가", activities: ["activity:vehicle_construction"] },
  { guide: "E-M-7-2026", scope: "근로자 건강진단 중 유기화합물에 대한 생물학적 노출평가", activities: ["activity:vehicle_construction"] },
  { guide: "E-M-8-2026", scope: "생물학적 노출지표물질 검사를 위한 생체 시료의 채취", activities: ["activity:vehicle_construction"] },
  { guide: "H-77-2012", scope: "손에 전달되는 주기적인 진동", activities: ["activity:vehicle_construction"] },
  { guide: "H-177-2015", scope: "국소 진동 공구를 취급하는 작업자에게 적용한다", activities: ["activity:vehicle_construction"] },
  { guide: "D-55-2016", scope: "액상 화학물질을 탱크로리에서 저장탱크로 하역", activities: ["activity:vehicle_cargo"] },
  { guide: "D-57-2016", scope: "가스상 급성 독성물질을 탱크차량으로 하역 및 출하하는 장소", activities: ["activity:vehicle_cargo", "activity:electric_work_50v_plus"] },
  { guide: "A-G-18-2026", scope: "항만 내 부두 및 선박에서의 화물 하역 및 운반작업", activities: ["activity:vehicle_cargo"] },
  { guide: "G-40-2012", scope: "해상 운송하는 화물의 포장, 운송 및 선적", activities: ["activity:road_pavement"], docActivities: ["activity:road_pavement", "activity:heavy_lifting"] },
];

type Json = Record<string, unknown>;
interface Loaded { path: string; node: Json; trailingNewline: boolean; before: string }

// ── 파일 읽기·쓰기 (원래 줄 끝 모양을 지킨다) ────────────────────────
const cache = new Map<string, Loaded>();
async function load(path: string): Promise<Loaded> {
  const hit = cache.get(path);
  if (hit) return hit;
  const text = await readFile(path, "utf8");
  const loaded: Loaded = { path, node: JSON.parse(text) as Json, trailingNewline: text.endsWith("\n"), before: text };
  cache.set(path, loaded);
  return loaded;
}
async function flush(): Promise<string[]> {
  const written: string[] = [];
  for (const f of cache.values()) {
    // 내용이 바뀐 파일만 쓴다 — 줄 모양만 다른 파일을 다시 쓰지 않는다
    if (JSON.stringify(f.node) === JSON.stringify(JSON.parse(f.before))) continue;
    await writeFile(f.path, JSON.stringify(f.node, null, 2) + (f.trailingNewline ? "\n" : ""), "utf8");
    written.push(f.path.slice(ROOT.length + 1));
  }
  return written;
}
const list = (node: Json, key: string): string[] => (Array.isArray(node[key]) ? (node[key] as string[]) : []);
/** 빈 목록은 칸째 지운다 — 다른 노드들이 연결이 없을 때 칸을 두지 않는 것과 같게 */
function setList(node: Json, key: string, values: string[]): void {
  if (values.length === 0) delete node[key];
  else node[key] = values;
}
function without(node: Json, key: string, value: string): boolean {
  const cur = list(node, key);
  if (!cur.includes(value)) return false;
  setList(node, key, cur.filter((v) => v !== value));
  return true;
}
function withValue(node: Json, key: string, value: string): boolean {
  const cur = list(node, key);
  if (cur.includes(value)) return false;
  setList(node, key, [...cur, value]);
  return true;
}
const articleFile = (iri: string): string => `기준규칙-§${iri.replace("art:기준규칙:", "")}.jsonld`;

async function main(): Promise<void> {
  const log: string[] = [];
  const formsTouched: string[] = [];

  // 1·2. 서류의 근거 조문 — 서류 쪽을 고치고 조문 쪽 되짚는 연결을 맞춘다
  for (const change of LEGAL_BASIS_CHANGES) {
    const doc = (await load(resolve(NODES, "documents", change.file))).node;
    const docIri = `${DOC_PREFIX}${String(doc.docId)}`;
    let basis = list(doc, "legalBasis").filter((x) => !change.remove.includes(x));
    const annexAt = basis.findIndex((x) => x.startsWith("annex:"));
    const head = change.afterAnnex.filter((x) => !basis.includes(x));
    basis = annexAt < 0 ? [...basis, ...head] : [...basis.slice(0, annexAt + 1), ...head, ...basis.slice(annexAt + 1)];
    basis = [...basis, ...change.add.filter((x) => !basis.includes(x))];
    if (JSON.stringify(basis) !== JSON.stringify(list(doc, "legalBasis"))) {
      doc.legalBasis = basis;
      log.push(`${String(doc.docId)}: 근거 조문 → ${basis.join(" · ")}`);
    }
    // 5. 자동 양식의 근거 줄·양식 목록 — 고치기 전 근거가 그대로 옮겨 적힌 것만 새 근거로 바꾼다
    const prior = [...basis.filter((x) => !change.afterAnnex.includes(x) && !change.add.includes(x)), ...change.remove].join(BASIS_JOIN);
    const formPath = resolve(FORMS_DIR, "auto", `${String(doc.docId)}.md`);
    const formText = await readFile(formPath, "utf8");
    const fixedForm = formText.replace(`${FORM_BASIS_LINE}${prior}\n`, `${FORM_BASIS_LINE}${basis.join(BASIS_JOIN)}\n`);
    if (fixedForm !== formText) {
      await writeFile(formPath, fixedForm, "utf8");
      formsTouched.push(`src/ontology/forms/auto/${String(doc.docId)}.md`);
    }
    const formsMap = (await load(FORMS_MAP_PATH)).node as { forms: Array<{ formId: string; officialName?: string; size_bytes?: number }> };
    const formEntry = formsMap.forms.find((f) => f.formId === `auto_${String(doc.docId)}`);
    if (formEntry && formEntry.officialName === `${FORM_OFFICIAL_NAME}${prior}`) {
      formEntry.officialName = `${FORM_OFFICIAL_NAME}${basis.join(BASIS_JOIN)}`;
      formEntry.size_bytes = Buffer.byteLength(fixedForm, "utf8");
    }
    for (const iri of change.remove) without((await load(resolve(NODES, "articles", articleFile(iri)))).node, "legalBasisOf", docIri);
    for (const iri of [...change.afterAnnex, ...change.add]) withValue((await load(resolve(NODES, "articles", articleFile(iri)))).node, "legalBasisOf", docIri);
  }

  // 2. 작업지휘자 칸
  for (const target of COMMANDER_FIELD_DOCS) {
    const doc = (await load(resolve(NODES, "documents", target.file))).node;
    const sections = doc.sections as Array<{ title: string; fields: Json[] }>;
    if (sections.some((s) => s.fields.some((f) => f.key === COMMANDER_FIELD_KEY))) continue;
    const extra = sections.find((s) => s.title.startsWith(EXTRA_SECTION_PREFIX));
    if (!extra) throw new Error(`${target.file}: 「${EXTRA_SECTION_PREFIX}」 구획이 없다`);
    extra.fields.unshift({
      key: COMMANDER_FIELD_KEY,
      label: COMMANDER_FIELD_LABEL,
      required: false,
      source: "산업안전보건기준에 관한 규칙 제39조제1항",
      inputGuide: COMMANDER_GUIDE + (target.cargoException ? COMMANDER_GUIDE_CARGO_EXCEPTION : ""),
      examples: [COMMANDER_EXAMPLE],
      checkPoints: [],
    });
    log.push(`${String(doc.docId)}: 작업지휘자 칸 추가`);
  }

  // 4. 제목
  const retitled = (await load(resolve(NODES, "documents", RETITLE.file))).node;
  if (retitled.title !== RETITLE.title) {
    retitled.title = RETITLE.title;
    log.push(`${RETITLE.docId}: 제목 → ${RETITLE.title}`);
  }
  const master = (await load(MASTER_PATH)).node as { documents: Array<{ docId: string; title: string }> };
  const entry = master.documents.find((d) => d.docId === RETITLE.docId);
  if (entry && entry.title !== RETITLE.title) entry.title = RETITLE.title;

  // 틀린 활동–조문 연결
  for (const w of WRONG_REGULATES) {
    const a = without((await load(resolve(NODES, "articles", w.articleFile))).node, "regulates", w.activity);
    const b = without((await load(resolve(NODES, "activities", w.activityFile))).node, "regulatedBy", w.article);
    if (a || b) log.push(`${w.activity}: ${w.article} 연결 제거`);
  }

  // 3. 적용범위 밖 지침
  const activityFiles = new Map<string, string>();
  for (const f of (await readdir(resolve(NODES, "activities"))).filter((x) => x.endsWith(".jsonld"))) {
    const path = resolve(NODES, "activities", f);
    activityFiles.set(String((await load(path)).node["@id"]), path);
  }
  const hazardNodes = new Map<string, Json>();
  for (const f of (await readdir(resolve(NODES, "hazards"))).filter((x) => x.endsWith(".jsonld"))) {
    const text = await readFile(resolve(NODES, "hazards", f), "utf8");
    const node = JSON.parse(text) as Json;
    hazardNodes.set(String(node["@id"]), node);
  }
  const docPaths = (await readdir(resolve(NODES, "documents"))).filter((x) => x.endsWith(".jsonld")).map((f) => resolve(NODES, "documents", f));
  const activityNode = async (iri: string): Promise<Json> => {
    const path = activityFiles.get(iri);
    if (!path) throw new Error(`활동 노드가 없다: ${iri}`);
    return (await load(path)).node;
  };

  for (const entry2 of DETACH) {
    const guideIri = `${GUIDE_PREFIX}${entry2.guide}`;
    const guide = (await load(resolve(NODES, "documents", "guides", `${entry2.guide.toLowerCase()}.jsonld`))).node;
    const detachedHazards = new Set<string>();
    for (const act of entry2.activities) {
      const node = await activityNode(act);
      const a = without(node, "guidedBy", guideIri);
      const b = without(guide, "appliesToActivities", act);
      if (a || b) log.push(`${entry2.guide}: ${act} 와 연결 제거 (${entry2.scope})`);
      for (const h of list(node, "hasHazard")) detachedHazards.add(h);
    }
    // 그 활동의 서류 — 이 지침을 올바르게 잇는 다른 활동이 없으면 뗀다
    const scopeActs = entry2.docActivities ?? entry2.activities;
    for (const path of docPaths) {
      const doc = (await load(path)).node;
      const acts = list(doc, "appliesToActivities");
      if (!list(doc, "guidedBy").includes(guideIri) || !acts.some((a) => scopeActs.includes(a))) continue;
      let viaOther = false;
      for (const a of acts.filter((x) => !scopeActs.includes(x))) if (list(await activityNode(a), "guidedBy").includes(guideIri)) viaOther = true;
      if (!viaOther && without(doc, "guidedBy", guideIri)) log.push(`${entry2.guide}: 서류 ${String(doc.docId)} 에서 제거`);
    }
    // 활동에서 물려받은 위험요소·대책 — 남은 활동이나 위험요소 노드가 직접 받치지 않는 것은 함께 뗀다
    const kept = new Set<string>();
    for (const act of list(guide, "appliesToActivities")) for (const h of list(await activityNode(act), "hasHazard")) kept.add(h);
    for (const [hid, h] of hazardNodes) if ([...list(h, "guidedBy"), ...list(h, "supportedByGuide")].includes(guideIri)) kept.add(hid);
    const caused = list(guide, "causedBy");
    const dropped = caused.filter((h) => detachedHazards.has(h) && !kept.has(h));
    if (dropped.length > 0) {
      const remaining = caused.filter((h) => !dropped.includes(h));
      setList(guide, "causedBy", remaining);
      const fromDropped = new Set(dropped.flatMap((h) => list(hazardNodes.get(h) ?? {}, "mitigatedBy")));
      const fromRemaining = new Set(remaining.flatMap((h) => list(hazardNodes.get(h) ?? {}, "mitigatedBy")));
      const controls = list(guide, "mitigatedBy");
      setList(guide, "mitigatedBy", controls.filter((c) => !fromDropped.has(c) || fromRemaining.has(c)));
      log.push(`${entry2.guide}: 물려받은 위험요소 ${dropped.length}개·대책 ${controls.length - list(guide, "mitigatedBy").length}개 제거`);
    }
  }

  const written = [...(await flush()), ...formsTouched];

  // 검토 안 한 연결 목록 — 검토해서 뺀 연결은 목록에서도 뺀다 (손으로 맞춘 줄 모양을 지키려고 글로 고친다)
  let unreviewed = await readFile(UNREVIEWED_PATH, "utf8");
  for (const w of WRONG_REGULATES) {
    const line = `    "${w.article}|${w.activity}",\n`;
    if (unreviewed.includes(line)) {
      unreviewed = unreviewed.replace(line, "");
      written.push(UNREVIEWED_PATH.slice(ROOT.length + 1));
    }
  }
  await writeFile(UNREVIEWED_PATH, unreviewed, "utf8");

  for (const l of log) console.log(`· ${l}`);
  console.log(`\n고친 파일 ${written.length}개`);
  for (const w of written) console.log(`  ${w}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
