export const DOCLANG_VERSION = "0.11";
export const DOCLANG_NAMESPACE = "https://www.doclang.ai/ns/v0";

import type { DocumentNode, DocumentSection, DocumentSectionField } from "./graph-nodes-loader.js";
import { kstToday } from "./datetime-kst.js";
import { renderIri } from "./iri-renderer.js";
import { approvalText } from "./approval-copy.js";
import { fieldDetailTable } from "./field-detail.js";
import { blankApprovalRoles, responsibleNameFromSigns } from "./approval-chain.js";

// XML 1.0 불법 제어문자(u0000-u0008, u000B, u000C, u000E-u001F)는 escape 불가 — 맵 폴백("")으로 제거
const XML_ESCAPE_PATTERN = /[&<>"\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;
const XML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\"": "&quot;",
  "\u0000": "",
};
const LINE_BREAK_PATTERN = /\r?\n/;
const TAG = {
  root: "doclang",
  content: "content",
  head: "head",
  title: "title",
  description: "description",
  heading: "heading",
  text: "text",
  table: "table",
  caption: "caption",
  list: "list",
  listItem: "ldiv",
  pageBreak: "page_break",
  custom: "custom",
  fieldRegion: "field_region",
  fieldItem: "field_item",
  key: "key",
  value: "value",
} as const;
const OTSL = {
  dataCell: "fcel",
  columnHeader: "ched",
  rowHeader: "rhed",
  leftMerged: "lcel",
  upMerged: "ucel",
  crossMerged: "xcel",
  nextLine: "nl",
} as const;
const CUSTOM_TAG = {
  docId: "doc_id",
  documentIri: "document_iri",
  documentCategory: "document_category",
  legalBasis: "legal_basis",
  legalSource: "legal_source",
  iri: "iri",
} as const;
const VALUE_CLASS_FILLABLE = "fillable";
const LIST_CLASS_ORDERED = "ordered";
const LIST_CLASS_UNORDERED = "unordered";
const MIN_SPAN = 1;
const MIN_HEADING_LEVEL = 1;
const MAX_HEADING_LEVEL = 6;
/** 적용 KOSHA Guide 표에 싣는 행 수 — 넘으면 "(외 N건)" 한 줄 */
const KOSHA_ROWS_MAX = 30;
const COMMON_META_KEYS = new Set(["documentNumber", "siteName", "compileDate", "compiler"]);
const COMMON_APPROVAL_KEYS = new Set([
  "compiler_sign",
  "compilerSign",
  "supervisor_sign",
  "supervisorSign",
  "principal_sign",
  "principalSign",
  "approver_name",
]);
const WORK_CONDITION_LABELS: Record<string, string> = {
  depthM: "굴착 깊이 (m)",
  heightM: "작업 높이 (m)",
  voltageV: "전압 (V)",
  workforce: "작업 인원 (명)",
  location: "작업 위치·상세",
  locationDetail: "작업 위치·상세",
  weather: "기상 조건",
  duration: "작업 시간",
  chemicalName: "취급 화학물질",
  spanM: "지간 길이 (m)",
};
/** 대책 단계 이름 (효과가 큰 순서) — Markdown 본문과 정본이 같은 이름을 쓴다 */
export const CONTROL_TIER_LABELS: Record<number, string> = {
  1: "1. 제거",
  2: "2. 대체",
  3: "3. 공학적",
  4: "4. 관리적",
  5: "5. 보호구",
};
/** 대책 표의 머리와, 이 서류의 위험 요소에 이어지지 않은 대책(일반 원칙)의 비고 */
export const CONTROL_TABLE_HEADERS = ["우선순위", "대책", "비고"];
/** 작업 조건 조치 구획의 제목 */
export const CONDITION_MEASURES_TITLE = "작업 조건별 지켜야 할 조치";
export const CONTROL_GENERAL_NOTE = "일반 원칙";
/** 문서 정보 표·위험 요소 표의 이름과 머리 */
export const META_TABLE_TITLE = "문서 정보";
export const HAZARD_TABLE_HEADERS = ["위험 요소", "구분"];
/** 서류에 싣는 법령 발췌 길이 — 넘으면 낱말 경계에서 자른다 */
const LEGAL_EXCERPT_MAX = 200;
const LEGAL_EXCERPT_MORE = " ⋯ (이하 생략)";

/**
 * 서류에 싣는 법령 발췌 — 길면 낱말 경계에서 자르고(번호만 남은 끝 줄은 뗀다) "⋯ (이하 생략)" 으로 끝낸다.
 * Markdown 본문과 정본이 같은 발췌를 싣는다.
 */
export function legalExcerpt(body: string): string {
  if (body.length < LEGAL_EXCERPT_MAX) return body;
  let cut = body.slice(0, LEGAL_EXCERPT_MAX);
  const boundary = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"));
  if (boundary > LEGAL_EXCERPT_MAX / 2) cut = cut.slice(0, boundary);
  cut = cut.trimEnd().replace(/\n\s*(?:\d+\.?|[①-⑳]|[가-하]\.)$/, "").trimEnd();
  return cut + LEGAL_EXCERPT_MORE;
}
const DEFAULT_SAFETY_DISCLAIMER =
  "본 문서는 agent-safety-oss 가 생성한 초안입니다. 결재·제출 전에 안전관리자 본인이 본문·법령 인용·필수 항목을 직접 검토하고, review_safety_document 도구로 환각·누락을 확인하세요. 작성 주체는 안전관리자이며 본 OSS 는 작성 보조만 수행합니다.";

type HeaderKind = "none" | "column" | "row";
type CellKind =
  | typeof OTSL.dataCell
  | typeof OTSL.leftMerged
  | typeof OTSL.upMerged
  | typeof OTSL.crossMerged;

interface AnchorMark {
  kind: typeof OTSL.dataCell;
  body: string;
  headerKind: HeaderKind;
}

interface SpanMark {
  kind: Exclude<CellKind, typeof OTSL.dataCell>;
}

type GridMark = AnchorMark | SpanMark;

export interface DoclangCellBlock {
  type: "heading" | "text" | "list" | "table";
  text?: unknown;
  level?: number;
  listType?: typeof LIST_CLASS_ORDERED | typeof LIST_CLASS_UNORDERED;
  children?: DoclangCellBlock[];
  table?: DoclangTable;
}

export interface DoclangTableCell {
  text?: unknown;
  blocks?: DoclangCellBlock[];
  colSpan?: number;
  rowSpan?: number;
  isHeader?: boolean;
}

export interface DoclangTable {
  caption?: string;
  rows: DoclangTableCell[][];
  hasHeader?: boolean;
  customXml?: string;
}

export interface DoclangKoshaGuideInfo {
  iri: string;
  guideNo: string;
  title: string;
}

export interface DoclangHazardInfo {
  iri: string;
  label: string;
  category: string;
  mitigatedBy?: string[];
  koshaArchiveFacets?: string[];
}

export interface DoclangControlInfo {
  iri: string;
  label: string;
  ericLevel: number;
}

/** 작업 단계별 재해유형·근거 표 — 행은 [단계, 재해유형, 근거 목록] */
export interface WorkStepTable {
  title: string;
  headers: [string, string, string];
  rows: Array<[string, string, string[]]>;
  notice: string;
  /** 현장이 채우는 빈 칸 (위험성평가·TBM — 위험성 수준 결정 결과·이행 결과) */
  fillColumns?: string[];
  /** 초안의 작업 조건(강풍·야간작업 등)에서 이 작업이 지켜야 할 조치 — 표 앞에 싣는다 */
  conditions?: WorkConditionMeasures[];
  /** 단계별 대책·조건 조치가 근거로 인용한 KOSHA Guide (인용 순서) — 적용 KOSHA Guide 표 앞쪽에 싣는다 */
  guides?: Array<{ guideNo: string; title: string }>;
  /** 공종 이름 */
  work?: string;
  /** 실은 단계의 재해유형 노드 (실은 순서, 한 번씩) — 식별된 위험 요소를 서류 종류의 예시 대신 이것으로 채운다 */
  hazardIris?: string[];
  /** 재해유형 노드가 실은 단계에 나온 횟수 — 권장 대책을 고를 때 자주 나오는 위험요인의 대책부터 싣는다 */
  hazardCounts?: Record<string, number>;
  /** 공종의 작업 분류 (두 공종이면 둘 다) — 권장 대책을 그 작업에 쓰는 대책으로 가린다 */
  activities?: string[];
}

/** 위험 요소의 성격(노드 category) — 서류에는 한글로 싣는다 */
const HAZARD_CATEGORY_LABELS: Record<string, string> = {
  physical: "물리적",
  chemical: "화학적",
  biological: "생물학적",
  ergonomic: "인간공학적",
  environmental: "환경적",
  psychosocial: "사회심리적",
};

/** 위험 요소 성격의 한글 이름 — 모르는 값은 그대로 */
export function hazardCategoryLabel(category: string): string {
  return HAZARD_CATEGORY_LABELS[category.trim().toLowerCase()] ?? category;
}

/** 작업명은 있으나 공종을 정하지 못했을 때 식별된 위험 요소 자리에 적는 말 */
export const HAZARDS_UNDECIDED_TEXT = "작업명으로 공종을 정하지 못해 작업 단계 자료의 재해유형을 싣지 않았습니다 — 이 작업의 유해·위험요인은 현장에서 직접 찾아 적어야 합니다.";

/** 식별된 위험 요소 제목 — 작업 단계 자료로 채웠으면 그 출처를, 아니면 서류 종류에 연결된 자료를 적는다 */
export function hazardSectionTitle(hazardCount: number, suppressed: boolean, guideCount: number, work?: string): string {
  if (work) return `식별된 위험 요소 (${work} 작업 단계 자료 — 재해유형 ${hazardCount}종)`;
  if (hazardCount === 0 && suppressed) return "식별된 위험 요소";
  // 근거로 실은 지침이 없으면 지침 건수를 내세우지 않는다 (서류에 이어 둔 위험 요소만 싣는 경우)
  return guideCount > 0 ? `식별된 위험 요소 (그래프 추론 — KOSHA Guide ${guideCount}건 기반)` : "식별된 위험 요소 (서류 종류에 이어 둔 위험 요소)";
}

/**
 * 확인 대기 지침 안내 한 줄 — 서류에 이어져 있으나 현행 여부·본문을 확인하지 못한 지침은 "적용 KOSHA Guide" 에 싣지 않고 이 줄로 알린다.
 * 없으면 빈 글자.
 */
export function pendingGuideNote(guides: Array<{ guideNo: string; title: string }> = []): string {
  if (guides.length === 0) return "";
  return `확인 대기 지침 ${guides.length}건(근거로 싣지 않음): ${guides.map((g) => `${g.guideNo} ${g.title}`).join(", ")} — 현행 여부와 본문을 확인하지 못했습니다. 공단 포털에서 확인한 뒤 참고하세요.`;
}

/** 적용 KOSHA Guide 표의 연결 칸 — 이 작업의 근거로 인용한 지침과 서류 종류에 연결된 지침을 가른다 */
export const GUIDE_LINK_WORK = "이 작업의 대책 근거";
export const GUIDE_LINK_DOCUMENT = "서류 작성·절차";

/**
 * 적용 KOSHA Guide 표의 행 — 작업 근거 지침(단계표·조건 조치가 인용한 것)을 먼저, 서류 종류에 연결된 지침을 뒤에.
 * 같은 지침은 한 번만(작업 근거로) 싣는다. 작업 근거가 없으면 연결 칸 없이 [번호, 제목].
 */
export function koshaGuideRows(
  documentGuides: Array<{ guideNo: string; title: string }>,
  workGuides: Array<{ guideNo: string; title: string }> = [],
): { headers: string[]; rows: string[][] } {
  if (workGuides.length === 0) return { headers: ["번호", "제목"], rows: documentGuides.map((g) => [g.guideNo, g.title]) };
  const seen = new Set(workGuides.map((g) => g.guideNo));
  return {
    headers: ["번호", "제목", "연결"],
    rows: [
      ...workGuides.map((g) => [g.guideNo, g.title, GUIDE_LINK_WORK]),
      ...documentGuides.filter((g) => !seen.has(g.guideNo)).map((g) => [g.guideNo, g.title, GUIDE_LINK_DOCUMENT]),
    ],
  };
}

/** 작업 조건 하나의 조치 — 법령 조치(mandatory) 먼저, 기준값·근거는 원문 그대로 */
export interface WorkConditionMeasures {
  title: string;
  /** heading = 근거 조의 번호와 제목("제172조(접촉의 방지)") — 조치 줄 맨 앞에 두어 무엇에 관한 조치인지 먼저 보이게 한다 */
  rules: Array<{ requirement: string; basis: string; threshold?: string; mandatory: boolean; heading?: string }>;
}

/** 서류에 이어진 조건의 조치와 작업명·조건 입력에서 찾은 조치를 합친다 — 같은 조건은 한 번만 싣는다(서류 쪽을 쓴다) */
export function mergeConditionMeasures(documentConditions?: WorkConditionMeasures[], workConditions?: WorkConditionMeasures[]): WorkConditionMeasures[] {
  const merged = [...(documentConditions ?? [])];
  for (const c of workConditions ?? []) if (!merged.some((m) => m.title === c.title)) merged.push(c);
  return merged;
}

/** 조건 조치 한 줄 — "[법령] 제N조(제목) 조치 (기준: …) — 근거". 조치 문장이 조 번호로 시작하면(조 전체가 한 문장인 조문) 제목을 다시 붙이지 않는다 */
export function conditionRuleLine(r: WorkConditionMeasures["rules"][number]): string {
  const requirement = r.requirement.replace(/\s*<(?:개정|신설)[^>]*>/g, "");
  const lead = r.heading && !requirement.startsWith(r.heading.split("(")[0]) ? `${r.heading} ` : "";
  return `[${r.mandatory ? "법령" : "권고"}] ${lead}${requirement}${r.threshold ? ` (기준: ${r.threshold})` : ""} — ${r.basis}`;
}

export interface SafetyDocumentDoclangInput {
  document: DocumentNode;
  draft: Record<string, unknown>;
  sections: DocumentSection[];
  kosha: DoclangKoshaGuideInfo[];
  hazards: DoclangHazardInfo[];
  /** 서류에 이어져 있으나 현행 여부·본문을 확인하지 못한 지침 — 표에 싣지 않고 안내 한 줄로 알린다 */
  pendingGuides?: Array<{ guideNo: string; title: string }>;
  /** hazards 를 작업 단계 자료(workStepTable.hazardIris)로 채웠는가 */
  hazardsFromWork?: boolean;
  /** 작업명은 있으나 공종을 정하지 못해 hazards 를 비웠는가 */
  hazardsUndecided?: boolean;
  controls: DoclangControlInfo[];
  directControlIris: ReadonlySet<string>;
  legalBodyByIri: ReadonlyMap<string, string | undefined>;
  hazardFallbackSuppressed: boolean;
  documentCategory: string;
  missingRequiredCount: number;
  workStepTable?: WorkStepTable;
  /** 서류에 이어진 작업 조건의 조치 — 작업명이 없어도 싣고, 있으면 재해유형에서 끌어온 대책 표를 싣지 않는다 */
  documentConditions?: WorkConditionMeasures[];
  statusText?: string;
  safetyDisclaimer?: string;
  /**
   * 정본(.dclx)으로 저장할 결재·제출용 문서 — 검사 상태·안내문·작성 안내·도구 표기를 싣지 않고,
   * 법령 기호를 한글 표기로, 빈 칸은 손으로 채울 빈칸으로 둔다. 한글 파일은 이 정본에서 만든다.
   */
  canonical?: boolean;
  /** 행 표가 대신 싣는 글 칸 — 정본의 본문 표에서 뺀다(칸 값 목록에는 그대로 남는다) */
  hiddenFields?: readonly string[];
  /** 문서 메타 칸 — Markdown 본문과 같은 칸 이름·값 (없으면 기본 칸) */
  metaRows?: Array<{ label: string; value?: unknown; placeholder?: string }>;
  /** 인용 조문의 수록 판본 문장 (법령 근거 끝에 싣는다) */
  legalEditionsNote?: string;
}

function escapeXml(value: unknown): string {
  return String(value ?? "").replace(XML_ESCAPE_PATTERN, (char) => XML_ESCAPE_MAP[char] ?? "");
}

/**
 * 본문 텍스트 — DocLang 0.9 부터 `<content>` 밖의 연속 공백·줄바꿈을 한 칸으로 읽는다.
 * 줄바꿈이 뜻을 가진 값(여러 줄 입력 등)은 `<content>` 로 감싸 그대로 전달하고,
 * 그 밖에는 감싸지 않는다(규격: `<content>` 는 필요한 곳에만).
 */
function rawText(value: unknown): string {
  const text = String(value ?? "");
  const trimmed = text.trim();
  if (!LINE_BREAK_PATTERN.test(trimmed)) return escapeXml(text);
  return element(TAG.content, escapeXml(trimmed));
}

/** 여러 줄 텍스트를 줄 단위 문단으로 나눈다 (빈 줄 제외) */
function splitLines(value: string): string[] {
  return value.split(LINE_BREAK_PATTERN).map((line) => line.trim()).filter(Boolean);
}

function escapeXmlAttribute(value: unknown): string {
  return escapeXml(value);
}

function attrString(attrs: Record<string, unknown> = {}): string {
  return Object.entries(attrs)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => ` ${key}="${escapeXmlAttribute(value)}"`)
    .join("");
}

function element(tag: string, body: string, attrs?: Record<string, unknown>): string {
  return `<${tag}${attrString(attrs)}>${body}</${tag}>`;
}

function emptyElement(tag: string, attrs?: Record<string, unknown>): string {
  return `<${tag}${attrString(attrs)}/>`;
}

function clampSpan(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return MIN_SPAN;
  return Math.max(MIN_SPAN, Math.trunc(value));
}

function clampHeadingLevel(level: number | undefined): number {
  if (typeof level !== "number" || !Number.isFinite(level)) return MIN_HEADING_LEVEL;
  return Math.min(MAX_HEADING_LEVEL, Math.max(MIN_HEADING_LEVEL, Math.trunc(level)));
}

function toText(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    if (value.every((item) => item && typeof item === "object" && !Array.isArray(item))) {
      return `${value.length}건 (상세 입력 참조)`;
    }
    return value.map((item) => toText(item)).filter(Boolean).join(", ");
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function normalizeRows(rows: DoclangTableCell[][]): { rows: DoclangTableCell[][]; rowCount: number; colCount: number } {
  const rowCount = rows.length;
  const colCount = Math.max(0, ...rows.map((row) => row.length));
  return {
    rowCount,
    colCount,
    rows: rows.map((row) => Array.from({ length: colCount }, (_, index) => row[index] ?? { text: "" })),
  };
}

function getCell(table: DoclangTable, row: number, col: number): DoclangTableCell | undefined {
  return table.rows[row]?.[col];
}

function hasHeaderBelow(table: DoclangTable, row: number, col: number): boolean {
  for (let r = row + 1; r < table.rows.length; r += 1) {
    if (getCell(table, r, col)?.isHeader === true) return true;
  }
  return false;
}

function hasHeaderRight(table: DoclangTable, row: number, col: number): boolean {
  const colCount = table.rows[row]?.length ?? 0;
  for (let c = col + 1; c < colCount; c += 1) {
    if (getCell(table, row, c)?.isHeader === true) return true;
  }
  return false;
}

function detectHeaderKind(table: DoclangTable, row: number, col: number, cell: DoclangTableCell): HeaderKind {
  if (cell.isHeader === true) {
    // 열 헤더(ched)는 가로로 나란히(오른쪽에 헤더 동료), 행 헤더(rhed)는 세로로 쌓인다(아래에 헤더 동료)
    if (hasHeaderRight(table, row, col) && !hasHeaderBelow(table, row, col)) return "column";
    if (hasHeaderBelow(table, row, col) && !hasHeaderRight(table, row, col)) return "row";
    return col === 0 && row > 0 ? "row" : "column";
  }
  return table.hasHeader === true && row === 0 ? "column" : "none";
}

function cellTag(headerKind: HeaderKind): string {
  if (headerKind === "column") return OTSL.columnHeader;
  if (headerKind === "row") return OTSL.rowHeader;
  return OTSL.dataCell;
}

function serializeListBlock(block: DoclangCellBlock): string {
  const listClass = block.listType === LIST_CLASS_ORDERED ? LIST_CLASS_ORDERED : LIST_CLASS_UNORDERED;
  const children = (block.children ?? []).map((child) => serializeCellBlock(child)).filter(Boolean).join("\n");
  const body = [emptyElement(TAG.listItem) + rawText(block.text), children].filter(Boolean).join("\n");
  return element(TAG.list, body, { class: listClass });
}

function serializeCellBlock(block: DoclangCellBlock): string {
  if (block.type === "heading") {
    return element(TAG.heading, rawText(block.text), { level: clampHeadingLevel(block.level) });
  }
  if (block.type === "list") return serializeListBlock(block);
  if (block.type === "table" && block.table) return tableToOtsl(block.table);
  const text = toText(block.text);
  return splitLines(text).map((line) => element(TAG.text, escapeXml(line))).join("\n");
}

function serializeCellBody(cell: DoclangTableCell): string {
  if (cell.blocks?.length) {
    const body = cell.blocks.map((block) => serializeCellBlock(block)).filter(Boolean);
    if (body.length > 0) return body.join("");
  }
  return rawText(toText(cell.text));
}

function createMarkGrid(inputTable: DoclangTable): GridMark[][] {
  const normalized = normalizeRows(inputTable.rows);
  const table: DoclangTable = { ...inputTable, rows: normalized.rows };
  const mark: (GridMark | null)[][] = Array.from(
    { length: normalized.rowCount },
    () => Array<GridMark | null>(normalized.colCount).fill(null),
  );

  for (let row = 0; row < normalized.rowCount; row += 1) {
    for (let col = 0; col < normalized.colCount; col += 1) {
      if (mark[row]?.[col]) continue;

      const cell = getCell(table, row, col);
      if (!cell) {
        mark[row][col] = { kind: OTSL.dataCell, body: "", headerKind: "none" };
        continue;
      }

      const colSpan = clampSpan(cell.colSpan);
      const rowSpan = clampSpan(cell.rowSpan);

      for (let dRow = 0; dRow < rowSpan && row + dRow < normalized.rowCount; dRow += 1) {
        for (let dCol = 0; dCol < colSpan && col + dCol < normalized.colCount; dCol += 1) {
          if (dRow === 0 && dCol === 0) {
            mark[row][col] = {
              kind: OTSL.dataCell,
              body: serializeCellBody(cell),
              headerKind: detectHeaderKind(table, row, col, cell),
            };
          } else {
            mark[row + dRow][col + dCol] = {
              kind: dRow === 0 ? OTSL.leftMerged : dCol === 0 ? OTSL.upMerged : OTSL.crossMerged,
            };
          }
        }
      }
    }
  }

  return mark.map((row) =>
    row.map((cell) => cell ?? { kind: OTSL.dataCell, body: "", headerKind: "none" }),
  );
}

export function tableToOtsl(table: DoclangTable): string {
  const mark = createMarkGrid(table);
  const lines: string[] = [`<${TAG.table}>`];

  if (table.caption?.trim()) lines.push(element(TAG.caption, rawText(table.caption)));
  if (table.customXml) lines.push(table.customXml);

  for (const row of mark) {
    let line = "";
    for (const cell of row) {
      if (cell.kind === OTSL.dataCell) {
        line += emptyElement(cellTag(cell.headerKind)) + cell.body;
      } else {
        line += emptyElement(cell.kind);
      }
    }
    lines.push(line + emptyElement(OTSL.nextLine));
  }

  lines.push(`</${TAG.table}>`);
  return lines.join("\n");
}

function metadataToHead(document: DocumentNode): string {
  const entries = [
    element(TAG.title, rawText(document.title)),
    document.description ? element(TAG.description, rawText(document.description)) : "",
  ].filter(Boolean);
  return element(TAG.head, entries.join("\n"));
}

function customXml(entries: Array<{ tag: string; value?: unknown; values?: unknown[]; itemTag?: string }>): string {
  const body = entries
    .map((entry) => {
      if (entry.values) {
        const itemTag = entry.itemTag ?? CUSTOM_TAG.iri;
        const items = entry.values.map((value) => element(itemTag, rawText(value))).join("");
        return items ? element(entry.tag, items) : "";
      }
      if (entry.value === undefined || entry.value === null || entry.value === "") return "";
      return element(entry.tag, rawText(entry.value));
    })
    .filter(Boolean)
    .join("");
  return body ? element(TAG.custom, body) : "";
}

function heading(level: number, text: string, custom = ""): string {
  return element(TAG.heading, custom + escapeXml(text), { level: clampHeadingLevel(level) });
}

function textElement(text: unknown): string {
  const value = toText(text);
  return splitLines(value).map((line) => element(TAG.text, escapeXml(line))).join("\n");
}

function listElement(items: unknown[], listClass: typeof LIST_CLASS_ORDERED | typeof LIST_CLASS_UNORDERED = LIST_CLASS_UNORDERED): string {
  const body = items
    .map((item) => emptyElement(TAG.listItem) + rawText(toText(item)))
    .filter((item) => item !== emptyElement(TAG.listItem))
    .join("\n");
  return body ? element(TAG.list, body, { class: listClass }) : "";
}

function tableCell(text: unknown, isHeader = false, extra: Partial<DoclangTableCell> = {}): DoclangTableCell {
  return { text, isHeader, ...extra };
}

function keyValueTable(caption: string, rows: Array<[unknown, unknown]>): string {
  return tableToOtsl({
    caption,
    hasHeader: true,
    rows: [
      [tableCell("항목", true), tableCell("내용", true)],
      ...rows.map(([key, value]) => [tableCell(key, true), tableCell(value)]),
    ],
  });
}

function simpleTable(caption: string, headers: string[], rows: unknown[][]): string {
  return tableToOtsl({
    caption,
    hasHeader: true,
    rows: [
      headers.map((header) => tableCell(header, true)),
      ...rows.map((row) => row.map((value) => tableCell(value))),
    ],
  });
}

// draft 필드 해석의 단일 소스 — generate-safety-document.ts의 md 렌더도 이 함수에 위임한다 (해석 우선순위 drift 방지)
export function resolveDraftFieldValue(draft: Record<string, unknown>, fieldKey: string, fieldLabel?: string): unknown {
  const sections = (draft.sections ?? {}) as Record<string, Record<string, unknown>>;
  for (const sec of Object.values(sections)) {
    if (fieldKey in sec) return sec[fieldKey];
    if (fieldLabel && fieldLabel in sec) return sec[fieldLabel];
  }
  if (fieldKey.includes(".")) {
    const [outer, inner] = fieldKey.split(".", 2);
    const outerValue = draft[outer];
    if (outerValue && typeof outerValue === "object" && inner in (outerValue as Record<string, unknown>)) {
      return (outerValue as Record<string, unknown>)[inner];
    }
  }
  if (fieldKey in draft) return draft[fieldKey];
  if (fieldLabel && fieldLabel in draft) return draft[fieldLabel];
  const raw = draft.raw;
  if (raw && typeof raw === "object" && fieldKey in (raw as Record<string, unknown>)) {
    return (raw as Record<string, unknown>)[fieldKey];
  }
  if (fieldLabel && raw && typeof raw === "object" && fieldLabel in (raw as Record<string, unknown>)) {
    return (raw as Record<string, unknown>)[fieldLabel];
  }
  return undefined;
}

function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

function buildMetaRows(document: DocumentNode, draft: Record<string, unknown>): Array<[string, unknown]> {
  const metadata = (draft.metadata ?? {}) as Record<string, unknown>;
  const siteName = draft.siteName ?? draft.projectName ?? metadata.siteName ?? metadata.projectName ?? "(미작성)";
  const planDate = draft.compileDate ?? draft.planDate ?? metadata.planDate ?? metadata.assessmentDate ?? kstToday();
  const supervisor = draft.supervisor ?? draft.compiler ?? responsibleNameFromSigns(draft) ?? metadata.supervisor;
  const period =
    draft.workPeriod ??
    draft.validPeriod ??
    draft.effectivePeriod ??
    metadata.workPeriod ??
    metadata.validPeriod ??
    metadata.effectivePeriod;
  // 문서번호는 받은 것만 싣는다 — 번호 체계는 현장·회사가 정하므로 지어내지 않는다
  const docNumber = draft.documentNumber ?? draft.documentId ?? "";
  const rows: Array<[string, unknown]> = [
    ["docId", document.docId],
    ["문서번호", docNumber],
    ["현장명/사업장명", siteName],
    ["작성일", planDate],
  ];
  if (!isEmptyValue(period)) rows.push(["작업기간/유효기간", period]);
  if (!isEmptyValue(supervisor)) rows.push(["작성책임자", supervisor]);
  return rows;
}

function renderMeta(input: SafetyDocumentDoclangInput): string {
  if (!input.metaRows) return keyValueTable(META_TABLE_TITLE, buildMetaRows(input.document, input.draft));
  const rows = input.metaRows.map((row): [unknown, unknown] => [row.label, isEmptyValue(row.value) ? (input.canonical ? "" : (row.placeholder ?? "")) : row.value]);
  return [input.canonical ? heading(2, META_TABLE_TITLE) : "", keyValueTable(META_TABLE_TITLE, rows)].filter(Boolean).join("\n");
}

/** 결재선 — 정본은 성명·서명·일자 칸을 손으로 채우게 비워 둔다 */
function renderApprovalChain(document: DocumentNode, draft: Record<string, unknown>, canonical = false): string {
  const chain = Array.isArray(draft.approvalChain) ? draft.approvalChain.filter((item) => item && typeof item === "object") : [];
  const blank = (placeholder: string): string => (canonical ? "" : placeholder);
  const filled = (value: unknown): boolean => value !== undefined && value !== null && value !== "";
  const rows = chain.length > 0
    ? chain.map((item) => {
        const row = item as Record<string, unknown>;
        return [row.role ?? "", filled(row.name) ? row.name : blank("(미작성)"), row.signed ? "서명" : blank("(미서명)"), filled(row.date) ? row.date : blank("(미기재)")];
      })
    // 빈 결재표의 역할·순서는 문서가 정한 결재선 — 없는 문서만 기본 세 역할
    : blankApprovalRoles(document as Parameters<typeof blankApprovalRoles>[0]).map((role) => [role, blank("(미작성)"), blank("(미서명)"), blank("(미기재)")]);
  return [canonical ? heading(2, "결재선") : "", simpleTable("결재선", ["역할", "성명", "서명", "일자"], rows)].filter(Boolean).join("\n");
}

function shouldSkipGenericSection(sec: DocumentSection): boolean {
  const keys = (sec.fields ?? []).map((field) => field.key);
  if (keys.length === 0) return false;
  if (keys.every((key) => COMMON_META_KEYS.has(key)) && /문서\s*(?:메타|정보)|사업장\s*정보/.test(sec.title)) return true;
  if (keys.every((key) => COMMON_APPROVAL_KEYS.has(key)) && /결재선/.test(sec.title)) return true;
  return false;
}

/** 공통 표(문서 정보·결재선)로 따로 그리는 절인지 — 절 본문으로는 싣지 않는다 */
export function isCommonSection(sec: DocumentSection): boolean {
  return shouldSkipGenericSection(sec);
}

/** 제목 끝 괄호가 근거 표기인지 — "(고시 §16 ① 3호)" "(건설기술진흥법)" */
const TRAILING_SOURCE = /\s*\(([^()]*(?:§|제\d+조|고시|법|규칙|KOSHA)[^()]*)\)\s*$/;

/**
 * 근거를 붙인 절 제목 — "제목 (근거)". 제목 끝에 이미 근거 괄호가 있으면 떼고 온전한 근거 표기 하나만 붙인다
 * (Markdown 본문과 정본이 같은 제목을 쓴다)
 */
export function sectionHeadingWithSource(title: string, legalSource: string | undefined): string {
  if (!legalSource) return title;
  const source = legalSource.replace(/\s+\+\s+/g, " · ");
  let base = title.replace(TRAILING_SOURCE, "");
  // 제목 끝 괄호("(별표 4 제2호)")가 근거에 그대로 들어 있으면 제목 쪽을 뗀다 — 같은 말을 두 번 싣지 않는다
  const tail = base.match(/\s*\(([^()]+)\)\s*$/);
  if (tail && source.replace(/\s+/g, "").includes(tail[1].replace(/\s+/g, ""))) base = base.slice(0, tail.index);
  return `${base} (${source})`;
}

const OWN_SECTION_NUMBER = /^\s*(\d+[\.\-)]|[①-⑳]|\([0-9]+\)|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ][\s.\-]|[가나다라마바사아자차]\.\s)/;
const ARABIC_SECTION_NUMBER = /^\s*(\d+)\.\s+/;

/**
 * 본문에 싣는 절과 그 제목(번호 포함) — 공통 표로 따로 그리는 절은 뺀다.
 * 제 번호가 없는 절에는 순서 번호를 붙이고, 제 번호가 있으면 그대로 쓴다.
 * 다만 "1. …" 꼴의 번호가 붙은 공통 절을 뺀 탓에 남은 절이 2번부터 시작하면 뺀 만큼 번호를 당긴다
 * (공통 절에 번호가 없는 서류 — 법정 서식의 번호 체계 — 는 그대로다). Markdown 본문과 정본이 같은 제목을 쓴다.
 */
export function numberedSections(sections: DocumentSection[]): Array<{ section: DocumentSection; title: string }> {
  const out: Array<{ section: DocumentSection; title: string }> = [];
  let skippedNumbered = 0;
  for (const section of sections) {
    if (shouldSkipGenericSection(section)) {
      if (ARABIC_SECTION_NUMBER.test(section.title)) skippedNumbered += 1;
      continue;
    }
    const arabic = section.title.match(ARABIC_SECTION_NUMBER);
    const shifted = arabic && skippedNumbered > 0 ? Number(arabic[1]) - skippedNumbered : 0;
    const title = shifted >= 1
      ? `${shifted}. ${section.title.slice(arabic![0].length)}`
      : OWN_SECTION_NUMBER.test(section.title) ? section.title : `${out.length + 1}. ${section.title}`;
    out.push({ section, title });
  }
  return out;
}

function renderSection(numbered: string, section: DocumentSection, draft: Record<string, unknown>, canonical = false, hidden: ReadonlySet<string> = new Set()): string {
  const custom = customXml([{ tag: CUSTOM_TAG.legalSource, value: section.legalSource }]);
  // 정본은 절 제목에 근거를 함께 적는다 (Markdown 본문·결재본과 같은 제목)
  const title = canonical ? sectionHeadingWithSource(numbered, section.legalSource) : numbered;
  const body = [heading(2, title, custom)];
  // 행 표가 대신 싣는 글 칸은 상세 표가 실리는 정본에서만 뺀다
  const shownFields = canonical ? section.fields.filter((field) => !hidden.has(field.key)) : section.fields;

  if (shownFields.length > 0) {
    body.push(keyValueTable(section.title, shownFields.map((field) => {
      const value = resolveDraftFieldValue(draft, field.key, field.label);
      return [field.label, isEmptyValue(value) ? "" : toText(value)];
    })));
  }
  if (canonical) {
    // 표 형태 값(재해자 명단·위험성평가 행 등)은 상세 표로 — 작성 안내는 정본에 싣지 않는다
    for (const field of shownFields) {
      const detail = fieldDetailTable(field.key, resolveDraftFieldValue(draft, field.key, field.label));
      if (detail) body.push(heading(3, `${field.label} 상세`), simpleTable(`${field.label} 상세`, detail.headers, detail.rows));
    }
    if (section.notes?.length) body.push(...section.notes.map((note) => textElement(note)));
    return body.filter(Boolean).join("\n");
  }

  const guideLines = section.fields
    .filter((field) => isEmptyValue(resolveDraftFieldValue(draft, field.key, field.label)) && field.inputGuide)
    .flatMap((field) => [
      `${field.label}: ${field.inputGuide}`,
      field.standardFormat ? `표준 형식: ${field.standardFormat}` : "",
      ...(field.examples ?? []).map((example) => `예시: ${toText(example)}`),
      field.checkPoints?.length ? `체크포인트: ${field.checkPoints.join(" / ")}` : "",
    ])
    .filter(Boolean);
  if (guideLines.length > 0) body.push(listElement(guideLines));

  if (section.notes?.length) body.push(...section.notes.map((note) => textElement(note)));
  return body.filter(Boolean).join("\n");
}

/** 작업 조건 칸 — 항목별 값(객체)이면 항목마다, 조건 이름 목록·글이면 한 줄로 */
export function workConditionRows(workConditions: unknown): Array<[string, unknown]> {
  if (typeof workConditions === "string") return workConditions.trim() ? [["작업 조건", workConditions.trim()]] : [];
  if (Array.isArray(workConditions)) {
    const names = workConditions.map((x) => toText(x).trim()).filter(Boolean);
    return names.length > 0 ? [["작업 조건", names.join(", ")]] : [];
  }
  if (!workConditions || typeof workConditions !== "object") return [];
  return Object.entries(workConditions as Record<string, unknown>).map(([key, value]) => [WORK_CONDITION_LABELS[key] ?? key, value]);
}

function renderWorkConditions(draft: Record<string, unknown>, canonical = false): string {
  const rows = workConditionRows(draft.workConditions);
  if (rows.length === 0) return "";
  return [canonical ? heading(2, "작업 조건") : "", keyValueTable("작업 조건", rows as Array<[unknown, unknown]>)].filter(Boolean).join("\n");
}

function renderHazards(input: SafetyDocumentDoclangInput): string {
  const title = hazardSectionTitle(input.hazards.length, input.hazardFallbackSuppressed || !!input.hazardsUndecided, input.kosha.length, input.hazardsFromWork ? input.workStepTable?.work : undefined);
  if (input.hazards.length === 0) {
    return [heading(2, title), textElement(
      input.hazardsUndecided
        ? HAZARDS_UNDECIDED_TEXT
        : input.hazardFallbackSuppressed
          ? "본 문서는 행정·선임·게시·보고 성격으로 특정 작업 위험요인을 다루지 않습니다 (위험요인 미해당)."
          : "(그래프 매핑된 Hazard 없음)",
    )].join("\n");
  }
  return [
    heading(2, title),
    simpleTable(
      input.canonical ? "식별된 위험 요소" : "위험 요소",
      HAZARD_TABLE_HEADERS,
      input.hazards.map((hazard) => [hazard.label, hazardCategoryLabel(hazard.category)]),
    ),
  ].join("\n");
}

function renderWorkSteps(input: SafetyDocumentDoclangInput): string {
  const t = input.workStepTable;
  // 서류에 이어진 조건의 조치는 작업명이 없어도 싣는다
  const conditions = mergeConditionMeasures(input.documentConditions, t?.conditions).flatMap((c) => [
    heading(3, `작업 조건 — ${c.title}`),
    listElement(c.rules.map((r) => conditionRuleLine(r))),
  ]);
  if (!t && conditions.length === 0) return "";
  return [
    ...(conditions.length > 0 ? [heading(2, CONDITION_MEASURES_TITLE), ...conditions] : []),
    ...(t
      ? [
          heading(2, t.title),
          // 공종을 정하지 못하면 행이 없다 — 빈 표 대신 그 사실(안내)만 싣는다
          ...(t.rows.length > 0 ? [simpleTable(t.title, [...t.headers, ...(t.fillColumns ?? [])], t.rows.map((row) => [row[0], row[1], row[2].join(" / "), ...(t.fillColumns ?? []).map(() => "")]))] : []),
          textElement(t.notice),
        ]
      : []),
  ].join("\n");
}

function renderControls(input: SafetyDocumentDoclangInput): string {
  // 서류에 이어진 조건의 조치(근거 조문이 붙은 것)가 실리면 재해유형에서 끌어온 대책 이름 표는 싣지 않는다
  if (input.documentConditions?.length) return "";
  if (input.canonical && input.controls.length === 0) return "";
  const headingXml = heading(2, "권장 안전대책 (ERIC-PP 위계 — 그래프 추론)");
  if (input.controls.length === 0) return [headingXml, textElement("(그래프 매핑된 Control 없음)")].join("\n");

  const rows = input.controls.slice(0, 15).map((control) => [
    CONTROL_TIER_LABELS[control.ericLevel] ?? control.ericLevel,
    control.label,
    input.directControlIris.has(control.iri) ? "" : CONTROL_GENERAL_NOTE,
  ]);
  return [
    headingXml,
    input.canonical ? "" : textElement("ERIC-PP 5계층은 제거, 대체, 공학적, 관리적, 보호구 순으로 상위 계층 통제를 우선 적용합니다."),
    simpleTable("권장 안전대책", CONTROL_TABLE_HEADERS, rows),
  ].join("\n");
}

function renderKosha(input: SafetyDocumentDoclangInput): string {
  const { headers, rows } = koshaGuideRows(input.kosha, input.workStepTable?.guides);
  const pendingNote = pendingGuideNote(input.pendingGuides);
  if (rows.length === 0) {
    if (input.canonical) return pendingNote ? [heading(2, "적용 KOSHA Guide (0건)"), textElement(pendingNote)].join("\n") : "";
    return [heading(2, "적용 KOSHA Guide (0건)"), textElement("(매핑된 KOSHA Guide 없음)"), ...(pendingNote ? [textElement(pendingNote)] : [])].join("\n");
  }
  const more = rows.length > KOSHA_ROWS_MAX ? [["...", `(외 ${rows.length - KOSHA_ROWS_MAX}건)`, ...headers.slice(2).map(() => "")]] : [];
  return [
    heading(2, `적용 KOSHA Guide (${rows.length}건)`),
    simpleTable(input.canonical ? `적용 KOSHA Guide (${rows.length}건)` : "적용 KOSHA Guide", headers, [...rows.slice(0, KOSHA_ROWS_MAX), ...more]),
    ...(pendingNote ? [textElement(pendingNote)] : []),
  ].join("\n");
}

function renderLegalBasis(input: SafetyDocumentDoclangInput): string {
  const legalBasis = input.document.legalBasis ?? [];
  if (legalBasis.length === 0) return "";
  const body = [heading(2, "법령 근거")];
  for (const iri of legalBasis) {
    const excerpt = input.legalBodyByIri.get(iri);
    body.push(heading(3, renderIri(iri), customXml([{ tag: CUSTOM_TAG.legalBasis, values: [iri] }])));
    if (excerpt) body.push(textElement(legalExcerpt(excerpt)));
  }
  if (input.legalEditionsNote) body.push(textElement(input.legalEditionsNote));
  if (input.document.penaltyOnMissing) {
    const penalties = Array.isArray(input.document.penaltyOnMissing)
      ? input.document.penaltyOnMissing
      : [input.document.penaltyOnMissing];
    body.push(heading(3, "위반 시 처벌"));
    body.push(listElement(penalties.map((penalty) => renderIri(penalty))));
  }
  return body.filter(Boolean).join("\n");
}

function renderEmergencyContacts(draft: Record<string, unknown>, canonical = false): string {
  const contacts = (draft.emergencyContacts ?? {}) as Record<string, unknown>;
  const missing = canonical ? "" : "(미기재 — 작성 필수)";
  return [
    heading(2, "비상연락망"),
    listElement([
      `소방·구급: ${contacts.fire ?? "119"}`,
      `관할 지방고용노동청: ${contacts.labor ?? missing}`,
      `응급의료기관: ${contacts.hospital ?? missing}`,
      `사업주 비상연락: ${contacts.owner ?? missing}`,
    ]),
  ].join("\n");
}

function renderWorkerNotification(draft: Record<string, unknown>): string {
  const notification = draft.workerNotification;
  if (!notification || typeof notification !== "object" || Array.isArray(notification)) return "";
  const wn = notification as Record<string, unknown>;
  return [
    heading(2, "근로자 통지"),
    listElement([
      `통지 방법: ${wn.method ?? "(미기재 — TBM·게시·서명 권장)"}`,
      `통지 일자: ${wn.date ?? "(미기재)"}`,
      `통지 증빙: ${wn.evidence ?? "(미기재)"}`,
    ]),
  ].join("\n");
}

function fieldRegion(sections: DocumentSection[], draft: Record<string, unknown>): string {
  const fields = sections.flatMap((section) => section.fields ?? []);
  if (fields.length === 0) return "";
  const items = fields.map((field: DocumentSectionField) => {
    const value = resolveDraftFieldValue(draft, field.key, field.label);
    const valueXml = isEmptyValue(value)
      ? element(TAG.value, "", { class: VALUE_CLASS_FILLABLE })
      : element(TAG.value, rawText(toText(value)));
    return element(TAG.fieldItem, element(TAG.key, rawText(field.label || field.key)) + valueXml);
  });
  return element(TAG.fieldRegion, `\n${items.join("\n")}\n`);
}

export function serializeSafetyDocumentToDoclang(input: SafetyDocumentDoclangInput): string {
  const document = input.document;
  const draft = input.draft;
  const custom = customXml([
    { tag: CUSTOM_TAG.docId, value: document.docId },
    { tag: CUSTOM_TAG.documentIri, value: document["@id"] },
    { tag: CUSTOM_TAG.documentCategory, value: input.documentCategory },
    { tag: CUSTOM_TAG.legalBasis, values: document.legalBasis ?? [] },
  ]);
  const genericSections = numberedSections(input.sections);
  const canonical = input.canonical === true;
  const hiddenFields = new Set(input.hiddenFields ?? []);
  const body = [
    metadataToHead(document),
    canonical ? "" : textElement(input.statusText),
    heading(1, document.title, custom),
    // 문서 설명은 도구가 문서 종류를 설명하는 글이라 정본 본문에는 싣지 않는다(<head> 에만)
    document.description && !canonical ? textElement(document.description) : "",
    renderMeta(input),
    renderApprovalChain(document, draft, canonical),
    renderWorkConditions(draft, canonical),
    ...genericSections.map(({ section, title }) => renderSection(title, section, draft, canonical, hiddenFields)),
    renderHazards(input),
    renderWorkSteps(input),
    renderControls(input),
    renderKosha(input),
    renderLegalBasis(input),
    renderEmergencyContacts(draft, canonical),
    renderWorkerNotification(draft),
    input.document.retention ? textElement(`보존: ${input.document.retention}`) : "",
    canonical ? "" : textElement(input.safetyDisclaimer ?? DEFAULT_SAFETY_DISCLAIMER),
    fieldRegion(genericSections.map(({ section }) => section), draft),
  ].filter(Boolean);

  const xml = `<${TAG.root} xmlns="${DOCLANG_NAMESPACE}" version="${DOCLANG_VERSION}">\n${body.join("\n")}\n</${TAG.root}>\n`;
  // 정본은 글(요소 사이의 글자)마다 결재·제출용 표기로 — 법령 기호 → 한글 표기, 도구 표기 제거. 요소·속성은 그대로
  return canonical ? xml.replace(/>([^<]+)</g, (_m, text: string) => `>${approvalText(text)}<`) : xml;
}
