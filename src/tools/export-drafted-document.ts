/**
 * export_drafted_document
 *
 * generate_safety_document 또는 사용자가 작성한 draft 를 표현 포맷(html/markdown)으로
 * 결정론적 변환. 의존성 0 — Node 표준 라이브러리만 사용. HWPX(한글)는 파일로 저장한다. PDF 는 HTML 을 브라우저에서 인쇄.
 *
 * 적은 글은 글자 그대로 싣는다 — Markdown 은 서식 기호를 감싸고, 한글 파일은 Markdown 을 거치지 않고 본문 블록에서 바로 만든다
 * (별표·밑줄·세로선·줄 첫머리의 # - > 가 서식으로 읽혀 지워지거나 표의 칸이 밀리지 않게).
 * 객체 목록 값(위험요인별 정리·참석자 등)은 세 형식 모두 표로 싣는다.
 *
 * docs/LEGAL-DUTY-LIFECYCLE.md §1.2 작성 + §1.4 결재 (서명·결재선 포함 표현).
 */
import { z } from "zod";
import type { ToolDefinition, McpToolResult } from "../lib/types.js";
import { findDoc } from "../lib/master-loader.js";
import { escapeHtml } from "../lib/html-escape.js";
import { saveHwpxFromBlocks } from "../lib/hwpx-export.js";
import { cellText, escapeLine, type DocBlock } from "../lib/doclang-reader.js";
import { approvalText } from "../lib/approval-copy.js";
import { fieldDetailTable } from "../lib/field-detail.js";

// ── 상수 ────────────────────────────────────────────────────────────
/** 결재표 머리 줄 */
const APPROVAL_HEADERS = ["역할", "성명", "직책", "서명", "일자"];
const SIGNED_TEXT = "✅ 서명";
const UNSIGNED_TEXT = "(미서명)";
const APPROVAL_TITLE = "결재선";

const inputSchema = z.object({
  docId: z.string().describe("법정문서 docId (제목·메타 자동 보강용)"),
  draft: z.record(z.string(), z.unknown()).describe("작성된 draft (key: value). generate_safety_document 의 출력 그대로 가능"),
  format: z.enum(["html", "markdown", "hwpx"]).default("html").describe("출력 포맷. hwpx 는 한글 파일로 저장하고 파일 경로를 돌려줌 (PDF 는 HTML 을 브라우저에서 인쇄)"),
  includeApprovalChain: z.boolean().default(true).describe("결재선 표시 (draft.approvalChain)"),
});

type Input = z.infer<typeof inputSchema>;

function valueToString(v: unknown): string {
  if (v === null || v === undefined) return "(미입력)";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map((x) => valueToString(x)).join(", ");
  if (typeof v === "object") return JSON.stringify(v, null, 2);
  return String(v);
}

/** 표의 칸 글 — 비어 있으면 빈 칸 */
function cellString(v: unknown): string {
  return v === null || v === undefined ? "" : valueToString(v);
}

/** 결재표의 줄(머리 줄 제외) — 결재선이 목록이 아니거나 싣지 않기로 했으면 null */
function approvalRows(args: Input): string[][] | null {
  if (!args.includeApprovalChain || !Array.isArray(args.draft.approvalChain)) return null;
  return (args.draft.approvalChain as unknown[]).map((item) => {
    const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    return [cellString(row.role), cellString(row.name), cellString(row.title), row.signed ? SIGNED_TEXT : UNSIGNED_TEXT, cellString(row.date)];
  });
}

/** 본문에 싣는 칸 — 결재선과 밑줄로 시작하는 내부 값은 뺀다 */
function bodyFields(args: Input): Array<{ key: string; value: unknown; table: { headers: string[]; rows: string[][] } | null }> {
  return Object.entries(args.draft)
    .filter(([key]) => key !== "approvalChain" && !key.startsWith("_"))
    .map(([key, value]) => {
      const detail = fieldDetailTable(key, value);
      return { key, value, table: detail ? { headers: detail.headers, rows: detail.rows.map((row) => row.map(cellString)) } : null };
    });
}

const markdownRow = (cells: string[]): string => `| ${cells.map(cellText).join(" | ")} |`;
const markdownTable = (headers: string[], rows: string[][]): string[] => [markdownRow(headers), `|${headers.map(() => "------").join("|")}|`, ...rows.map(markdownRow)];

function renderMarkdown(args: Input): string {
  const doc = findDoc(args.docId);
  const lines: string[] = [];
  lines.push(`# ${doc?.title ?? args.docId}`);
  lines.push("");
  if (doc?.purpose) {
    lines.push(`> ${doc.purpose}`);
    lines.push("");
  }
  lines.push(`**docId**: \`${args.docId}\``);
  if (doc) {
    lines.push(`**법령근거**: ${doc.legalRef.join(", ")}`);
    if (doc.submitTo) lines.push(`**제출처**: ${doc.submitTo}`);
    if (doc.retention) lines.push(`**보관**: ${doc.retention}`);
  }
  lines.push("");
  lines.push("---");
  lines.push("");

  // 본문 (approvalChain 제외하고 출력)
  for (const field of bodyFields(args)) {
    lines.push(`## ${field.key}`);
    lines.push("");
    if (field.table) lines.push(...markdownTable(field.table.headers, field.table.rows));
    else lines.push(valueToString(field.value).split("\n").map(escapeLine).join("\n"));
    lines.push("");
  }

  // 결재선
  const approval = approvalRows(args);
  if (approval) {
    lines.push("---");
    lines.push("");
    lines.push(`## ${APPROVAL_TITLE}`);
    lines.push("");
    lines.push(...markdownTable(APPROVAL_HEADERS, approval));
  }
  return lines.join("\n");
}

/** 한글 파일에 싣는 본문 블록 — 글은 적힌 글자 그대로, 법령 기호만 결재용 표기로 바꾼다 */
function renderBlocks(args: Input): DocBlock[] {
  const doc = findDoc(args.docId);
  const text = (value: string): DocBlock => ({ kind: "text", text: approvalText(value) });
  const table = (caption: string, headers: string[], rows: string[][]): DocBlock => ({
    kind: "table",
    caption,
    pair: false,
    rows: [headers, ...rows].map((row) => row.map(approvalText)),
  });
  const blocks: DocBlock[] = [{ kind: "heading", level: 1, text: approvalText(doc?.title ?? args.docId) }];
  blocks.push(text(`docId: ${args.docId}`));
  if (doc) {
    blocks.push(text(`법령근거: ${doc.legalRef.join(", ")}`));
    if (doc.submitTo) blocks.push(text(`제출처: ${doc.submitTo}`));
    if (doc.retention) blocks.push(text(`보관: ${doc.retention}`));
  }
  for (const field of bodyFields(args)) {
    blocks.push({ kind: "heading", level: 2, text: field.key });
    if (field.table) blocks.push(table("", field.table.headers, field.table.rows));
    else for (const line of valueToString(field.value).split("\n")) if (line.trim() !== "") blocks.push(text(line));
  }
  const approval = approvalRows(args);
  if (approval) {
    blocks.push({ kind: "heading", level: 2, text: APPROVAL_TITLE });
    blocks.push(table("", APPROVAL_HEADERS, approval));
  }
  return blocks;
}

function renderHtml(args: Input): string {
  const doc = findDoc(args.docId);
  const css = `
<style>
  body { font-family: 'Malgun Gothic', sans-serif; max-width: 880px; margin: 2rem auto; padding: 1rem; line-height: 1.6; color: #1a1a1a; }
  h1 { border-bottom: 2px solid #1a1a1a; padding-bottom: .5rem; }
  h2 { margin-top: 1.5rem; color: #333; border-left: 4px solid #1a1a1a; padding-left: .6rem; }
  .meta { background: #f5f5f5; border-left: 3px solid #888; padding: .8rem 1rem; font-size: .9rem; margin: 1rem 0; }
  .meta strong { color: #555; }
  .field { margin: .8rem 0; padding: .6rem .8rem; background: #fafafa; border-left: 2px solid #ddd; }
  .field-key { font-weight: 600; color: #555; }
  .field-value { white-space: pre-wrap; margin-top: .3rem; }
  .approval { margin-top: 2rem; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #ccc; padding: .5rem .8rem; text-align: left; }
  th { background: #f0f0f0; }
  td { white-space: pre-wrap; }
  .signed { color: #0a0; font-weight: 600; }
  .unsigned { color: #888; font-style: italic; }
  .footer { margin-top: 3rem; font-size: .8rem; color: #999; text-align: center; border-top: 1px solid #eee; padding-top: 1rem; }
</style>
`.trim();

  const meta: string[] = [];
  meta.push(`<strong>docId:</strong> <code>${escapeHtml(args.docId)}</code>`);
  if (doc) {
    meta.push(`<strong>법령근거:</strong> ${escapeHtml(doc.legalRef.join(", "))}`);
    if (doc.submitTo) meta.push(`<strong>제출처:</strong> ${escapeHtml(doc.submitTo)}`);
    if (doc.retention) meta.push(`<strong>보관:</strong> ${escapeHtml(doc.retention)}`);
    if (doc.purpose) meta.push(`<strong>목적:</strong> ${escapeHtml(doc.purpose)}`);
  }

  const fields: string[] = [];
  for (const field of bodyFields(args)) {
    const body = field.table
      ? `<table><thead><tr>${field.table.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${field.table.rows
          .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`
      : `<div class="field-value">${escapeHtml(valueToString(field.value))}</div>`;
    fields.push(`<div class="field"><div class="field-key">${escapeHtml(field.key)}</div>${body}</div>`);
  }

  let approvalHtml = "";
  if (args.includeApprovalChain && Array.isArray(args.draft.approvalChain)) {
    const rows = (args.draft.approvalChain as any[])
      .map(
        (r) => `<tr><td>${escapeHtml(r.role ?? "")}</td><td>${escapeHtml(r.name ?? "")}</td><td>${escapeHtml(r.title ?? "")}</td><td class="${r.signed ? "signed" : "unsigned"}">${r.signed ? "✅ 서명" : "(미서명)"}</td><td>${escapeHtml(r.date ?? "")}</td></tr>`,
      )
      .join("\n");
    approvalHtml = `
<div class="approval">
  <h2>결재선</h2>
  <table>
    <thead><tr><th>역할</th><th>성명</th><th>직책</th><th>서명</th><th>일자</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</div>
`;
  }

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(doc?.title ?? args.docId)}</title>
${css}
</head>
<body>
<h1>${escapeHtml(doc?.title ?? args.docId)}</h1>
<div class="meta">${meta.join(" · ")}</div>
${fields.join("\n")}
${approvalHtml}
<div class="footer">agent-safety-oss · 황룡건설(주) 제공 · ㈜라텔웍스 개발</div>
</body>
</html>`;
}

async function handler(rawInput: unknown): Promise<McpToolResult> {
  const args = inputSchema.parse(rawInput);
  const title = findDoc(args.docId)?.title ?? args.docId;
  if (args.format === "hwpx") {
    const file = await saveHwpxFromBlocks(args.docId, renderBlocks(args), title);
    return {
      content: [{ type: "text", text: `HWPX(한글) 파일을 저장했습니다.\n\n- 파일: ${file.path}\n- 크기: ${file.bytes} bytes\n\n한글에서 열어 내용과 서식을 확인한 뒤 사용하세요.` }],
      structuredContent: { docId: args.docId, format: args.format, title, hwpxPath: file.path, hwpxBytes: file.bytes },
    };
  }
  const output = args.format === "html" ? renderHtml(args) : renderMarkdown(args);
  return {
    content: [{ type: "text", text: output }],
    structuredContent: {
      docId: args.docId,
      format: args.format,
      length: output.length,
      title: findDoc(args.docId)?.title ?? args.docId,
      nextActions: [
        "HTML 결과를 브라우저로 열어 인쇄 → PDF 변환 가능",
        "한글 파일이 필요하면 format: \"hwpx\" 로 다시 호출",
        `\`get_retention_status({docId: \"${args.docId}\", compileDate: \"YYYY-MM-DD\"})\` 로 보관·갱신 추적`,
      ],
    },
  };
}

export const exportDraftedDocumentTool: ToolDefinition = {
  name: "export_drafted_document",
  title: "작성문서 출력 (HTML / Markdown)",
  description:
    "draft 를 표현 포맷(html/markdown)으로 결정론적 변환. 결재선·메타·법령근거 자동 포함. 의존성 0 (Node 표준만). PDF 는 HTML → 브라우저 인쇄. format=hwpx 는 한글 파일로 저장.",
  inputSchema,
  handler,
};
