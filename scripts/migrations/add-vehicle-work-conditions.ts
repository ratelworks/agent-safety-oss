#!/usr/bin/env tsx
/**
 * add-vehicle-work-conditions.ts — 차량계 장비로 일할 때 지켜야 할 법정 조치를 작업 조건으로 싣는다 (1회성)
 *
 * 무엇을, 왜:
 *   차량계 하역운반기계·차량계 건설기계 작업계획서 초안의 대책 표는 재해유형에서 끌어온 대책 이름뿐이라
 *   현장에서 무엇을 해야 하는지 알 수 없었다. 그 장비로 일할 때의 조치는 안전보건규칙 제2편 제1장
 *   제10절(차량계 하역운반기계등)·제12절(건설기계 등)에 조문으로 있다.
 *   1. 작업 조건 「차량계 하역운반기계 사용」「지게차 사용」「굴착기 사용」을 만들고,
 *      「차량계 건설기계 사용」에 같은 절의 조문을 더한다.
 *      조치 문장은 번들의 조문 노드에서 줄을 그대로 뽑는다(손으로 옮겨 적지 않는다).
 *   2. 두 작업계획서를 조건에 잇는다 — 늘 싣는 조건(usesCondition)과
 *      초안에 그 장비 이름이 있을 때만 싣는 조건(usesConditionWhenNamed).
 *
 * 다시 돌려도 결과가 같다. 돌린 뒤: npm run build && npm run mcp:test:work-plan-measures
 */
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const NODES = resolve(__dirname, "..", "..", "src", "ontology", "graph", "nodes");
const ARTICLE_PREFIX = "art:기준규칙:";
const CONDITION_AXIS = "장비·작업방식";
const CREATED_AT = "2026-12-08";
const META_NOTE =
  "조치 문장은 법령·KOSHA Guide 원문 줄을 그대로 옮겼다(머리 문장과 호를 함께 쓸 때는 ' … ' 로 이음). threshold 는 그 문장 안의 기준값 구절. appliesToActivity·appliesTo 는 조문이 그 작업·공종을 가리키는 경우에만 적었고, 없으면 작업 종류와 무관하게 적용되는 조치다.";
/** 항 번호 글자 */
const PARAGRAPH_MARKS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];
const ITEM_LINE = /^(\d+)\.\s+(.*)$/;
const DELETED_ITEM = /^삭제/;
const JOINER = " … ";

/** 조치 하나 — 조문, 항(없으면 조 전체가 한 문장), 호(all = 지워지지 않은 호 전부, 숫자 = 그 호만, 없으면 머리 문장만) */
interface RuleSpec {
  article: string;
  paragraph?: number;
  items?: "all" | number[];
}
interface ConditionSpec {
  file: string;
  id: string;
  title: string;
  altLabel: string[];
  description: string;
  rules: RuleSpec[];
}

const CONDITIONS: ConditionSpec[] = [
  {
    file: "cargo_vehicle.jsonld",
    id: "workcond:cargo_vehicle",
    title: "차량계 하역운반기계 사용",
    altLabel: ["차량계 하역운반기계", "하역운반기계", "지게차", "구내운반차", "화물자동차"],
    description: "지게차·구내운반차·화물자동차 등 차량계 하역운반기계로 화물을 싣고 내리거나 옮기는 작업.",
    rules: [
      { article: "38", paragraph: 1, items: [2] },
      { article: "39", paragraph: 1 },
      { article: "171" },
      { article: "172", paragraph: 1 },
      { article: "40", paragraph: 1, items: [2] },
      { article: "98", paragraph: 1 },
      { article: "99", paragraph: 1, items: "all" },
      { article: "173", paragraph: 1, items: "all" },
      { article: "173", paragraph: 2 },
      { article: "174", items: "all" },
      { article: "175" },
      { article: "176", items: "all" },
      { article: "177", items: "all" },
      { article: "178", paragraph: 2 },
    ],
  },
  {
    file: "forklift.jsonld",
    id: "workcond:forklift",
    title: "지게차 사용",
    altLabel: ["지게차"],
    description: "지게차로 화물을 싣고 내리거나 옮기는 작업.",
    rules: [
      { article: "178", paragraph: 1 },
      { article: "179", paragraph: 1 },
      { article: "179", paragraph: 2 },
      { article: "180", items: "all" },
      { article: "181" },
      { article: "182", items: "all" },
      { article: "183", paragraph: 1 },
    ],
  },
  {
    file: "construction_vehicle.jsonld",
    id: "workcond:construction_vehicle",
    title: "차량계 건설기계 사용",
    altLabel: ["굴착·운반 중장비", "중장비", "건설기계", "굴착기", "굴삭기"],
    description: "굴착기·로더 등 차량계 건설기계로 굴착·운반하는 작업.",
    rules: [
      { article: "38", paragraph: 1, items: [3] },
      { article: "199" },
      { article: "200", paragraph: 1 },
      { article: "40", paragraph: 1, items: [3] },
      { article: "98", paragraph: 1 },
      { article: "99", paragraph: 1, items: "all" },
      { article: "197" },
      { article: "198" },
      { article: "201", items: "all" },
      { article: "202" },
      { article: "203" },
      { article: "204" },
      { article: "205" },
      { article: "206", items: "all" },
    ],
  },
  {
    file: "excavator.jsonld",
    id: "workcond:excavator",
    title: "굴착기 사용",
    altLabel: ["굴착기", "굴삭기"],
    description: "굴착기로 굴착하거나 굴착기에 작업장치를 달아 쓰는 작업.",
    rules: [
      { article: "221의2", paragraph: 1 },
      { article: "221의2", paragraph: 2 },
      { article: "221의3", paragraph: 1 },
      { article: "221의4" },
      { article: "221의5", paragraph: 1, items: "all" },
      { article: "221의5", paragraph: 2, items: "all" },
    ],
  },
];

/** 서류 → 늘 싣는 조건 / 초안에 그 장비 이름이 있을 때만 싣는 조건 */
const DOCUMENT_LINKS: Record<string, { usesCondition: string[]; usesConditionWhenNamed: string[] }> = {
  "work-plan-vehicle-cargo.jsonld": { usesCondition: ["workcond:cargo_vehicle"], usesConditionWhenNamed: ["workcond:forklift"] },
  "work-plan-vehicle-construction.jsonld": { usesCondition: ["workcond:construction_vehicle"], usesConditionWhenNamed: ["workcond:excavator"] },
};

interface RuleNode {
  requirement: string;
  basisArticle: string;
  paragraph?: number;
  item?: number;
  legalWeight: string;
}

async function readJson(path: string): Promise<Record<string, any>> {
  return JSON.parse(await readFile(path, "utf8"));
}

/** 조문 노드의 본문 줄 — 굵은 제목 줄("**제N조 (…)**")과 빈 줄은 뺀다 */
async function articleLines(article: string): Promise<string[]> {
  const node = await readJson(resolve(NODES, "articles", `기준규칙-§${article}.jsonld`));
  return String(node.description ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("**"));
}

/** 조치 문장 — 머리 문장(그 항의 줄, 항이 없으면 조의 첫 줄)과 고른 호를 원문 줄 그대로 잇는다 */
async function requirementOf(spec: RuleSpec): Promise<string> {
  const lines = await articleLines(spec.article);
  let start = 0;
  let end = lines.length;
  if (spec.paragraph) {
    start = lines.findIndex((l) => l.startsWith(PARAGRAPH_MARKS[spec.paragraph! - 1]));
    if (start < 0) throw new Error(`제${spec.article}조 제${spec.paragraph}항을 찾지 못했다`);
    const next = lines.findIndex((l, i) => i > start && PARAGRAPH_MARKS.some((m) => l.startsWith(m)));
    if (next > 0) end = next;
  }
  const head = lines[start];
  if (!spec.items) return head;
  const items = lines
    .slice(start + 1, end)
    .map((l) => ITEM_LINE.exec(l))
    .filter((m): m is RegExpExecArray => m !== null && !DELETED_ITEM.test(m[2]))
    .filter((m) => spec.items === "all" || (spec.items as number[]).includes(Number(m[1])))
    .map((m) => `${m[1]}. ${m[2]}`);
  const wanted = spec.items === "all" ? 1 : spec.items.length;
  if (items.length < wanted) throw new Error(`제${spec.article}조${spec.paragraph ? ` 제${spec.paragraph}항` : ""}의 호를 찾지 못했다`);
  return [head, ...items].join(JOINER);
}

async function ruleOf(spec: RuleSpec): Promise<RuleNode> {
  return {
    requirement: await requirementOf(spec),
    basisArticle: `${ARTICLE_PREFIX}${spec.article}`,
    ...(spec.paragraph ? { paragraph: spec.paragraph } : {}),
    ...(Array.isArray(spec.items) && spec.items.length === 1 ? { item: spec.items[0] } : {}),
    legalWeight: "mandatory",
  };
}

async function main(): Promise<void> {
  const changed: string[] = [];
  for (const cond of CONDITIONS) {
    const path = resolve(NODES, "conditions", cond.file);
    const before = existsSync(path) ? await readFile(path, "utf8") : "";
    const old = before ? (JSON.parse(before) as Record<string, any>) : null;
    const rules: RuleNode[] = [];
    for (const spec of cond.rules) rules.push(await ruleOf(spec));
    const node = {
      "@context": "../../context.jsonld",
      "@id": cond.id,
      "@type": "WorkCondition",
      title: cond.title,
      altLabel: cond.altLabel,
      conditionAxis: CONDITION_AXIS,
      description: cond.description,
      conditionRules: rules,
      regulatedBy: [...new Set(rules.map((r) => r.basisArticle))],
      _meta: old?._meta ?? { createdAt: CREATED_AT, note: META_NOTE, linkBasis: { regulatedBy: "source", appliesToActivity: "editorial", appliesTo: "editorial" } },
    };
    const after = `${JSON.stringify(node, null, 2)}\n`;
    if (after !== before) {
      await writeFile(path, after);
      changed.push(`conditions/${cond.file} (조치 ${rules.length}건)`);
    }
  }
  for (const [file, links] of Object.entries(DOCUMENT_LINKS)) {
    const path = resolve(NODES, "documents", file);
    const before = await readFile(path, "utf8");
    const node = JSON.parse(before) as Record<string, any>;
    node.usesCondition = links.usesCondition;
    node.usesConditionWhenNamed = links.usesConditionWhenNamed;
    const after = `${JSON.stringify(node, null, 2)}\n`;
    if (after !== before) {
      await writeFile(path, after);
      changed.push(`documents/${file}`);
    }
  }
  console.log(changed.length ? `고친 파일 ${changed.length}개\n- ${changed.join("\n- ")}` : "고칠 것 없음");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
