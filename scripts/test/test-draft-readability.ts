#!/usr/bin/env tsx
/**
 * test-draft-readability.ts — 서류 초안(한글 파일)을 현장에서 읽고 채울 수 있는가
 *
 *   1. 칸 폭 — 2열 표의 둘째 열에 빈칸(적을 자리)이 있으면 둘째 열이 첫째 열보다 좁지 않다
 *   2. 낱말 — 표 제목·머리에 시스템 낱말·영문 단계 이름이 없다(바꾼 낱말이 실제로 실려 있는지도 본다).
 *      대책 표의 머리는 그 표를 싣는 서류에서 본다(차량계 두 작업계획서는 대책 표 대신 조문 조치를 싣는다)
 *   3. 구획 — 법정 항목 구획이 1번부터 시작하고, 제목에 출처가 한 번만 있고, 낱말이 겹치지 않는다
 *   4. 작업지휘자 칸 — 「선택」 구획이 아니라 법정 항목 구획에 있다 (제39조제1항이 든 호의 서류)
 *   5. 법령 발췌 — 줄 경계에서 잘리고(번호만 남은 줄이 없다) 「이하 생략」으로 끝난다
 *   6. 위험 요소 — 차량계 두 작업계획서가 별표 4 의 그 호가 든 위험을 싣고, 그 작업과 무관한 재해유형을 싣지 않는다
 *      — 별표 4 의 문장은 그래프의 별표 노드(법제처 원문)에서 읽는다
 *   7. 처벌 줄 — 조문이 어느 법의 것인지 말한다
 *   8. 별표 4 작업계획서 전체 — 항목 구획 제목이 「작업계획서 내용」이고, 「선택」 구획에 작업지휘자 칸이 없다
 *
 * 사용: tsx scripts/test/test-draft-readability.ts   (그래프 로더가 build/ 를 먼저 읽으므로 npm run build 뒤에)
 */
import "./isolated-storage.js"; // 저장 폴더를 임시 폴더로 — 사용자 문서 폴더에 파일을 남기지 않는다
import { readFileSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { generateSafetyDocumentTool } from "../../src/tools/generate-safety-document.js";
import { unzip } from "../../src/lib/zip.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const NODES = resolve(__dirname, "..", "..", "src", "ontology", "graph", "nodes");
const SITE = "샘플건설 가상 현장";
const COMPILE_DATE = "2026-04-02";
/** 표 제목·머리에 쓰지 않는 낱말 (칸 하나의 글이 이 낱말과 같거나, 영문 단계 이름을 품으면 실패) */
const SYSTEM_CELLS = ["문서 메타", "카테고리", "위계", "매핑", "위험 분류"];
const ENGLISH_TIERS = ["Elimination", "Substitution", "Engineering", "Administrative", "PPE"];
/** 바꾼 낱말 — 실제로 실려 있어야 한다(표가 통째로 빠져서 통과하는 일을 막는다) */
const SITE_CELLS = ["문서 정보", "위험 요소", "구분"];
/** 대책 표를 싣는 서류와 그 표의 머리 */
const CONTROL_TABLE_PLAN = "work_plan_excavation";
const CONTROL_CELLS = ["우선순위", "대책", "비고"];
const ITEMS_TITLE = "작업계획서 내용";
/** 법정 항목 구획의 제목 줄 — "N. 작업계획서 내용 (출처)" (같은 말로 시작하는 칸 이름과 가린다) */
const ITEMS_HEADING = /^\d+\.\s작업계획서 내용\s\(/;
const OPTIONAL_TITLE = "현장 추가 항목";
const COMMANDER_LABEL = "작업지휘자";
/** 구획의 출처가 별표 4 의 호인 서류 = 별표 4 작업계획서 */
const ANNEX_SOURCE = /별표 4 제\d+호/;
/** 차량계 작업계획서 — 별표 4 의 호, 그 호의 문장에 있어야 하는 낱말과 그 낱말의 재해유형, 접촉 방지 조문 */
const VEHICLE_PLANS = [
  {
    docId: "work_plan_vehicle_cargo",
    file: "work-plan-vehicle-cargo.jsonld",
    annex: "기준규칙-별표4-2호.jsonld",
    annexLabel: "별표 4 제2호",
    named: [
      { word: "추락", hazard: "hazard:fall_from_height" },
      { word: "낙하", hazard: "hazard:fall_object" },
      { word: "전도", hazard: "hazard:struck_by_overturn" },
      { word: "협착", hazard: "hazard:machine_entanglement" },
      { word: "붕괴", hazard: "hazard:cave_in" },
    ],
    contact: { article: "기준규칙-§172.jsonld", word: "접촉", hazard: "hazard:struck_by" },
    commander: true,
  },
  {
    docId: "work_plan_vehicle_construction",
    file: "work-plan-vehicle-construction.jsonld",
    annex: "기준규칙-별표4-3호.jsonld",
    annexLabel: "별표 4 제3호",
    named: [
      { word: "굴러 떨어짐", hazard: "hazard:struck_by_overturn" },
      { word: "붕괴", hazard: "hazard:cave_in" },
    ],
    contact: { article: "기준규칙-§200.jsonld", word: "접촉", hazard: "hazard:struck_by" },
    commander: false,
  },
];
/** 차량계 작업과 무관한 재해유형 — 이름(crushing)과 달리 내용은 절단·베임·찔림이다 */
const UNRELATED_HAZARD = { iri: "hazard:crushing", label: "절단·베임·찔림" };

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed += 1;
}

interface Cell { text: string; width: number }
interface Table { columns: number; rows: Cell[][] }
const unescapeXml = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const textOf = (xml: string): string => [...xml.matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map((m) => unescapeXml(m[1])).join("");

/** 한글 파일 본문(section0.xml)의 표 — 칸마다 글과 너비 */
function tablesOf(section: string): Table[] {
  return [...section.matchAll(/<hp:tbl\b[^>]*\bcolCnt="(\d+)"[^>]*>([\s\S]*?)<\/hp:tbl>/g)].map((t) => ({
    columns: Number(t[1]),
    rows: [...t[2].matchAll(/<hp:tr>([\s\S]*?)<\/hp:tr>/g)].map((r) =>
      [...r[1].matchAll(/<hp:tc\b[\s\S]*?<hp:cellSz width="(\d+)"[\s\S]*?<\/hp:tc>/g)].map((c) => ({ text: textOf(c[0]), width: Number(c[1]) })),
    ),
  }));
}
/** 한글 파일 본문의 글 줄(문단마다 한 줄) */
function linesOf(section: string): string[] {
  return [...section.matchAll(/<hp:p\b[\s\S]*?<\/hp:p>/g)].map((p) => textOf(p[0])).filter((l) => l !== "");
}
async function hwpxSection(docId: string): Promise<string> {
  const out = await generateSafetyDocumentTool.handler({ docId, draft: { siteName: SITE, compileDate: COMPILE_DATE }, useProfile: false, format: "hwpx" });
  const path = (out.structuredContent as { hwpxPath?: string }).hwpxPath ?? "";
  return path ? (unzip(readFileSync(path)).get("Contents/section0.xml")?.toString("utf8") ?? "") : "";
}
async function nodeText(...path: string[]): Promise<string> {
  return readFile(resolve(NODES, ...path), "utf8");
}

async function main(): Promise<void> {
  // 8. 별표 4 작업계획서 전체 (서류 노드)
  const annexPlans: Array<{ docId: string; sections: Array<{ title: string; legalSource?: string; fields?: Array<{ label: string }> }> }> = [];
  for (const file of (await readdir(resolve(NODES, "documents"))).filter((f) => f.endsWith(".jsonld"))) {
    const node = JSON.parse(await nodeText("documents", file));
    if ((node.sections ?? []).some((s: { legalSource?: string }) => ANNEX_SOURCE.test(s.legalSource ?? ""))) annexPlans.push(node);
  }
  check("별표 4 작업계획서를 서류 노드에서 읽는다", annexPlans.length >= VEHICLE_PLANS.length, `${annexPlans.length}종`);
  const badTitles = annexPlans.flatMap((d) => d.sections.filter((s) => ANNEX_SOURCE.test(s.legalSource ?? "") && !new RegExp(`^\\d+\\.\\s${ITEMS_TITLE}\\s\\(별표 4 제\\d+호\\)$`).test(s.title)).map((s) => `${d.docId} 「${s.title}」`));
  check("별표 4 작업계획서: 항목 구획 제목이 「작업계획서 내용 (별표 4 제N호)」다", badTitles.length === 0, badTitles.join(" / "));
  const optionalCommander = annexPlans.filter((d) => d.sections.some((s) => s.title.includes(OPTIONAL_TITLE) && (s.fields ?? []).some((f) => f.label.startsWith(COMMANDER_LABEL)))).map((d) => d.docId);
  check("별표 4 작업계획서: 「선택」 구획에 작업지휘자 칸이 없다", optionalCommander.length === 0, optionalCommander.join(" / "));

  // 2. 낱말 — 대책 표의 머리
  const controlSection = await hwpxSection(CONTROL_TABLE_PLAN);
  const controlCells = tablesOf(controlSection).flatMap((t) => t.rows.flat().map((c) => c.text));
  const missingControl = CONTROL_CELLS.filter((w) => !controlCells.some((t) => t.trim() === w));
  check(`${CONTROL_TABLE_PLAN}: 대책 표의 머리가 「${CONTROL_CELLS.join(" | ")}」다`, missingControl.length === 0, `없음: ${missingControl.join(" / ")}`);
  const controlEnglish = [...new Set(controlCells.filter((t) => ENGLISH_TIERS.some((w) => t.includes(w))))];
  check(`${CONTROL_TABLE_PLAN}: 대책 단계 이름에 영문이 없다`, controlCells.length > 0 && controlEnglish.length === 0, controlEnglish.slice(0, 3).join(" / "));

  for (const plan of VEHICLE_PLANS) {
    const section = await hwpxSection(plan.docId);
    const tables = tablesOf(section);
    const lines = linesOf(section);
    const cells = tables.flatMap((t) => t.rows.flat().map((c) => c.text));
    check(`${plan.docId}: 한글 파일에 표와 글이 있다`, tables.length > 0 && lines.length > 0, `표 ${tables.length}개 · 글 ${lines.length}줄`);

    // 1. 칸 폭
    const fillTables = tables.filter((t) => t.columns === 2 && t.rows.slice(1).some((r) => r[1]?.text === ""));
    const narrow = fillTables.filter((t) => t.rows[0][1].width < t.rows[0][0].width).map((t) => `「${t.rows[0][0].text} | ${t.rows[0][1].text}」 ${t.rows[0][0].width}:${t.rows[0][1].width} (${t.rows[1]?.[0].text.slice(0, 16)}…)`);
    check(`${plan.docId}: 적을 자리가 있는 2열 표가 있다`, fillTables.length > 0, `${fillTables.length}개`);
    check(`${plan.docId}: 적을 자리가 있는 열이 첫째 열보다 좁지 않다`, narrow.length === 0, narrow.join(" / "));

    // 2. 낱말
    const system = [...new Set([...lines, ...cells].filter((t) => SYSTEM_CELLS.includes(t.trim())))];
    check(`${plan.docId}: 표 제목·머리에 시스템 낱말이 없다`, system.length === 0, system.join(" / "));
    const english = [...new Set(cells.filter((t) => ENGLISH_TIERS.some((w) => t.includes(w))))];
    check(`${plan.docId}: 대책 단계 이름에 영문이 없다`, english.length === 0, english.slice(0, 3).join(" / "));
    const missing = SITE_CELLS.filter((w) => ![...lines, ...cells].some((t) => t.trim() === w));
    check(`${plan.docId}: 바꾼 낱말이 실려 있다`, missing.length === 0, `없음: ${missing.join(" / ")}`);

    // 3. 구획
    const items = lines.find((l) => ITEMS_HEADING.test(l)) ?? "";
    check(`${plan.docId}: 법정 항목 구획이 1번이다`, /^1\.\s/.test(items), items || lines.filter((l) => l.includes(plan.annexLabel)).join(" / "));
    check(`${plan.docId}: 법정 항목 구획 제목에 출처가 한 번만 있다`, items.split(plan.annexLabel).length - 1 === 1, items);
    const doubled = lines.filter((l) => l.includes("작업 작업계획서"));
    check(`${plan.docId}: 구획 제목에 낱말이 겹치지 않는다`, doubled.length === 0, doubled.join(" / "));

    // 4. 작업지휘자 칸
    if (plan.commander) {
      const optionalAt = lines.findIndex((l) => l.includes(OPTIONAL_TITLE));
      const itemsAt = lines.findIndex((l) => ITEMS_HEADING.test(l));
      const commanderAt = lines.findIndex((l) => l.startsWith(COMMANDER_LABEL));
      check(`${plan.docId}: 작업지휘자 칸이 법정 항목 구획에 있다(「선택」 구획 앞)`, itemsAt >= 0 && optionalAt > itemsAt && commanderAt > itemsAt && commanderAt < optionalAt, `항목 ${itemsAt} · 작업지휘자 ${commanderAt} · 선택 ${optionalAt}`);
    }

    // 5. 법령 발췌
    const dangling = lines.filter((l) => /^[\d①-⑳]+\.?\s*⋯/.test(l.trim()));
    check(`${plan.docId}: 법령 발췌가 번호만 남기고 끊기지 않는다`, dangling.length === 0, dangling.join(" / "));
    const cut = lines.filter((l) => l.includes("⋯"));
    check(`${plan.docId}: 잘린 발췌는 「이하 생략」으로 끝난다`, cut.length > 0 && cut.every((l) => l.trimEnd().endsWith("⋯ (이하 생략)")), cut.filter((l) => !l.trimEnd().endsWith("⋯ (이하 생략)")).map((l) => l.slice(-24)).join(" / "));

    // 6. 위험 요소
    const node = JSON.parse(await nodeText("documents", plan.file)) as { hasHazard?: string[] };
    const annexText = await nodeText("annexes", plan.annex);
    for (const entry of plan.named) {
      check(`${plan.docId}: ${plan.annexLabel} 문장에 「${entry.word}」가 있다`, annexText.replace(/\s+/g, "").includes(entry.word.replace(/\s+/g, "")));
      check(`${plan.docId}: 「${entry.word}」의 재해유형을 싣는다`, (node.hasHazard ?? []).includes(entry.hazard), entry.hazard);
    }
    const contactText = await nodeText("articles", plan.contact.article);
    check(`${plan.docId}: 접촉 방지 조문에 「${plan.contact.word}」이 있다`, contactText.includes(plan.contact.word), plan.contact.article);
    check(`${plan.docId}: 접촉(부딪힘)의 재해유형을 싣는다`, (node.hasHazard ?? []).includes(plan.contact.hazard), plan.contact.hazard);
    check(`${plan.docId}: 그 작업과 무관한 재해유형을 싣지 않는다`, !(node.hasHazard ?? []).includes(UNRELATED_HAZARD.iri) && !cells.includes(UNRELATED_HAZARD.label), UNRELATED_HAZARD.label);

    // 7. 처벌 줄
    const penalty = lines.filter((l) => l.includes("산업안전보건법 제168조"));
    check(`${plan.docId}: 처벌 줄이 어느 법의 조문인지 말한다`, penalty.length > 0 && penalty.every((l) => l.includes("같은 법 제38조")), penalty.join(" / ").slice(0, 90));
  }

  console.log(failed ? `\n❌ ${failed}개 실패` : "\n✅ 전체 통과");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
