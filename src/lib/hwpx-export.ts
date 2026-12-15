/**
 * hwpx-export.ts — 문서를 정본(.dclx — DocLang 아카이브)과 한글(HWPX) 파일로 저장한다
 *
 * 저장 위치: <문서 보관 폴더>/<docId>/<docId>-<YYYYMMDD-HHmmss>.{dclx,hwpx} (소유자만 읽고 쓰는 권한)
 * 한글 파일은 정본(DocLang)에서 만든다 — 글을 Markdown 으로 바꿨다가 다시 읽지 않으므로 값의 기호("10*20*30")가 서식으로 바뀌지 않는다.
 * 법정 서식 원본이 있는 문서(산업재해조사표 등)는 그 서식 파일의 칸에 정본의 값을 채운다(official-form.ts) — 서식 모양 그대로다.
 * 본문(Markdown)에서 만드는 길(saveHwpx)은 초안 항목을 그대로 옮기는 내보내기 도구가 쓴다.
 * 호스트 저장 주입 모드(createSafetyEngine)에서는 파일을 쓰지 않고 결과 파일(files)로 호스트에 넘긴다.
 */

import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getDocumentsDir } from "../config/paths.js";
import { ensureSecureDir, SAFE_FILE_MODE } from "./secure-fs.js";
import { kstIsoNow } from "./datetime-kst.js";
import { toApprovalCopy } from "./approval-copy.js";
import { docBlocksToHwpx, HWPX_MIME_TYPE, markdownToHwpx } from "./hwpx-writer.js";
import { DCLX_MIME_TYPE, packDclx } from "./dclx.js";
import { assertLocalWriteAllowed, currentHost, hostStorageLabel } from "../engine/host-context.js";
import { doclangToBlocks, type DocBlock } from "./doclang-reader.js";
import { officialFormFromDoclang } from "./official-form.js";

// ── 상수 ────────────────────────────────────────────────────────────
const SAFE_DOC_ID = /^[a-z][a-z0-9_]*$/;
const MAX_NAME_ATTEMPTS = 100;
/** 확장자별 결과 파일 형식 — 호스트 저장 주입 모드에서 넘길 때 */
const MIME_BY_EXTENSION: Record<string, string> = { hwpx: HWPX_MIME_TYPE, dclx: DCLX_MIME_TYPE };

export interface HwpxExportResult {
  /** 저장한 파일의 절대 경로 (호스트 저장 주입 모드: host-storage/file/<파일 이름> — 바이트는 결과 files 에 있다) */
  path: string;
  bytes: number;
  /** 법정 서식 원본에 채웠으면 그 서식과, 서식에 칸이 없어 넣지 못한 값 */
  officialForm?: { form: string; sourceUrl: string; notInForm: string[] };
}

/** 결재·제출용으로 정리한 본문을 HWPX 내용으로 바꾼다 */
export function buildHwpx(markdown: string, title: string): Buffer {
  return markdownToHwpx(toApprovalCopy(markdown), { title });
}

/** 정본(DocLang 문서)에서 한글 파일 내용을 만든다 — 정본에는 작성 안내·검사 상태가 없다 */
export function buildHwpxFromDoclang(documentXml: string, title?: string): Buffer {
  const read = doclangToBlocks(documentXml);
  return docBlocksToHwpx(read.blocks, { title: title?.trim() || read.title });
}

/** 문서 종류에 법정 서식 원본이 있으면 그 서식에 채우고, 없으면 정본 블록으로 한글 파일을 만든다 */
export async function buildDocumentHwpx(docId: string, documentXml: string, title?: string): Promise<{ data: Buffer; officialForm?: HwpxExportResult["officialForm"] }> {
  const filled = await officialFormFromDoclang(docId, documentXml);
  if (filled) return { data: filled.data, officialForm: { form: filled.form, sourceUrl: filled.source.url, notInForm: filled.notInForm } };
  return { data: buildHwpxFromDoclang(documentXml, title) };
}

/** 파일을 문서 보관 폴더에 새로 쓴다. 같은 초에 다시 저장해도 앞 파일을 덮어쓰지 않는다 */
async function saveDocumentBytes(docId: string, extension: string, data: Buffer, label: string): Promise<HwpxExportResult> {
  if (!SAFE_DOC_ID.test(docId)) throw new Error(`${label} 저장 불가 — docId 형식 오류: ${docId}`);
  const stamp = kstIsoNow().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  const host = currentHost();
  if (host) {
    // 같은 초에 같은 종류의 다른 문서를 만들어도 이름이 겹치지 않게 내용 SHA-256 앞 8자를 붙인다
    // (겹칠 확률은 같은 종류·같은 초 안에서 32비트 접두사가 우연히 같을 때뿐. 같은 초의 같은 내용은 같은 이름)
    const fileName = `${docId}-${stamp}-${createHash("sha256").update(data).digest("hex").slice(0, 8)}.${extension}`;
    host.addFile({ fileName, mimeType: MIME_BY_EXTENSION[extension] ?? "application/octet-stream", bytes: data, documentKind: docId });
    return { path: hostStorageLabel("file", fileName), bytes: data.length };
  }
  const dir = join(getDocumentsDir(), docId);
  await ensureSecureDir(dir);
  // 이미 있으면 번호를 붙인다
  for (let attempt = 0; attempt < MAX_NAME_ATTEMPTS; attempt += 1) {
    const path = join(dir, `${docId}-${stamp}${attempt === 0 ? "" : `-${attempt + 1}`}.${extension}`);
    try {
      assertLocalWriteAllowed(`${label} 저장`);
      await writeFile(path, data, { mode: SAFE_FILE_MODE, flag: "wx" });
      return { path, bytes: data.length };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  throw new Error(`${label} 저장 불가 — 같은 시각의 파일이 너무 많습니다`);
}

/** 본문(Markdown)을 HWPX 파일로 저장하고 경로를 돌려준다 */
export async function saveHwpx(docId: string, markdown: string, title: string): Promise<HwpxExportResult> {
  return saveDocumentBytes(docId, "hwpx", buildHwpx(markdown, title), "HWPX");
}

/** 본문 블록(적힌 글자 그대로)을 HWPX 파일로 저장한다 — Markdown 을 거치지 않아 글자 서식 기호가 지워지지 않는다 */
export async function saveHwpxFromBlocks(docId: string, blocks: DocBlock[], title: string): Promise<HwpxExportResult> {
  return saveDocumentBytes(docId, "hwpx", docBlocksToHwpx(blocks, { title }), "HWPX");
}

/** 정본(DocLang 문서)을 .dclx 로 저장한다 */
export async function saveDclx(docId: string, documentXml: string): Promise<HwpxExportResult> {
  return saveDocumentBytes(docId, "dclx", packDclx(documentXml), "정본(.dclx)");
}

/** 정본(DocLang 문서)에서 만든 한글 파일을 저장한다 — 법정 서식이 있는 문서는 그 서식 모양으로 */
export async function saveHwpxFromDoclang(docId: string, documentXml: string, title?: string): Promise<HwpxExportResult> {
  const built = await buildDocumentHwpx(docId, documentXml, title);
  const saved = await saveDocumentBytes(docId, "hwpx", built.data, "HWPX");
  return built.officialForm ? { ...saved, officialForm: built.officialForm } : saved;
}
