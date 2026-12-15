/**
 * tbm-form.ts — 작업 전 안전점검회의(TBM) 전용 작성 화면의 자료 모델
 *
 * 화면이 다루는 값의 꼴(글 칸·위험요인 행·참석자·결재선)과, 그 값을
 *   - 생성 도구에 넘길 초안으로,
 *   - 초안 저장소에 넣을 글 값으로,
 *   - 저장된 글 값에서 다시 화면 값으로
 * 옮기는 규칙을 한곳에 둔다. 칸 이름·필수 여부·결재선의 역할과 순서는 문서 노드가 정본이고
 * 화면(브라우저)은 여기서 준 것만 그린다.
 *
 * 만든 파일(DocLang·한글)의 표가 화면 값과 같은지 대조하는 것도 여기서 한다.
 */
import { approvalSignKeys, documentApprovalRoles, parseSignValue } from "./approval-chain.js";
import { approvalText } from "./approval-copy.js";
import { doclangToBlocks } from "./doclang-reader.js";
import { fieldDetailTable } from "./field-detail.js";
import {
  applyTbmStructure,
  isParticipantsNote,
  TBM_ATTENDEES_KEY,
  TBM_DOC_ID,
  TBM_LEGACY_FIELDS,
  TBM_PARTICIPANTS_KEY,
  TBM_ROWS_KEY,
  TBM_ROW_COLUMNS,
  type TbmRow,
} from "./tbm-record.js";
import { unzip } from "./zip.js";

// ── 상수 ────────────────────────────────────────────────────────────
/** 화면이 글 한 칸으로 다루는 칸 */
export const TBM_TEXT_KEYS = [
  "todayWork",
  "siteName",
  "tbmDate",
  "presenter",
  "crew",
  "keyControl",
  "workerProposals",
  "proposalResponse",
  "documentNumber",
  "compiler",
  "compileDate",
] as const;
/** 회의 일시 칸 — 화면의 날짜·시각 입력값(…T…)을 문서에는 빈칸으로 띄워 싣는다 */
const DATETIME_KEY = "tbmDate";
const DATETIME_INPUT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;
/** 결재표의 열 — 정본의 결재표와 같다 */
const APPROVAL_HEADERS = ["역할", "성명", "서명", "일자"] as const;
/** 화면에서 받는 값의 상한 — 넘는 값은 받지 않는다 */
const MAX_ROWS = 200;
const MAX_ATTENDEES = 500;
const MAX_TEXT_LENGTH = 20_000;
/** 한글 파일의 본문 */
const HWPX_SECTION_ENTRY = "Contents/section0.xml";
const LINE_BREAK = /\r?\n/;

// ── 자료형 ──────────────────────────────────────────────────────────
interface SectionLike {
  title?: string;
  fields?: Array<{ key: string; label?: string; required?: boolean }>;
}

interface DocumentLike {
  docId?: string;
  title?: string;
  approvalChain?: unknown;
  sections?: SectionLike[];
}

export interface TbmFormSchema {
  docId: string;
  title: string;
  /** 칸 이름과 필수 여부 — 문서 노드의 값 그대로 */
  fields: Record<string, { label: string; required: boolean }>;
  /** 위험요인 표의 열(순서대로) */
  rowColumns: Array<{ key: string; label: string }>;
  /** 참석자 표의 열 이름(번호·성명·서명) */
  attendeeHeaders: string[];
  /** 결재선 — 문서가 정한 역할과 순서. signKey 는 그 역할의 서명 칸(이을 수 없으면 null) */
  approval: Array<{ role: string; action?: string; signKey: string | null }>;
}

export interface TbmFormState {
  /** 글 칸과 서명 칸의 값 */
  values: Record<string, string>;
  rows: TbmRow[];
  /** 참석자 성명 — 빈 글은 손으로 적을 빈 줄 */
  attendees: string[];
  /** 표가 대신하지 못해 적힌 글 그대로 남긴 칸(이전에 글로 적어 둔 위험요인·명단 등) */
  loose: Record<string, string>;
  /** 확인이 필요한 것 */
  notices: string[];
}

export interface TbmOutputCheck {
  ok: boolean;
  lines: string[];
}

type Table = string[][];

// ── 풀이 ────────────────────────────────────────────────────────────
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.slice(0, MAX_TEXT_LENGTH) : "";
}

const blank = (value: unknown): boolean => typeof value !== "string" || value.trim() === "";

/** 문서 노드에서 화면이 쓸 틀을 뽑는다 */
export function tbmFormSchema(doc: DocumentLike): TbmFormSchema {
  const fields: TbmFormSchema["fields"] = {};
  for (const section of doc.sections ?? []) {
    for (const field of section.fields ?? []) fields[field.key] = { label: field.label ?? field.key, required: field.required === true };
  }
  const sample: TbmRow = { hazard: "", riskDecision: "", improvement: "", result: "" };
  const rowHeaders = fieldDetailTable(TBM_ROWS_KEY, [sample])?.headers ?? [];
  const attendeeHeaders = fieldDetailTable(TBM_ATTENDEES_KEY, [{ no: 1, name: "", signed: false }])?.headers ?? [];
  const signKeys = approvalSignKeys(doc);
  return {
    docId: doc.docId ?? TBM_DOC_ID,
    title: doc.title ?? "",
    fields,
    rowColumns: TBM_ROW_COLUMNS.map((column, index) => ({ key: column.key, label: rowHeaders[index] ?? column.key })),
    attendeeHeaders,
    approval: documentApprovalRoles(doc).map((item, index) => ({ ...item, signKey: signKeys[index] ?? null })),
  };
}

/** 칸의 이름(사람이 읽는 이름) — 틀에 없는 칸은 키 그대로 */
export function tbmLabelOf(schema: TbmFormSchema): (field: string) => string {
  return (field) => schema.fields[field]?.label ?? field;
}

/** 틀이 아는 서명 칸 */
function signKeysOf(schema: TbmFormSchema): string[] {
  return schema.approval.map((item) => item.signKey).filter((key): key is string => key !== null);
}

/**
 * 저장돼 있던 값(글)이나 자동 채움 값을 화면 값으로 옮긴다.
 * 글로 적어 둔 위험요인은 줄 수가 같을 때만 행으로 묶이고, 묶이지 않은 글은 loose 에 그대로 남는다.
 */
export function tbmFormState(schema: TbmFormSchema, saved: Record<string, unknown>): TbmFormState {
  const draft: Record<string, unknown> = { ...saved };
  const givenParticipants = draft[TBM_PARTICIPANTS_KEY];
  const structure = applyTbmStructure(TBM_DOC_ID, draft, tbmLabelOf(schema));
  const values: Record<string, string> = {};
  for (const key of [...TBM_TEXT_KEYS, ...signKeysOf(schema)]) values[key] = textOf(draft[key]);
  const attendees = Array.isArray(draft[TBM_ATTENDEES_KEY])
    ? (draft[TBM_ATTENDEES_KEY] as unknown[]).map((item) => (isRecord(item) ? textOf(item.name) : ""))
    : [];
  const loose: Record<string, string> = {};
  for (const field of TBM_LEGACY_FIELDS) {
    if (!structure.hiddenFields.includes(field) && !blank(draft[field])) loose[field] = textOf(draft[field]);
  }
  // 명단 글 — 사람이 따로 적은 글만 남긴다(참석자 표에서 만든 말은 표가 대신한다)
  if (!blank(givenParticipants) && !isParticipantsNote(givenParticipants)) loose[TBM_PARTICIPANTS_KEY] = textOf(givenParticipants);
  // 참석자 성명 칸에 목록이 아닌 글이 있으면 지우지 않고 남긴다
  if (typeof draft[TBM_ATTENDEES_KEY] === "string" && !blank(draft[TBM_ATTENDEES_KEY])) loose[TBM_ATTENDEES_KEY] = textOf(draft[TBM_ATTENDEES_KEY]);
  return { values, rows: structure.linked ? structure.rows : [], attendees, loose, notices: structure.notices.map((notice) => notice.message) };
}

/**
 * 화면이 보낸 값을 생성 도구의 초안으로 옮긴다 — 틀이 아는 칸만 받고, 꼴이 맞지 않는 값은 버린다.
 * 빈 위험요인 행은 싣지 않는다. 참석자의 빈 줄은 손으로 적을 자리라 그대로 둔다.
 */
export function tbmDraftFromForm(schema: TbmFormSchema, input: unknown): Record<string, unknown> {
  const source = isRecord(input) ? input : {};
  const values = isRecord(source.values) ? source.values : {};
  const loose = isRecord(source.loose) ? source.loose : {};
  const draft: Record<string, unknown> = {};
  for (const key of [...TBM_TEXT_KEYS, ...signKeysOf(schema)]) {
    const value = textOf(values[key]);
    if (value.trim() === "") continue;
    const stamp = key === DATETIME_KEY ? DATETIME_INPUT.exec(value.trim()) : null;
    draft[key] = stamp ? `${stamp[1]} ${stamp[2]}` : value;
  }
  for (const key of [...TBM_LEGACY_FIELDS, TBM_PARTICIPANTS_KEY]) {
    if (!blank(loose[key])) draft[key] = textOf(loose[key]);
  }
  const rows = (Array.isArray(source.rows) ? source.rows.slice(0, MAX_ROWS) : [])
    .filter(isRecord)
    .map((item) => Object.fromEntries(TBM_ROW_COLUMNS.map((column) => [column.key, textOf(item[column.key])])) as TbmRow)
    .filter((row) => TBM_ROW_COLUMNS.some((column) => row[column.key].trim() !== ""));
  if (rows.length > 0) draft[TBM_ROWS_KEY] = rows;
  const attendees = (Array.isArray(source.attendees) ? source.attendees.slice(0, MAX_ATTENDEES) : []).map((name) => textOf(name).trim());
  if (attendees.length > 0) draft[TBM_ATTENDEES_KEY] = attendees;
  else if (!blank(loose[TBM_ATTENDEES_KEY])) draft[TBM_ATTENDEES_KEY] = textOf(loose[TBM_ATTENDEES_KEY]);
  return draft;
}

/**
 * 초안을 저장소에 넣을 글 값으로 옮긴다. 저장소는 앞서 저장한 값에 새 값을 덮어 합치므로,
 * 화면이 다루는 칸은 비어 있어도 빈 글로 모두 적는다(지운 값이 되살아나지 않게).
 * 행 목록·참석자 목록은 글로 담고, 같은 내용을 글로 받는 기존 칸도 함께 채워 둔다.
 */
export function tbmSavedValues(schema: TbmFormSchema, draft: Record<string, unknown>): Record<string, string> {
  const filled: Record<string, unknown> = structuredClone(draft);
  applyTbmStructure(TBM_DOC_ID, filled);
  const out: Record<string, string> = {};
  for (const key of [...TBM_TEXT_KEYS, ...signKeysOf(schema), ...TBM_LEGACY_FIELDS, TBM_PARTICIPANTS_KEY]) out[key] = textOf(filled[key]);
  const rows = filled[TBM_ROWS_KEY];
  out[TBM_ROWS_KEY] = Array.isArray(rows) && rows.length > 0 ? JSON.stringify(rows) : "";
  const attendees = filled[TBM_ATTENDEES_KEY];
  out[TBM_ATTENDEES_KEY] = Array.isArray(attendees)
    ? JSON.stringify(attendees.map((item) => (isRecord(item) ? textOf(item.name) : textOf(item))))
    : textOf(attendees);
  return out;
}

// ── 만든 파일 대조 ───────────────────────────────────────────────────
/** 칸의 글을 견준다 — 줄마다 앞뒤 빈칸을 떼고, 정본이 쓰는 결재·제출용 표기로 맞춘다 */
function cell(value: unknown): string {
  const text = value === undefined || value === null ? "" : String(value);
  return approvalText(text).split(LINE_BREAK).map((line) => line.trim()).join("\n").trim();
}

const sameRow = (a: string[], b: string[]): boolean => a.length === b.length && a.every((value, index) => cell(value) === cell(b[index]));

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_whole, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_whole, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, "&");
}

/** DocLang 문서의 표 — 첫 줄이 머리 줄 */
function doclangTables(documentXml: string): Table[] {
  const tables: Table[] = [];
  for (const block of doclangToBlocks(documentXml).blocks) if (block.kind === "table") tables.push(block.rows);
  return tables;
}

/** 한글 파일의 표 — 칸 안의 문단은 줄바꿈으로 잇는다 */
function hwpxTables(file: Buffer): Table[] {
  const section = unzip(file).get(HWPX_SECTION_ENTRY);
  if (!section) return [];
  return [...section.toString("utf8").matchAll(/<hp:tbl\b[\s\S]*?<\/hp:tbl>/g)].map((tbl) =>
    [...tbl[0].matchAll(/<hp:tr\b[\s\S]*?<\/hp:tr>/g)].map((tr) =>
      [...tr[0].matchAll(/<hp:tc\b[\s\S]*?<\/hp:tc>/g)].map((tc) =>
        [...tc[0].matchAll(/<hp:p\b[\s\S]*?<\/hp:p>/g)]
          .map((p) => [...p[0].matchAll(/<hp:t(?:\s[^>]*)?>([\s\S]*?)<\/hp:t>/g)].map((t) => unescapeXml(t[1] ?? "")).join(""))
          .join("\n"),
      ),
    ),
  );
}

interface Expected {
  name: string;
  headers: string[];
  rows: string[][];
  /** 견줄 열 — 없으면 모든 열 */
  columns?: number[];
}

/** 초안이 만들어야 하는 표 — 위험요인·참석자·결재선 */
function expectedTables(schema: TbmFormSchema, draft: Record<string, unknown>): Expected[] {
  const filled: Record<string, unknown> = structuredClone(draft);
  applyTbmStructure(TBM_DOC_ID, filled);
  const out: Expected[] = [];
  const asText = (rows: unknown[][]): string[][] => rows.map((row) => row.map((value) => (value === undefined || value === null ? "" : String(value))));
  const rowTable = fieldDetailTable(TBM_ROWS_KEY, filled[TBM_ROWS_KEY]);
  if (rowTable) out.push({ name: "위험요인 표", headers: rowTable.headers, rows: asText(rowTable.rows) });
  const attendeeTable = fieldDetailTable(TBM_ATTENDEES_KEY, filled[TBM_ATTENDEES_KEY]);
  if (attendeeTable) out.push({ name: "참석자 표", headers: attendeeTable.headers, rows: asText(attendeeTable.rows) });
  // 결재선 — 역할과 성명만 견준다(서명·일자는 손으로 채우는 칸)
  if (schema.approval.length > 0) {
    out.push({
      name: "결재선",
      headers: [...APPROVAL_HEADERS],
      rows: schema.approval.map((item) => [item.role, item.signKey ? parseSignValue(filled[item.signKey]).name : "", "", ""]),
      columns: [0, 1],
    });
  }
  return out;
}

/** 표 하나를 견준다 — 같으면 null, 다르면 다른 점 한 줄 */
function difference(expected: Expected, tables: Table[]): string | null {
  const found = tables.find((table) => table.length > 0 && sameRow(table[0], expected.headers));
  if (!found) return "표가 없습니다";
  const body = found.slice(1);
  if (body.length !== expected.rows.length) return `화면 ${expected.rows.length}줄 · 파일 ${body.length}줄`;
  const pick = (row: string[]): string[] => (expected.columns ? expected.columns.map((index) => row[index] ?? "") : row);
  const at = expected.rows.findIndex((row, index) => !sameRow(pick(row), pick(body[index])));
  return at < 0 ? null : `${at + 1}번째 줄이 화면과 다릅니다`;
}

/**
 * 만든 파일의 표(위험요인·참석자·결재선)가 화면 값과 같은 줄 수·같은 순서·같은 글인지 대조한다.
 * 한글 파일은 넘겨받았을 때만 본다.
 */
export function checkTbmOutput(
  schema: TbmFormSchema,
  draft: Record<string, unknown>,
  output: { documentXml: string; hwpx?: Buffer },
): TbmOutputCheck {
  const files: Array<{ label: string; tables: Table[] }> = [{ label: "DocLang", tables: doclangTables(output.documentXml) }];
  if (output.hwpx) files.push({ label: "한글", tables: hwpxTables(output.hwpx) });
  const lines: string[] = [];
  let ok = true;
  for (const expected of expectedTables(schema, draft)) {
    const problems = files
      .map((file) => ({ label: file.label, problem: difference(expected, file.tables) }))
      .filter((item): item is { label: string; problem: string } => item.problem !== null);
    if (problems.length === 0) {
      lines.push(`${expected.name} ${expected.rows.length}줄 — 화면과 같습니다 (${files.map((file) => file.label).join("·")})`);
    } else {
      ok = false;
      for (const item of problems) lines.push(`${expected.name} — ${item.label} 파일: ${item.problem}. 확인이 필요합니다.`);
    }
  }
  return { ok, lines };
}
