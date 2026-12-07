#!/usr/bin/env tsx
/**
 * test-work-plan-measures.ts — 차량계 작업계획서 초안이 그 장비로 일할 때 지켜야 할 법정 조치를 싣는가
 *
 *   1. 조건 — 네 조건(차량계 하역운반기계·지게차·차량계 건설기계·굴착기)이 정한 조문의 조치를 가지고,
 *      조치 문장이 그 조문 원문에 그대로 있다
 *   2. 서류 연결 — 두 서류가 조건에 이어져 있다(늘 싣는 조건 / 장비 이름이 있을 때만 싣는 조건)
 *   3. 초안 — 작업명이 없어도 한글 파일과 본문에 조건 조치와 근거 조문이 실린다
 *      (작업계획서 작성 의무 조문은 서류 자체가 이행이라 조치 줄로 싣지 않는다)
 *   4. 장비 이름 — 입력에 장비 이름이 없으면 그 장비의 조치가 없고, 있으면 있다
 *   5. 대책 표 — 조건 조치가 실린 서류에는 재해유형에서 끌어온 대책 표가 없다
 *   6. 다른 서류 — 조건에 이어지지 않은 작업계획서는 그대로다
 *
 * 사용: tsx scripts/test/test-work-plan-measures.ts   (그래프 로더가 build/ 를 먼저 읽으므로 npm run build 뒤에)
 */
import "./isolated-storage.js"; // 저장 폴더를 임시 폴더로 — 사용자 문서 폴더에 파일을 남기지 않는다
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { generateSafetyDocumentTool } from "../../src/tools/generate-safety-document.js";
import { unzip } from "../../src/lib/zip.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const NODES = resolve(__dirname, "..", "..", "src", "ontology", "graph", "nodes");
const SITE = "샘플건설 가상 현장";
const COMPILE_DATE = "2026-04-02";
const MEASURES_HEADING = "작업 조건별 지켜야 할 조치";
const CONDITION_HEADING = "작업 조건 — ";
const CONTROL_HEADING = "권장 안전대책";
const CONTROL_HEADER_CELL = "우선순위";
const LAW_MARK = "[법령]";
/** 작업계획서 작성 의무 조문 — 서류 자체가 이행이다 */
const PLAN_DUTY_ARTICLE = "38";
const ARTICLE_PREFIX = "art:기준규칙:";
/** 조건마다 조치의 근거로 있어야 하는 안전보건규칙 조문 */
const CONDITIONS = [
  { file: "cargo_vehicle.jsonld", title: "차량계 하역운반기계 사용", articles: ["38", "39", "40", "98", "99", "171", "172", "173", "174", "175", "176", "177", "178"] },
  { file: "forklift.jsonld", title: "지게차 사용", articles: ["178", "179", "180", "181", "182", "183"] },
  { file: "construction_vehicle.jsonld", title: "차량계 건설기계 사용", articles: ["38", "40", "98", "99", "197", "198", "199", "200", "201", "202", "203", "204", "205", "206"] },
  { file: "excavator.jsonld", title: "굴착기 사용", articles: ["221의2", "221의3", "221의4", "221의5"] },
];
/** 서류 — 늘 싣는 조건, 장비 이름이 있을 때만 싣는 조건, 그 장비 이름, 조치 줄에 있어야 하는 말 */
const PLANS = [
  {
    docId: "work_plan_vehicle_cargo",
    file: "work-plan-vehicle-cargo.jsonld",
    always: { iri: "workcond:cargo_vehicle", title: "차량계 하역운반기계 사용", phrase: "유도자", article: "171" },
    named: { iri: "workcond:forklift", title: "지게차 사용", machine: "지게차 2.5톤 1대", phrase: "헤드가드", article: "180" },
  },
  {
    docId: "work_plan_vehicle_construction",
    file: "work-plan-vehicle-construction.jsonld",
    always: { iri: "workcond:construction_vehicle", title: "차량계 건설기계 사용", phrase: "낙하물 보호구조", article: "198" },
    named: { iri: "workcond:excavator", title: "굴착기 사용", machine: "굴착기 0.7㎥ 1대", phrase: "후방영상표시장치", article: "221의2" },
  },
];
/** 조건에 이어지지 않은 작업계획서 */
const OTHER_PLAN = "work_plan_excavation";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed += 1;
}

const unescapeXml = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const textOf = (xml: string): string => [...xml.matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map((m) => unescapeXml(m[1])).join("");
/** 한글 파일 본문(section0.xml)의 글 — 문단마다 한 줄(표의 칸도 문단이다) */
function linesOf(section: string): string[] {
  return [...section.matchAll(/<hp:p\b[\s\S]*?<\/hp:p>/g)].map((p) => textOf(p[0])).filter((l) => l !== "");
}
async function hwpxLines(docId: string, draft: Record<string, unknown>): Promise<string[]> {
  const out = await generateSafetyDocumentTool.handler({ docId, draft: { siteName: SITE, compileDate: COMPILE_DATE, ...draft }, useProfile: false, format: "hwpx" });
  const path = (out.structuredContent as { hwpxPath?: string }).hwpxPath ?? "";
  return path ? linesOf(unzip(readFileSync(path)).get("Contents/section0.xml")?.toString("utf8") ?? "") : [];
}
async function markdownLines(docId: string, draft: Record<string, unknown>): Promise<string[]> {
  const out = await generateSafetyDocumentTool.handler({ docId, draft: { siteName: SITE, compileDate: COMPILE_DATE, ...draft }, useProfile: false, format: "md" });
  return (out.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n").split("\n");
}
async function nodeOf(...path: string[]): Promise<Record<string, any> | null> {
  try {
    return JSON.parse(await readFile(resolve(NODES, ...path), "utf8"));
  } catch {
    return null;
  }
}
const squash = (s: string): string => s.replace(/<[^>]+>/g, "").replace(/\s+/g, "");
/** 조치 줄의 근거 표기에 그 조문이 있는가 — 본문은 "§171", 한글 파일은 "제171조"(가지 조문은 "제221조의2") */
function citesArticle(line: string, article: string): boolean {
  const basis = line.trimEnd().split(" — ").pop() ?? "";
  const [no, branch] = article.split("의");
  return new RegExp(`(?:§${article}|제${no}조${branch ? `의${branch}` : ""})(?![0-9의])`).test(basis);
}

async function main(): Promise<void> {
  // 1. 조건
  for (const cond of CONDITIONS) {
    const node = await nodeOf("conditions", cond.file);
    check(`조건 「${cond.title}」이 있다`, node?.title === cond.title, node?.title ?? "없음");
    const rules: Array<{ requirement: string; basisArticle?: string }> = node?.conditionRules ?? [];
    const have = new Set(rules.map((r) => (r.basisArticle ?? "").replace(ARTICLE_PREFIX, "")));
    const missing = cond.articles.filter((a) => !have.has(a));
    check(`「${cond.title}」: 정한 조문의 조치가 모두 있다`, rules.length > 0 && missing.length === 0, `조치 ${rules.length}건${missing.length ? ` · 없음: 제${missing.join("·")}조` : ""}`);
    const notInSource: string[] = [];
    for (const r of rules) {
      const no = (r.basisArticle ?? "").replace(ARTICLE_PREFIX, "");
      const source = squash(String((await nodeOf("articles", `기준규칙-§${no}.jsonld`))?.description ?? ""));
      // 머리 문장과 호를 " … " 로 이은 조치는 조각마다 원문에 있어야 한다
      if (!source || r.requirement.split(" … ").some((part) => !source.includes(squash(part)))) notInSource.push(`제${no}조`);
    }
    check(`「${cond.title}」: 조치 문장이 그 조문 원문에 그대로 있다`, rules.length > 0 && notInSource.length === 0, notInSource.join(" / "));
  }

  for (const plan of PLANS) {
    // 2. 서류 연결
    const node = await nodeOf("documents", plan.file);
    check(`${plan.docId}: 늘 싣는 조건에 이어져 있다`, (node?.usesCondition ?? []).includes(plan.always.iri), JSON.stringify(node?.usesCondition ?? []));
    check(`${plan.docId}: 장비 이름이 있을 때 싣는 조건에 이어져 있다`, (node?.usesConditionWhenNamed ?? []).includes(plan.named.iri), JSON.stringify(node?.usesConditionWhenNamed ?? []));

    // 3. 초안 — 작업명·장비 이름 없이
    for (const [kind, lines] of [["한글 파일", await hwpxLines(plan.docId, {})], ["본문", await markdownLines(plan.docId, {})]] as const) {
      const label = `${plan.docId} ${kind}`;
      const law = lines.filter((l) => l.includes(LAW_MARK));
      check(`${label}: 조건 조치 구획이 있다`, lines.some((l) => l.includes(MEASURES_HEADING)) && lines.some((l) => l.includes(`${CONDITION_HEADING}${plan.always.title}`)));
      check(`${label}: 조치 줄에 조문 원문과 근거가 있다`, law.some((l) => l.includes(plan.always.phrase) && citesArticle(l, plan.always.article)), `조치 ${law.length}줄`);
      const duty = law.filter((l) => citesArticle(l, PLAN_DUTY_ARTICLE));
      check(`${label}: 작업계획서 작성 의무 조문은 조치 줄로 싣지 않는다`, law.length > 0 && duty.length === 0, duty.join(" / ").slice(0, 80));
      // 4. 장비 이름이 없으면 그 장비의 조치가 없다
      check(`${label}: 장비 이름이 없으면 「${plan.named.title}」 조치가 없다`, !lines.some((l) => l.includes(`${CONDITION_HEADING}${plan.named.title}`)));
      // 5. 대책 표
      check(`${label}: 재해유형에서 끌어온 대책 표가 없다`, !lines.some((l) => l.includes(CONTROL_HEADING) || l.trim() === CONTROL_HEADER_CELL || l.startsWith(`| ${CONTROL_HEADER_CELL} |`)));
    }

    // 4. 장비 이름이 있으면 그 장비의 조치가 있다
    for (const [kind, lines] of [
      ["한글 파일", await hwpxLines(plan.docId, { machineList: plan.named.machine })],
      ["본문", await markdownLines(plan.docId, { machineList: plan.named.machine })],
    ] as const) {
      const law = lines.filter((l) => l.includes(LAW_MARK));
      check(`${plan.docId} ${kind}: 장비 이름(${plan.named.machine})이 있으면 「${plan.named.title}」 조치가 있다`, lines.some((l) => l.includes(`${CONDITION_HEADING}${plan.named.title}`)) && law.some((l) => l.includes(plan.named.phrase) && citesArticle(l, plan.named.article)));
      const headings = lines.filter((l) => l.includes(`${CONDITION_HEADING}${plan.always.title}`));
      check(`${plan.docId} ${kind}: 같은 조건을 두 번 싣지 않는다`, headings.length === 1, `${headings.length}번`);
    }
  }

  // 6. 다른 서류
  const other = await markdownLines(OTHER_PLAN, {});
  check(`${OTHER_PLAN}: 조건에 이어지지 않은 서류는 조건 조치 구획이 없다`, other.length > 0 && !other.some((l) => l.includes(MEASURES_HEADING)));
  check(`${OTHER_PLAN}: 조건에 이어지지 않은 서류는 대책 표가 그대로 있다`, other.some((l) => l.includes(CONTROL_HEADING)) && other.some((l) => l.startsWith(`| ${CONTROL_HEADER_CELL} |`)));

  console.log(failed ? `\n❌ ${failed}개 실패` : "\n✅ 전체 통과");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
