#!/usr/bin/env tsx
/**
 * fix-work-plan-readability.ts — 작업계획서 양식을 현장에서 읽고 채울 수 있게 고친다 (1회성)
 *
 * 무엇을, 왜:
 *   1. 구획 제목 — 별표 4 작업계획서의 항목 구획 제목이 "2. {작업 이름} 작업계획서 (별표 4 제N호)" 라서
 *      서류 제목과 같은 말이 겹쳤다("…사용하는 작업 작업계획서"). 서류 제목이 이미 작업을 말하므로 "작업계획서 내용" 으로 한다.
 *   2. 작업지휘자 칸 — 제39조제1항의 작업지휘자 지정은 선택이 아니다. 「현장 추가 항목 (… — 선택)」 구획에 있던 칸을
 *      법정 항목 구획(제38조제2항 알림 칸 다음)으로 옮긴다.
 *   3. 위험 요소 — 차량계 두 작업계획서가 가리키던 재해유형 하나(crushing)는 이름이 「절단·베임·찔림」이라
 *      서류에 그 작업과 무관한 위험이 실렸다. 별표 4 의 그 호가 든 위험과 접촉 방지 조문에 맞춘다.
 *      · 차량계 하역운반기계: 별표 4 제2호 가목 「추락ㆍ낙하ㆍ전도ㆍ협착 및 붕괴 등의 위험」 + 제172조(접촉의 방지).
 *        같은 재해유형이 두 줄로 실리던 낙하물은 한 줄로, 제38조제1항제2호가 작업계획서 대상에서 뺀
 *        도로상의 주행작업의 재해유형(교통사고)은 뺀다(작업장 안의 충돌은 부딪힘이 맡는다).
 *      · 차량계 건설기계: 별표 4 제3호 사전조사 「굴러 떨어짐, 지반의 붕괴」 + 제200조(접촉 방지).
 *        끼임은 그 활동(차량계 건설기계 작업)의 재해유형으로 그래프에 이미 있는 것을 쓴다.
 *
 * 다시 돌려도 결과가 같다. 돌린 뒤: npm run build && npm run mcp:test:draft-readability
 */
import { readFile, writeFile, readdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const DOCUMENTS = resolve(__dirname, "..", "..", "src", "ontology", "graph", "nodes", "documents");
/** "2. {작업 이름} 작업계획서 (별표 4 제N호)" — 번호와 별표 표기는 그대로 두고 가운데만 바꾼다 */
const ITEMS_TITLE = /^(\d+\.\s+).+\s?작업계획서\s+(\(별표 4 제\d+호\))$/;
const ITEMS_TITLE_TEXT = "작업계획서 내용";
const ANNEX_SOURCE = /별표 4 제\d+호/;
const OPTIONAL_SECTION = /현장 추가 항목.*선택/;
const COMMANDER_FIELD_KEY = "workCommander";
/** 작업지휘자 칸을 이 칸 다음에 둔다 (제38조제2항 — 작업계획서 내용을 근로자에게 알림) */
const NOTIFY_FIELD_KEY = "notifiedToWorkers";
/** 서류의 위험 요소 — 근거는 머리 주석 3 */
const HAZARDS: Record<string, string[]> = {
  "work-plan-vehicle-cargo.jsonld": [
    "hazard:fall_from_height", // 추락
    "hazard:fall_object", // 낙하
    "hazard:struck_by_overturn", // 전도
    "hazard:machine_entanglement", // 협착
    "hazard:cave_in", // 붕괴
    "hazard:struck_by", // 접촉 (제172조)
  ],
  "work-plan-vehicle-construction.jsonld": [
    "hazard:struck_by_overturn", // 굴러 떨어짐 (별표 4 제3호, 제199조)
    "hazard:cave_in", // 지반의 붕괴
    "hazard:struck_by", // 접촉 (제200조)
    "hazard:machine_entanglement", // 끼임 — 그 활동의 재해유형
    "hazard:traffic_accident",
  ],
};

interface Field { key: string; label: string }
interface Section { title: string; legalSource?: string; fields?: Field[] }
interface DocNode { docId: string; hasHazard?: string[]; sections?: Section[] }

async function main(): Promise<void> {
  const changed: string[] = [];
  for (const file of (await readdir(DOCUMENTS)).filter((f) => f.endsWith(".jsonld")).sort()) {
    const path = resolve(DOCUMENTS, file);
    const before = await readFile(path, "utf8");
    const node = JSON.parse(before) as DocNode;
    const notes: string[] = [];
    const sections = node.sections ?? [];

    // 1. 구획 제목
    const items = sections.find((s) => ANNEX_SOURCE.test(s.legalSource ?? "") && (ITEMS_TITLE.test(s.title) || s.title.includes(ITEMS_TITLE_TEXT)));
    if (items && ITEMS_TITLE.test(items.title) && !items.title.includes(ITEMS_TITLE_TEXT)) {
      items.title = items.title.replace(ITEMS_TITLE, `$1${ITEMS_TITLE_TEXT} $2`);
      notes.push("구획 제목");
    }

    // 2. 작업지휘자 칸
    const optional = sections.find((s) => OPTIONAL_SECTION.test(s.title));
    const commanderAt = optional?.fields?.findIndex((f) => f.key === COMMANDER_FIELD_KEY) ?? -1;
    if (items && optional?.fields && commanderAt >= 0) {
      const [commander] = optional.fields.splice(commanderAt, 1);
      const fields = (items.fields ??= []);
      const notifyAt = fields.findIndex((f) => f.key === NOTIFY_FIELD_KEY);
      fields.splice(notifyAt >= 0 ? notifyAt + 1 : fields.length, 0, commander);
      notes.push("작업지휘자 칸");
    }

    // 3. 위험 요소
    const hazards = HAZARDS[file];
    if (hazards && JSON.stringify(node.hasHazard ?? []) !== JSON.stringify(hazards)) {
      node.hasHazard = hazards;
      notes.push("위험 요소");
    }

    if (notes.length === 0) continue;
    await writeFile(path, JSON.stringify(node, null, 2) + (before.endsWith("\n") ? "\n" : ""), "utf8");
    changed.push(`${node.docId}: ${notes.join(" · ")}`);
  }
  console.log(changed.length ? changed.join("\n") : "고칠 것 없음");
  console.log(`\n${changed.length}개 서류를 고쳤다`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
