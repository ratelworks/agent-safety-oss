#!/usr/bin/env tsx
/**
 * test-graph-effect.ts — 그래프를 따라가 실은 내용이 정답에 맞는지, 그래서 무엇이 나아지는지 잰다
 *
 * 같은 도구(generate_safety_document)에 같은 입력을 넣어 같은 형식(Markdown)으로 받은 초안 하나를 두 가지로 읽는다.
 *   A. 서류 노드만 — 초안에서 관계를 따라가 실은 구획(위험 요소·조건별 조치·작업 단계·권장 대책·적용 지침·법령 근거)을 뺀 글
 *   B. 그래프 포함 — 초안 전체
 *
 * 두 글을 아래 정답표와 대조해 세 가지를 따로 센다.
 *   - 필수 조치 누락: 그 작업·조건에서 법령이 요구하는 조치가 없다
 *   - 잘못된 근거:   근거로 삼을 수 없는 것을 근거로 실었다
 *   - 불필요한 대책: 그 작업과 관계없는 대책을 실었다
 *
 * 정답표는 그래프가 아니라 법령 원문에서 손으로 적은 것이다. 줄마다 근거 조문을 적는다.
 *
 * 통과 기준
 *   1. B 는 정답표의 모든 줄에서 누락·잘못된 근거·불필요한 대책이 0
 *   2. 필수 조치가 A 보다 B 에서 더 많이 채워진다 (그래프를 따라가도 달라지는 것이 없으면 실패)
 *   3. 채점기가 누락·잘못된 근거·불필요한 대책을 실제로 잡는다 (일부러 틀린 글로 확인)
 *
 * A 는 글 전체에서 찾고(너그럽게), B 는 정해진 구획 안에서만 찾는다(엄격하게).
 * 조건별 조치는 조 번호만이 아니라 해야 할 행위(중지·사용 등)가 적힌 원문 구절까지 한 줄에서 찾는다.
 * 권장 대책 표는 줄마다 대책 이름만 있는 표라 칸 값이 정확히 같은지를 본다.
 */
import "./isolated-storage.js"; // 저장 폴더를 임시 폴더로 — 사용자 문서 폴더에 파일을 남기지 않는다
import { spawnSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const CLI = resolve(ROOT, "build", "cli.js");
const TOOL = "generate_safety_document";
const FORMAT = "md";
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
const SECTION_PREFIX = "## ";
const TABLE_ROW_PREFIX = "|";

/** 관계를 따라가 실은 구획의 제목 머리 — A 에서는 이 구획을 뺀다 */
const SECTION = {
  hazards: "## 식별된 위험 요소",
  conditions: "## 작업 조건별 지켜야 할 조치",
  steps: "## 작업 단계별 위험요인·근거",
  controls: "## 권장 안전대책",
  guides: "## 적용 KOSHA Guide",
  law: "## 법령 근거",
} as const;
type SectionKey = keyof typeof SECTION;

interface KeyLine {
  /** 무엇을 확인하는가 */
  what: string;
  /** 정답의 근거 — 법령 조문 */
  basis: string;
  /** B 에서 찾는 구획 */
  where: SectionKey;
  /** 표의 칸 값이 정확히 이것인 줄 */
  cell?: string;
  /** 한 줄에 모두 들어 있어야 하는 글 */
  text?: string[];
}

interface EffectCase {
  id: string;
  title: string;
  docId: string;
  draft: Record<string, unknown>;
  /** 반드시 있어야 하는 조치 */
  required: KeyLine[];
  /** 근거로 실리면 안 되는 것 */
  wrongBasis: KeyLine[];
  /** 이 작업에 실리면 안 되는 대책 */
  unnecessary: KeyLine[];
}

/**
 * 정답표 — 법령 원문에서 적었다 (산업안전보건기준에 관한 규칙 = "규칙")
 */
const CASES: EffectCase[] = [
  {
    id: "E1",
    title: "철골작업 · 강풍 (TBM)",
    docId: "daily_tbm",
    draft: { workName: "철골작업", workConditions: ["강풍"] },
    required: [
      { what: "풍속 초당 10미터 이상이면 철골작업 중지", basis: "규칙 제383조 제1호", where: "conditions", text: ["§383 제1호", "철골작업을 중지하여야 한다", "풍속이 초당 10미터 이상"] },
      { what: "추락방호망", basis: "규칙 제42조 제2항", where: "controls", cell: "추락방호망" },
      { what: "안전대", basis: "규칙 제42조 제2항 단서", where: "controls", cell: "안전대" },
    ],
    wrongBasis: [],
    unnecessary: [
      { what: "타워크레인 설치·해체 중지 조치 (타워크레인 작업에만 해당)", basis: "규칙 제37조 제2항", where: "conditions", text: ["타워크레인의 설치ㆍ수리ㆍ점검 또는 해체 작업을 중지"] },
      { what: "흙막이 지보공 (굴착작업의 대책)", basis: "규칙 제347조", where: "controls", cell: "흙막이 지보공" },
    ],
  },
  {
    id: "E2",
    title: "타워크레인 및 철골작업 · 강풍 (TBM)",
    docId: "daily_tbm",
    draft: { workName: "타워크레인 및 철골작업", workConditions: ["강풍"] },
    required: [
      { what: "풍속 초당 10미터 이상이면 철골작업 중지", basis: "규칙 제383조 제1호", where: "conditions", text: ["§383 제1호", "철골작업을 중지하여야 한다", "풍속이 초당 10미터 이상"] },
      { what: "순간풍속 초당 10미터 초과 시 타워크레인 설치·수리·점검·해체 중지, 15미터 초과 시 운전 중지", basis: "규칙 제37조 제2항", where: "conditions", text: ["§37 제2항", "순간풍속이 초당 10미터를 초과하는 경우 타워크레인의 설치ㆍ수리ㆍ점검 또는 해체 작업을 중지", "순간풍속이 초당 15미터를 초과하는 경우에는 타워크레인의 운전작업을 중지"] },
    ],
    wrongBasis: [],
    unnecessary: [],
  },
  {
    id: "E3",
    title: "가설전기작업 (TBM)",
    docId: "daily_tbm",
    draft: { workName: "가설전기작업" },
    required: [
      { what: "접지", basis: "규칙 제302조 제1항", where: "controls", cell: "절연·접지" },
      { what: "전로 차단 후 잠금장치·꼬리표", basis: "규칙 제319조 제2항 제3호", where: "controls", cell: "LOTO (정전·잠금·표찰)" },
      { what: "절연용 보호구", basis: "규칙 제323조 제1항", where: "controls", cell: "절연장갑" },
    ],
    wrongBasis: [],
    unnecessary: [
      { what: "저독성 물질 대체 (화학물질 취급 작업의 대책)", basis: "산업안전보건법 제114조 — 물질안전보건자료대상물질을 취급하는 작업", where: "controls", cell: "저독성 물질 대체" },
      { what: "MSDS 게시·교육 (화학물질 취급 작업의 대책)", basis: "산업안전보건법 제114조", where: "controls", cell: "MSDS 게시·교육" },
    ],
  },
  {
    id: "E4",
    title: "굴착작업 (TBM)",
    docId: "daily_tbm",
    draft: { workName: "굴착작업" },
    required: [
      { what: "흙막이 지보공 점검·보수", basis: "규칙 제347조 제1항", where: "controls", cell: "흙막이 지보공" },
      { what: "계측과 보강", basis: "규칙 제347조 제2항", where: "controls", cell: "계측 모니터링" },
    ],
    wrongBasis: [],
    unnecessary: [],
  },
  {
    id: "E5",
    title: "이동식 크레인으로 PC 부재 설치 (수시 위험성평가)",
    docId: "ad_hoc_risk_assessment",
    draft: { workName: "이동식 크레인으로 PC 부재 설치" },
    required: [
      { what: "해지장치 사용", basis: "규칙 제149조", where: "conditions", text: ["§149", "이동식 크레인을 사용하여 하물을 운반하는 경우에는 해지장치를 사용하여야 한다"] },
      { what: "지브 경사각 범위", basis: "규칙 제150조", where: "conditions", text: ["§150", "지브의 경사각", "범위에서 사용하도록 하여야 한다"] },
    ],
    wrongBasis: [
      // 제146조는 크레인(제132조제1항제1호)의 조치다 — 이동식 크레인(같은 항 제2호)의 근거가 아니다
      { what: "크레인 작업 시의 조치를 이동식 크레인의 근거로 실음", basis: "규칙 제132조 제1항 제1호·제2호, 제146조", where: "conditions", text: ["§146"] },
    ],
    unnecessary: [],
  },
  {
    id: "E6",
    title: "안전보건협의체 회의록 — 적용 지침",
    docId: "contractor_safety_council",
    draft: {},
    required: [],
    wrongBasis: [
      // 현행 여부와 본문을 확인하지 못한 지침은 근거가 될 수 없다
      { what: "확인하지 못한 지침(Z-26-2022)을 적용 지침으로 실음", basis: "산업안전보건법 제64조 · 시행규칙 제79조 (협의체의 근거는 법령)", where: "guides", text: [TABLE_ROW_PREFIX, "Z-26-2022"] },
    ],
    unnecessary: [],
  },
  {
    id: "E7",
    title: "MSDS 대장 — 적용 지침",
    docId: "msds_register",
    draft: {},
    required: [],
    wrongBasis: [
      // 물질안전보건자료 조회 시스템은 지침이 아니다
      { what: "조회 시스템(KOSHA MSDS 시스템)을 적용 지침으로 실음", basis: "산업안전보건법 제114조 (대장의 근거는 법령)", where: "guides", text: ["KOSHA MSDS 시스템"] },
    ],
    unnecessary: [],
  },
];

// ── 도구 호출 ────────────────────────────────────────────────────────
function draftText(docId: string, draft: Record<string, unknown>): string {
  const res = spawnSync("node", [CLI, "call", TOOL, "--inputJson", JSON.stringify({ docId, draft, format: FORMAT })], {
    encoding: "utf8",
    cwd: ROOT,
    maxBuffer: MAX_OUTPUT_BYTES,
  });
  if (res.status !== 0) throw new Error(`${TOOL}(${docId}) 종료 코드 ${res.status}: ${res.stderr.slice(0, 200)}`);
  const parsed = JSON.parse(res.stdout);
  if (parsed.isError) throw new Error(`${TOOL}(${docId}) 오류 응답: ${parsed.content?.[0]?.text?.slice(0, 200)}`);
  const text = parsed.content?.[0]?.text;
  if (typeof text !== "string" || text.length === 0) throw new Error(`${TOOL}(${docId}) 본문이 비어 있음`);
  return text;
}

// ── 글 나누기 ────────────────────────────────────────────────────────
interface Section {
  heading: string;
  lines: string[];
}

function splitSections(text: string): Section[] {
  const sections: Section[] = [{ heading: "", lines: [] }];
  for (const line of text.split("\n")) {
    if (line.startsWith(SECTION_PREFIX)) sections.push({ heading: line, lines: [] });
    else sections[sections.length - 1].lines.push(line);
  }
  return sections;
}

const GRAPH_HEADINGS: string[] = Object.values(SECTION);
function isGraphSection(section: Section): boolean {
  return GRAPH_HEADINGS.some((prefix) => section.heading.startsWith(prefix));
}

/** B 에서 찾을 구획의 줄 */
function sectionLines(sections: Section[], where: SectionKey): string[] {
  return sections.filter((s) => s.heading.startsWith(SECTION[where])).flatMap((s) => s.lines);
}

/** A 가 읽는 줄 — 관계를 따라가 실은 구획을 뺀 나머지 전부 */
function documentOnlyLines(sections: Section[]): string[] {
  return sections.filter((s) => !isGraphSection(s)).flatMap((s) => [s.heading, ...s.lines]);
}

// ── 채점 ────────────────────────────────────────────────────────────
function lineMatches(line: string, key: KeyLine): boolean {
  if (key.cell !== undefined) {
    if (!line.startsWith(TABLE_ROW_PREFIX)) return false;
    return line.split(TABLE_ROW_PREFIX).map((cell) => cell.trim()).includes(key.cell);
  }
  return (key.text ?? []).every((part) => line.includes(part));
}

function found(lines: string[], key: KeyLine): boolean {
  return lines.some((line) => lineMatches(line, key));
}

export interface Score {
  missing: string[];
  wrongBasis: string[];
  unnecessary: string[];
}

/** 정답표 한 건을 채점한다 — linesFor 가 줄마다 읽을 범위를 정한다 */
export function score(testCase: EffectCase, linesFor: (key: KeyLine) => string[]): Score {
  const label = (key: KeyLine): string => `${key.what} (${key.basis})`;
  return {
    missing: testCase.required.filter((key) => !found(linesFor(key), key)).map(label),
    wrongBasis: testCase.wrongBasis.filter((key) => found(linesFor(key), key)).map(label),
    unnecessary: testCase.unnecessary.filter((key) => found(linesFor(key), key)).map(label),
  };
}

// ── 실행 ────────────────────────────────────────────────────────────
function main(): void {
  const failures: string[] = [];
  let requiredTotal = 0;
  let missingA = 0;
  let missingB = 0;
  let wrongB = 0;
  let unnecessaryB = 0;

  console.log("그래프 효과 — 같은 입력·같은 형식의 초안을 정답표와 대조");
  console.log(`정답표 ${CASES.length}건 (필수 조치 ${CASES.reduce((n, c) => n + c.required.length, 0)}줄 · 잘못된 근거 ${CASES.reduce((n, c) => n + c.wrongBasis.length, 0)}줄 · 불필요한 대책 ${CASES.reduce((n, c) => n + c.unnecessary.length, 0)}줄)\n`);
  console.log("                                                        필수 조치 누락   잘못된 근거   불필요한 대책");

  for (const testCase of CASES) {
    const sections = splitSections(draftText(testCase.docId, testCase.draft));

    // 시험 전제 — 정답표가 가리키는 구획이 초안에 있어야 한다 (제목이 바뀌면 여기서 알린다)
    const usedSections = new Set([...testCase.required, ...testCase.wrongBasis, ...testCase.unnecessary].map((key) => key.where));
    for (const where of usedSections) {
      if (!sections.some((s) => s.heading.startsWith(SECTION[where]))) failures.push(`${testCase.id}: 초안에 「${SECTION[where]}」 구획이 없음 — 시험 전제`);
    }

    const documentOnly = documentOnlyLines(sections);
    const a = score(testCase, () => documentOnly);
    const b = score(testCase, (key) => sectionLines(sections, key.where));

    requiredTotal += testCase.required.length;
    missingA += a.missing.length;
    missingB += b.missing.length;
    wrongB += b.wrongBasis.length;
    unnecessaryB += b.unnecessary.length;

    const row = (name: string, s: Score): string =>
      `  ${name}   ${`${s.missing.length}/${testCase.required.length}`.padStart(12)}   ${String(s.wrongBasis.length).padStart(10)}   ${String(s.unnecessary.length).padStart(12)}`;
    console.log(`${testCase.id} ${testCase.title}`);
    console.log(row("A 서류 노드만                                  ", a));
    console.log(row("B 그래프 포함                                  ", b));
    for (const line of b.missing) failures.push(`${testCase.id}: 필수 조치 누락 — ${line}`);
    for (const line of b.wrongBasis) failures.push(`${testCase.id}: 잘못된 근거 — ${line}`);
    for (const line of b.unnecessary) failures.push(`${testCase.id}: 불필요한 대책 — ${line}`);
  }

  console.log(`\n필수 조치 ${requiredTotal}줄 — A 누락 ${missingA} · B 누락 ${missingB} (그래프를 따라가 채운 것 ${missingA - missingB}줄)`);
  console.log(`B 의 잘못된 근거 ${wrongB} · 불필요한 대책 ${unnecessaryB}`);
  if (missingA - missingB <= 0) failures.push("그래프를 따라가도 채워지는 필수 조치가 없음 — 효과 0");

  // 채점기 확인 — 일부러 틀린 글에서 세 가지를 각각 잡는지
  const probe: EffectCase = {
    id: "probe",
    title: "채점기 확인",
    docId: "",
    draft: {},
    required: [{ what: "있어야 하는 조치", basis: "-", where: "controls", cell: "절연·접지" }],
    wrongBasis: [{ what: "잘못된 근거", basis: "-", where: "guides", text: [TABLE_ROW_PREFIX, "Z-26-2022"] }],
    unnecessary: [{ what: "불필요한 대책", basis: "-", where: "controls", cell: "흙막이 지보공" }],
  };
  const wrongText = splitSections(["## 권장 안전대책", "| 3. 공학적 | 흙막이 지보공 | |", "| 3. 공학적 | 절연·접지 시험 | |", "## 적용 KOSHA Guide (1건)", "| Z-26-2022 | 협의체 지침 |"].join("\n"));
  const rightText = splitSections(["## 권장 안전대책", "| 3. 공학적 | 절연·접지 | |", "## 적용 KOSHA Guide (0건)", "> 확인 대기 지침 1건(근거로 싣지 않음): Z-26-2022"].join("\n"));
  const wrong = score(probe, (key) => sectionLines(wrongText, key.where));
  const right = score(probe, (key) => sectionLines(rightText, key.where));
  if (wrong.missing.length !== 1) failures.push("채점기 확인: 칸 값이 다른 줄(절연·접지 시험)을 필수 조치로 잘못 셈");
  if (wrong.wrongBasis.length !== 1) failures.push("채점기 확인: 표에 실린 잘못된 근거를 잡지 못함");
  if (wrong.unnecessary.length !== 1) failures.push("채점기 확인: 불필요한 대책을 잡지 못함");
  if (right.missing.length + right.wrongBasis.length + right.unnecessary.length !== 0) failures.push("채점기 확인: 맞는 글을 틀렸다고 셈 (표 밖의 확인 대기 안내는 근거가 아니다)");

  if (failures.length > 0) {
    console.error(`\n❌ 실패 ${failures.length}건`);
    for (const line of failures) console.error(`  - ${line}`);
    process.exit(1);
  }
  console.log("채점기 확인 4건 통과 (누락·잘못된 근거·불필요한 대책을 각각 잡고, 맞는 글은 통과)");
  console.log("\n✅ 통과 — 그래프 포함 초안이 정답표의 모든 줄에 맞음");
}

try {
  main();
} catch (error) {
  console.error("[test-graph-effect] 실행 실패:", error);
  process.exit(1);
}
