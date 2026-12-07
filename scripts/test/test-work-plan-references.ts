#!/usr/bin/env tsx
/**
 * test-work-plan-references.ts — 작업계획서 초안이 싣는 근거(조문·KOSHA Guide)가 그 서류에 맞는가
 *
 *   1. 차량계 작업계획서의 근거 조문 — 제2편 제1장(기계·기구 및 그 밖의 설비에 의한 위험예방)의 조문은
 *      그 기계의 절에서 기계 종류를 가리지 않는 관의 것만 든다(다른 기계의 조문을 들지 않는다)
 *      — 관에 속한 조문 목록은 그래프의 법령 구조 노드(법제처 원문)에서 읽는다
 *   2. 제39조제1항이 이름으로 든 호의 작업계획서는 제39조를 근거로 들고 작업지휘자 칸이 있다
 *      — 호 목록은 제39조 노드의 원문에서 읽는다
 *   3. 지침 본문의 적용범위가 그 작업 밖인 KOSHA Guide 는 그 활동과 그 활동의 서류에 연결돼 있지 않다
 *      — 적용범위 문장이 지침 본문에 있는지부터 확인한다(근거 없는 제외 방지)
 *   4. 초안: 법령 근거 구획에 강조 기호(**)가 남지 않고, 문서번호를 받지 못하면 번호를 지어내지 않으며,
 *      받은 문서번호는 그대로 싣고, 제목이 양식 이름과 같다
 *
 * 사용: tsx scripts/test/test-work-plan-references.ts   (그래프 로더가 build/ 를 먼저 읽으므로 npm run build 뒤에)
 */
import "./isolated-storage.js"; // 저장 폴더를 임시 폴더로 — 사용자 문서 폴더에 파일을 남기지 않는다
import { readFile, readdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { generateSafetyDocumentTool } from "../../src/tools/generate-safety-document.js";
import { getKoshaGuideMd } from "../../src/lib/kosha-guides-loader.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const NODES = resolve(ROOT, "src", "ontology", "graph", "nodes");
const FORMS_AUTO = resolve(ROOT, "src", "ontology", "forms", "auto");
/** 기계·기구 및 그 밖의 설비에 의한 위험예방 — 기계마다 절·관이 나뉘는 장 */
const MACHINE_CHAPTER = "chapter:기준규칙:2편1장";
/** 차량계 작업계획서 — 별표 4 의 호와, 그 기계의 절에서 기계 종류를 가리지 않는 관 */
const VEHICLE_PLANS = [
  { annex: "annex:기준규칙:별표4-2호", section: "기준규칙-2편1장10절1관", label: "차량계 하역운반기계등 — 제10절 제1관 총칙" },
  { annex: "annex:기준규칙:별표4-3호", section: "기준규칙-2편1장12절1관", label: "차량계 건설기계 — 제12절 제1관" },
];
const COMMANDER_ARTICLE = "art:기준규칙:39";
const COMMANDER_WORD = "작업지휘자";
/**
 * 적용범위가 그 작업 밖인 지침 — scope 는 지침 본문의 적용범위 문장 일부(원문 그대로), activities 는 연결하지 않는 활동.
 * 병·의원, 건강진단 검사, 탱크로리·탱크차량 화학물질 하역, 항만, 해상 운송, 손에 전달되는 진동은 건설현장 차량계 작업이 아니다.
 */
const OUT_OF_SCOPE_GUIDES = [
  { guide: "E-M-3-2025", scope: "병ㆍ의원 종사 근로자에 대하여 적용한다", activities: ["activity:vehicle_construction"] },
  { guide: "E-M-6-2026", scope: "근로자 건강진단 중 유기화합물에 대한 생물학적 노출평가", activities: ["activity:vehicle_construction"] },
  { guide: "E-M-7-2026", scope: "근로자 건강진단 중 유기화합물에 대한 생물학적 노출평가", activities: ["activity:vehicle_construction"] },
  { guide: "E-M-8-2026", scope: "생물학적 노출지표물질 검사를 위한 생체 시료의 채취", activities: ["activity:vehicle_construction"] },
  { guide: "H-77-2012", scope: "손에 전달되는 주기적인 진동", activities: ["activity:vehicle_construction"] },
  { guide: "H-177-2015", scope: "국소 진동 공구를 취급하는 작업자에게 적용한다", activities: ["activity:vehicle_construction"] },
  { guide: "D-55-2016", scope: "액상 화학물질을 탱크로리에서 저장탱크로 하역", activities: ["activity:vehicle_cargo"] },
  { guide: "D-57-2016", scope: "가스상 급성 독성물질을 탱크차량으로 하역 및 출하하는 장소", activities: ["activity:vehicle_cargo", "activity:electric_work_50v_plus"] },
  { guide: "A-G-18-2026", scope: "항만 내 부두 및 선박에서의 화물 하역 및 운반작업", activities: ["activity:vehicle_cargo"] },
  { guide: "G-40-2012", scope: "해상 운송하는 화물의 포장, 운송 및 선적", activities: ["activity:road_pavement", "activity:heavy_lifting"] },
];
/** 초안 시험에 쓰는 서류와 가상 현장 */
const DRAFT_DOCS = ["work_plan_vehicle_cargo", "work_plan_vehicle_construction"];
const SITE = "샘플건설 가상 현장";
const COMPILE_DATE = "2026-04-02";
const GIVEN_NUMBER = "현장-작계-0007";
const LEGAL_HEADING = "## 법령 근거";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed += 1;
}
const flat = (s: string): string => s.replace(/\s+/g, "");

interface Field { key: string; label: string }
interface DocNode { "@id": string; docId: string; title: string; legalBasis?: string[]; guidedBy?: string[]; appliesToActivities?: string[]; sections: { title: string; fields: Field[] }[] }
interface LinkNode { "@id": string; guidedBy?: string[]; appliesToActivities?: string[]; partOf?: string; hasArticle?: string[]; description?: string }

async function readNode<T>(...path: string[]): Promise<T> {
  return JSON.parse(await readFile(resolve(NODES, ...path), "utf8")) as T;
}
async function readAll<T>(dir: string): Promise<T[]> {
  const out: T[] = [];
  for (const f of (await readdir(resolve(NODES, dir))).filter((x) => x.endsWith(".jsonld"))) out.push(await readNode<T>(dir, f));
  return out;
}
async function draftText(docId: string, draft: Record<string, unknown>): Promise<string> {
  const out = await generateSafetyDocumentTool.handler({ docId, draft, useProfile: false });
  return out.content.map((c) => ("text" in c ? c.text : "")).join("\n");
}
/** 본문에서 "## 제목" 구획 하나(다음 "## " 앞까지) */
function sectionOf(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) return "";
  const next = text.indexOf("\n## ", start + heading.length);
  return text.slice(start, next < 0 ? undefined : next);
}

async function main(): Promise<void> {
  const docs = await readAll<DocNode>("documents");
  const plans = docs.filter((d) => d.docId.startsWith("work_plan_"));
  const articles = await readAll<LinkNode>("articles");
  const machineArticles = new Set(articles.filter((a) => a.partOf === MACHINE_CHAPTER).map((a) => a["@id"]));
  check("기계 장(제2편 제1장)에 속한 조문을 그래프에서 읽는다", machineArticles.size > 0, `${machineArticles.size}개`);

  // 1. 차량계 작업계획서의 근거 조문
  for (const plan of VEHICLE_PLANS) {
    const own = new Set((await readNode<LinkNode>("chapters", `${plan.section}.jsonld`)).hasArticle ?? []);
    const forms = plans.filter((d) => (d.legalBasis ?? []).includes(plan.annex));
    check(`${plan.label}: 그 호를 근거로 드는 작업계획서가 있다`, forms.length > 0 && own.size > 0, `${forms.length}종 · 관의 조문 ${own.size}개`);
    for (const d of forms) {
      const cited = (d.legalBasis ?? []).filter((x) => machineArticles.has(x));
      const others = cited.filter((x) => !own.has(x));
      check(`${d.docId}: 기계 장의 조문은 그 기계의 관에서만 든다(그 관의 조문이 하나 이상)`, others.length === 0 && cited.length > 0, others.length ? `다른 기계의 조문: ${others.join(" · ")}` : cited.join(" · "));
    }
  }

  // 2. 작업지휘자를 지정하는 작업계획서
  const commander = await readNode<LinkNode>("articles", "기준규칙-§39.jsonld");
  const named = (commander.description ?? "").match(/제38조제1항((?:제\d+호[ㆍ·,\s및]*)+)의 작업계획서를 작성한 경우 작업지휘자를 지정/)?.[1] ?? "";
  const items = [...named.matchAll(/제(\d+)호/g)].map((m) => Number(m[1]));
  check("제39조제1항이 든 호를 원문에서 읽는다", items.length > 0, items.map((n) => `제${n}호`).join("·"));
  let commanderForms = 0;
  for (const no of items) {
    for (const d of plans.filter((x) => (x.legalBasis ?? []).includes(`annex:기준규칙:별표4-${no}호`))) {
      commanderForms += 1;
      const cites = (d.legalBasis ?? []).includes(COMMANDER_ARTICLE);
      const field = d.sections.flatMap((s) => s.fields).find((f) => f.label.includes(COMMANDER_WORD));
      check(`${d.docId}: 별표 4 제${no}호 — 제39조를 근거로 들고 작업지휘자 칸이 있다`, cites && field !== undefined, `${cites ? "" : "제39조 없음 "}${field ? field.label : "칸 없음"}`);
    }
  }
  check("작업지휘자를 지정하는 작업계획서 양식이 있다", commanderForms > 0, `${commanderForms}종`);

  // 3. 적용범위가 그 작업 밖인 지침
  const activities = new Map((await readAll<LinkNode>("activities")).map((a) => [a["@id"], a]));
  for (const entry of OUT_OF_SCOPE_GUIDES) {
    const iri = `doc:kosha_guide/${entry.guide}`;
    const body = (await getKoshaGuideMd(entry.guide))?.body ?? "";
    check(`${entry.guide}: 적용범위 문장이 지침 본문에 있다`, flat(body).includes(flat(entry.scope)), entry.scope);
    const guideNode = await readNode<LinkNode>("documents", "guides", `${entry.guide.toLowerCase()}.jsonld`);
    const linked: string[] = [];
    for (const act of entry.activities) {
      const node = activities.get(act);
      if (!node) { linked.push(`${act}(활동 노드 없음)`); continue; }
      if ((node.guidedBy ?? []).includes(iri)) linked.push(`${act} → 지침`);
      if ((guideNode.appliesToActivities ?? []).includes(act)) linked.push(`지침 → ${act}`);
      // 그 활동의 서류 — 이 지침을 올바르게 잇는 다른 활동이 없는데 싣고 있으면 잘못 물려받은 것
      for (const d of docs.filter((x) => (x.appliesToActivities ?? []).includes(act) && (x.guidedBy ?? []).includes(iri))) {
        const viaOther = (d.appliesToActivities ?? []).some((a) => !entry.activities.includes(a) && (activities.get(a)?.guidedBy ?? []).includes(iri));
        if (!viaOther) linked.push(`${d.docId} → 지침`);
      }
    }
    check(`${entry.guide}: 적용범위 밖 활동·서류에 연결돼 있지 않다`, linked.length === 0, [...new Set(linked)].join(" / "));
  }

  // 4. 초안
  for (const docId of DRAFT_DOCS) {
    const node = docs.find((d) => d.docId === docId);
    const text = await draftText(docId, { siteName: SITE, compileDate: COMPILE_DATE });
    const legal = sectionOf(text, LEGAL_HEADING);
    check(`${docId} 초안: 법령 근거 구획에 발췌가 있고 강조 기호가 없다`, legal.includes("```") && !legal.includes("**"), legal.includes("**") ? legal.slice(legal.indexOf("**"), legal.indexOf("**") + 40).replace(/\n/g, " ") : "");
    const numberRow = text.split("\n").find((l) => l.startsWith("| 문서번호")) ?? "";
    check(`${docId} 초안: 문서번호를 받지 못하면 번호를 지어내지 않는다`, numberRow !== "" && !/\d{3,}/.test(numberRow), numberRow);
    const numbered = await draftText(docId, { siteName: SITE, compileDate: COMPILE_DATE, documentNumber: GIVEN_NUMBER });
    check(`${docId} 초안: 받은 문서번호는 그대로 싣는다`, numbered.includes(`| 문서번호 | ${GIVEN_NUMBER} |`));
    const formTitle = (await readFile(resolve(FORMS_AUTO, `${docId}.md`), "utf8")).split("\n")[0].replace(/^#\s*/, "").trim();
    check(`${docId} 초안: 제목이 양식 이름과 같다`, node !== undefined && formTitle !== "" && text.includes(`# ${formTitle}\n`) && node.title === formTitle, `서류 「${node?.title}」 · 양식 「${formTitle}」`);
  }

  console.log(failed ? `\n❌ ${failed}개 실패` : "\n✅ 전체 통과");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
