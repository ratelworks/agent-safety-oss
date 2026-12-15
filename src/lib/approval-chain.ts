/**
 * approval-chain.ts — 결재표에 실을 줄을 정한다
 *
 * 결재표의 역할과 순서는 문서가 정한 결재선(문서 노드의 approvalChain)이 정본이다.
 * 이름은 초안의 결재선 목록(approvalChain)에서 먼저 찾고, 없으면 그 역할의 서명 칸
 * (결재선 구획의 칸 — 결재선과 같은 순서)에서 찾는다.
 *
 * 이름이 적혀 있다는 것만으로 서명된 것으로 치지 않는다 — 서명 여부는 초안의 결재선 목록이
 * 명시한 값만 따른다. 두 곳의 이름이 다르면 결재선 목록의 이름을 싣고 확인이 필요하다고 알린다.
 */

// ── 상수 ────────────────────────────────────────────────────────────
/** 결재선 구획을 알아보는 제목 */
const APPROVAL_SECTION_TITLE = /결재선/;
/** 괄호 안에서 직함이 아닌 낱말 */
const SIGN_WORDS = new Set(["서명", "인", "(인)", "sign", "signed"]);
/** 역할 이름의 머리말을 끊는 글자 — "작성자 (안전관리자)" → "작성자", "사업주 / 안전보건관리책임자" → "사업주" */
const ROLE_HEAD_BREAK = /[\s(/]/;
/** 문서가 결재선을 정하지 않았을 때의 빈 결재표 역할 */
const DEFAULT_APPROVAL_ROLES = ["사업주", "관리감독자", "근로자대표"] as const;
/** 문서 정보의 책임자 줄을 채울 때 보는 서명 칸 — 작성자 칸이 먼저다 */
const RESPONSIBLE_SIGN_KEYS = ["compiler_sign", "principal_sign"] as const;
/** 같은 자리를 가리키는 역할 이름 묶음 — 이름이 조금 달라도 같은 줄로 본다 */
export const ROLE_GROUPS = {
  compiler: ["작성자", "보고자", "안전관리자", "보건관리자"],
  supervisor: ["관리감독자", "감독자"],
  principal: ["사업주", "대표", "현장소장", "안전보건관리책임자"],
} as const;

// ── 자료형 ──────────────────────────────────────────────────────────
export interface ApprovalRow {
  role: string;
  name?: string;
  title?: string;
  signed?: unknown;
  date?: unknown;
  [key: string]: unknown;
}

export interface ApprovalNotice {
  role: string;
  message: string;
}

export interface ApprovalResolution {
  /** 결재표에 실을 줄 — 문서 결재선의 역할 순서, 그 뒤에 초안이 따로 적은 역할 */
  rows: ApprovalRow[];
  /** 이름이 하나라도 있는가 (없으면 빈 결재표) */
  named: boolean;
  /** 초안의 결재선 목록이 꼴이 맞지 않아 풀지 않았는가 — 입력 검사가 형식 오류로 알린다 */
  malformed: boolean;
  /** 확인이 필요한 것 (두 곳의 이름이 다름) */
  notices: ApprovalNotice[];
}

interface SectionLike {
  title?: string;
  fields?: Array<{ key: string; label?: string }>;
}

interface DocumentLike {
  approvalChain?: unknown;
  sections?: SectionLike[];
}

// ── 풀이 ────────────────────────────────────────────────────────────
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function roleHead(role: string): string {
  return role.split(ROLE_HEAD_BREAK)[0] ?? role;
}

/** 문서가 정한 결재선의 역할 줄 */
export function documentApprovalRoles(doc: DocumentLike): Array<{ role: string; action?: string }> {
  if (!Array.isArray(doc.approvalChain)) return [];
  return doc.approvalChain
    .filter(isRecord)
    .filter((item) => text(item.role) !== "")
    .map((item) => ({ role: text(item.role), action: text(item.action) || undefined }));
}

/** 빈 결재표에 놓을 역할 — 문서가 정한 결재선, 없는 문서만 기본 세 역할 */
export function blankApprovalRoles(doc: DocumentLike): string[] {
  const roles = documentApprovalRoles(doc).map((item) => item.role);
  return roles.length > 0 ? roles : [...DEFAULT_APPROVAL_ROLES];
}

/** 서명 칸의 글에서 이름과 직함을 가른다 — 서명 여부는 읽지 않는다 */
export function parseSignValue(value: unknown): { name: string; title?: string } {
  // 이름 뒤 괄호가 직함·서명 표기다 — "김안전 (서명)", "황룡 (현장소장, 서명)", "김안전 (작성자 (안전관리자), 서명)"
  const raw = text(value);
  if (raw === "") return { name: "" };
  const open = raw.indexOf("(");
  const close = raw.lastIndexOf(")");
  if (open < 0 || close < open) return { name: raw };
  const name = raw.slice(0, open).trim();
  const title = raw
    .slice(open + 1, close)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "" && !SIGN_WORDS.has(part.toLowerCase()))
    .join(", ");
  return { name, title: title || undefined };
}

/**
 * 문서 정보의 책임자 줄에 쓸 이름 — 작성자·지휘자 칸이 비어 있을 때만 서명 칸에서 찾는다.
 * 작성자 서명 칸을 먼저 보고(승인자를 작성자 자리에 놓지 않게), 직함·서명 표기는 빼고 이름만 싣는다.
 */
export function responsibleNameFromSigns(draft: Record<string, unknown>): string | undefined {
  for (const key of RESPONSIBLE_SIGN_KEYS) {
    const name = parseSignValue(draft[key]).name;
    if (name !== "") return name;
  }
  return undefined;
}

/** 문서 결재선의 역할마다 이어진 서명 칸 — 결재선 구획의 칸 수가 역할 수와 같을 때만(순서대로), 아니면 빈 목록 */
export function approvalSignKeys(doc: DocumentLike): string[] {
  return signFieldKeys(doc, documentApprovalRoles(doc).length);
}

/** 결재선 구획의 칸 — 결재선 역할과 수가 같을 때만 순서대로 잇는다 */
function signFieldKeys(doc: DocumentLike, roleCount: number): string[] {
  const sections = (doc.sections ?? []).filter((sec) => APPROVAL_SECTION_TITLE.test(sec.title ?? ""));
  if (sections.length !== 1) return [];
  const keys = (sections[0].fields ?? []).map((field) => field.key);
  return keys.length === roleCount ? keys : [];
}

/** 역할 이름이 같거나 한쪽이 다른 쪽을 품는가 */
function sameRole(documentRole: string, draftRole: string): boolean {
  if (draftRole === "") return false;
  return documentRole === draftRole || documentRole.includes(draftRole) || draftRole.includes(roleHead(documentRole));
}

/** 이름은 다르지만 같은 자리인가 — "현장소장" 과 "사업주 / 안전보건관리책임자" */
function sameRoleGroup(documentRole: string, draftRole: string): boolean {
  if (draftRole === "") return false;
  return Object.values(ROLE_GROUPS).some(
    (words) => words.some((word) => documentRole.includes(word)) && words.some((word) => draftRole.includes(word)),
  );
}

/**
 * 문서 결재선과 초안(결재선 목록·서명 칸)으로 결재표의 줄을 정한다.
 * 문서에 결재선이 없으면 초안의 결재선 목록을 그대로 돌려준다.
 */
export function resolveApprovalChain(doc: DocumentLike, draft: Record<string, unknown>): ApprovalResolution {
  const given = draft.approvalChain;
  const hasGiven = given !== undefined && given !== null;
  if (hasGiven && (!Array.isArray(given) || given.some((item) => !isRecord(item) || typeof item.role !== "string"))) {
    return { rows: [], named: false, malformed: true, notices: [] };
  }
  const explicit = (hasGiven ? (given as Array<Record<string, unknown>>) : []).map((item) => ({ ...item, role: text(item.role) }) as ApprovalRow);
  const roles = documentApprovalRoles(doc);
  if (roles.length === 0) {
    return { rows: explicit, named: explicit.some((row) => text(row.name) !== ""), malformed: false, notices: [] };
  }

  const signKeys = signFieldKeys(doc, roles.length);
  // 초안의 줄을 문서 역할에 잇는다 — 이름이 같은 것부터, 남은 것은 같은 자리 묶음으로
  const used = new Set<number>();
  const matched = new Map<number, ApprovalRow>();
  for (const same of [sameRole, sameRoleGroup]) {
    roles.forEach((item, index) => {
      if (matched.has(index)) return;
      const found = explicit.findIndex((row, i) => !used.has(i) && same(item.role, row.role));
      if (found < 0) return;
      used.add(found);
      matched.set(index, explicit[found]);
    });
  }
  const notices: ApprovalNotice[] = [];
  const rows: ApprovalRow[] = roles.map((item, index) => {
    const entry = matched.get(index);
    const sign = signKeys.length > 0 ? parseSignValue(draft[signKeys[index]]) : { name: "" };
    const entryName = text(entry?.name);
    if (entryName !== "" && sign.name !== "" && entryName !== sign.name) {
      notices.push({
        role: item.role,
        message: `결재선 ${item.role} — 결재선 목록의 이름(${entryName})과 서명 칸의 이름(${sign.name})이 다릅니다. 확인이 필요합니다.`,
      });
    }
    const row: ApprovalRow = { ...(entry ?? {}), role: item.role };
    const name = entryName !== "" ? entryName : sign.name;
    if (name !== "") row.name = name;
    const title = text(entry?.title) || sign.title;
    if (title) row.title = title;
    // 서명 여부는 초안의 결재선 목록이 명시한 값만 — 이름만으로 서명된 것으로 치지 않는다
    if (entry === undefined) row.signed = false;
    return row;
  });
  const extra = explicit.filter((_, i) => !used.has(i));
  const all = [...rows, ...extra];
  return { rows: all, named: all.some((row) => text(row.name) !== ""), malformed: false, notices };
}
