/**
 * tbm-record.ts — 작업 전 안전점검회의(TBM) 초안의 행 구조
 *
 * 공유해야 하는 네 가지(파악한 유해·위험 요인, 위험성 수준 결정 결과, 개선대책 수립 내용, 이행 결과 —
 * 산업안전보건법 시행규칙 제37조의3 제2호)를 위험요인 한 건이 한 행인 표로 다룬다.
 *
 * - 행 목록(tbmRows)이 있으면 그것이 정본이다.
 * - 행 목록 없이 글 칸 세 개만 있으면, 세 칸의 줄 수가 같을 때만 줄 순서대로 행으로 묶는다.
 *   줄 수가 다르면 어느 줄이 어느 줄과 짝인지 알 수 없으므로 묶지 않고 확인이 필요하다고 알린다.
 * - 참석자 성명 목록(attendees)은 사람마다 빈 서명 칸을 둔 표가 된다. 서명은 자필이라 채우지 않는다.
 *
 * 화면·Markdown·DocLang·한글 파일이 모두 이 구조를 쓴다(표는 공용 상세 표 규칙으로 그린다).
 */

// ── 상수 ────────────────────────────────────────────────────────────
export const TBM_DOC_ID = "daily_tbm";
export const TBM_ROWS_KEY = "tbmRows";
export const TBM_ATTENDEES_KEY = "attendees";
export const TBM_PARTICIPANTS_KEY = "participants";
/** 행의 열 — 순서가 표의 열 순서다. field 는 같은 내용을 글로 받는 기존 칸 */
export const TBM_ROW_COLUMNS = [
  { key: "hazard", field: "hazardsToday" },
  { key: "riskDecision", field: "riskDecisionToday" },
  { key: "improvement", field: "improvementToday" },
  { key: "result", field: null },
] as const;
/** 행 표가 대신 싣는 글 칸 — 같은 내용을 글로 받던 기존 칸 */
export const TBM_LEGACY_FIELDS = TBM_ROW_COLUMNS.map((column) => column.field).filter((field): field is NonNullable<typeof field> => field !== null);
/** 참석자 표가 있을 때 명단 글 칸에 적어 두는 말 — 인원만 적고 서명은 자필로 남긴다 */
const PARTICIPANTS_NOTE = { head: "참석자 ", tail: "명 — 성명은 아래 표, 서명은 자필" } as const;
/** 글 칸으로 옮길 때 이행 결과를 개선대책 뒤에 붙이는 말 */
const RESULT_JOINER = " — 이행 결과: ";
/** 칸 안의 줄바꿈을 한 줄 글로 옮길 때 쓰는 구분 */
const INLINE_BREAK = " / ";
const LINE_BREAK = /\r?\n/;

// ── 자료형 ──────────────────────────────────────────────────────────
export type TbmRowKey = (typeof TBM_ROW_COLUMNS)[number]["key"];
export type TbmRow = Record<TbmRowKey, string>;

export interface TbmNotice {
  field: string;
  message: string;
}

export interface TbmStructure {
  /** 행으로 묶였는가 — 아니면 글 칸을 그대로 싣는다 */
  linked: boolean;
  rows: TbmRow[];
  /** 행 표가 대신 싣는 글 칸 — 본문 표에서 뺀다(값은 그대로 남는다) */
  hiddenFields: string[];
  /** 확인이 필요한 것 */
  notices: TbmNotice[];
}

// ── 풀이 ────────────────────────────────────────────────────────────
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function cellText(value: unknown): string {
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : String(value);
}

function isBlankRow(row: TbmRow): boolean {
  return TBM_ROW_COLUMNS.every((column) => row[column.key].trim() === "");
}

/** 글 한 칸을 줄로 — 가운데 빈 줄은 남기고 끝의 빈 줄만 버린다 */
function splitLines(value: unknown): string[] {
  if (typeof value !== "string" || value.trim() === "") return [];
  const lines = value.split(LINE_BREAK).map((line) => line.trim());
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function oneLine(value: string): string {
  return value.split(LINE_BREAK).map((part) => part.trim()).filter(Boolean).join(INLINE_BREAK);
}

/** 참석자 표가 있을 때 명단 글 칸에 적는 말 */
export function participantsNote(named: number): string {
  return `${PARTICIPANTS_NOTE.head}${named}${PARTICIPANTS_NOTE.tail}`;
}

/** 명단 글 칸의 글이 참석자 표에서 만든 말인가 — 사람이 따로 적은 명단과 가른다 */
export function isParticipantsNote(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const text = value.trim();
  if (!text.startsWith(PARTICIPANTS_NOTE.head) || !text.endsWith(PARTICIPANTS_NOTE.tail)) return false;
  return /^\d+$/.test(text.slice(PARTICIPANTS_NOTE.head.length, text.length - PARTICIPANTS_NOTE.tail.length));
}

/**
 * 목록을 글로 담은 값("[…]")이면 목록으로 되돌린다 — 저장한 초안은 값이 모두 글이라
 * 행 목록·참석자 목록이 글로 들어온다. 목록으로 읽히지 않는 글은 그대로 둔다.
 */
function listValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (!text.startsWith("[")) return value;
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : value;
  } catch {
    return value;
  }
}

/** 행 목록 값을 행으로 — 객체 목록이 아니면 null */
function readRows(value: unknown): TbmRow[] | null {
  if (!Array.isArray(value) || !value.every(isRecord)) return null;
  return value
    .map((item) => Object.fromEntries(TBM_ROW_COLUMNS.map((column) => [column.key, cellText(item[column.key])])) as TbmRow)
    .filter((row) => !isBlankRow(row));
}

/** 행 목록에서 글 칸 한 개의 글을 만든다 — 한 행이 한 줄 */
function fieldTextFromRows(rows: TbmRow[], field: string): string {
  return rows
    .map((row) => {
      if (field === "improvementToday") {
        const improvement = oneLine(row.improvement);
        const result = oneLine(row.result);
        return result === "" ? improvement : `${improvement}${RESULT_JOINER}${result}`;
      }
      const column = TBM_ROW_COLUMNS.find((item) => item.field === field);
      return column ? oneLine(row[column.key]) : "";
    })
    .join("\n");
}

/** 같은 글인가 — 줄마다 앞뒤 빈칸과 글 전체의 앞뒤 빈 줄은 견주지 않는다(저장소가 글의 앞뒤를 다듬는다) */
function sameText(a: unknown, b: string): boolean {
  return splitLines(a).join("\n").trim() === splitLines(b).join("\n").trim();
}

/** 참석자 성명 목록을 표의 행으로 — 번호·성명·빈 서명 칸 */
function attendeeRows(value: unknown): Array<{ no: number; name: string; signed: false }> | null {
  if (!Array.isArray(value)) return null;
  const names = value.map((item) => (isRecord(item) ? cellText(item.name) : cellText(item)).trim());
  return names.map((name, index) => ({ no: index + 1, name, signed: false as const }));
}

/**
 * TBM 초안을 행 구조로 정리한다 — 초안을 고친다(행 목록·참석자 표, 비어 있는 글 칸 채움).
 * 다른 문서의 초안은 건드리지 않는다. labelOf 는 알림 문구에 쓸 칸 이름(없으면 칸의 키 그대로).
 */
export function applyTbmStructure(docId: string, draft: Record<string, unknown>, labelOf: (field: string) => string = (field) => field): TbmStructure {
  const none: TbmStructure = { linked: false, rows: [], hiddenFields: [], notices: [] };
  if (docId !== TBM_DOC_ID) return none;
  const notices: TbmNotice[] = [];
  const legacyFields = TBM_LEGACY_FIELDS;
  for (const key of [TBM_ROWS_KEY, TBM_ATTENDEES_KEY]) {
    const listed = listValue(draft[key]);
    if (listed !== draft[key]) draft[key] = listed;
  }

  // 참석자 — 성명 목록이면 표로, 명단 글 칸이 비어 있으면 인원만 적어 둔다(서명은 자필이라 채우지 않는다)
  const attendees = attendeeRows(draft[TBM_ATTENDEES_KEY]);
  if (attendees && attendees.length === 0) delete draft[TBM_ATTENDEES_KEY];
  if (attendees && attendees.length > 0) {
    draft[TBM_ATTENDEES_KEY] = attendees;
    const named = attendees.filter((item) => item.name !== "").length;
    const participants = draft[TBM_PARTICIPANTS_KEY];
    if (named > 0 && (participants === undefined || participants === null || participants === "")) {
      draft[TBM_PARTICIPANTS_KEY] = participantsNote(named);
    }
  }

  // 행 목록이 정본
  const given = draft[TBM_ROWS_KEY];
  const rows = readRows(given);
  if (rows && rows.length > 0) {
    draft[TBM_ROWS_KEY] = rows;
    const hiddenFields: string[] = [];
    for (const field of legacyFields) {
      const derived = fieldTextFromRows(rows, field);
      const current = draft[field];
      if (current === undefined || current === null || current === "") {
        draft[field] = derived;
        hiddenFields.push(field);
      } else if (sameText(current, derived)) {
        hiddenFields.push(field);
      } else {
        notices.push({ field, message: `행 목록과 다른 글이 '${labelOf(field)}' 칸에 따로 있습니다 — 지우지 않고 함께 실었습니다. 확인이 필요합니다.` });
      }
    }
    return { linked: true, rows, hiddenFields, notices };
  }
  // 빈 행 목록은 없는 것과 같다 — 빈 목록을 본문에 싣지 않는다
  if (rows && rows.length === 0) delete draft[TBM_ROWS_KEY];
  if (given !== undefined && given !== null && given !== "" && !(Array.isArray(given) && given.length === 0) && !rows) {
    notices.push({ field: TBM_ROWS_KEY, message: "행 목록의 꼴이 맞지 않아 표로 싣지 않았습니다 — { hazard, riskDecision, improvement, result } 목록이어야 합니다. 확인이 필요합니다." });
  }

  // 글 칸 세 개 — 줄 수가 같을 때만 줄 순서대로 묶는다
  const lines = legacyFields.map((field) => splitLines(draft[field]));
  const counts = lines.map((list) => list.length);
  if (counts.every((count) => count === 0)) return { ...none, notices };
  if (counts.some((count) => count !== counts[0])) {
    if (counts.some((count) => count > 1)) {
      notices.push({
        field: TBM_ROWS_KEY,
        message: `위험요인 ${counts[0]}줄 · 위험성 수준 ${counts[1]}줄 · 개선대책 ${counts[2]}줄 — 줄 수가 달라 행으로 묶지 않고 칸별 글 그대로 실었습니다. 확인이 필요합니다.`,
      });
    }
    return { ...none, notices };
  }
  const linkedRows: TbmRow[] = lines[0]
    .map((_, index) => ({ hazard: lines[0][index], riskDecision: lines[1][index], improvement: lines[2][index], result: "" }))
    .filter((row) => !isBlankRow(row));
  draft[TBM_ROWS_KEY] = linkedRows;
  return { linked: true, rows: linkedRows, hiddenFields: [...legacyFields], notices };
}
