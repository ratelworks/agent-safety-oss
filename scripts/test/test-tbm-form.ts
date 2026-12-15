#!/usr/bin/env tsx
/**
 * test-tbm-form.ts — 작업 전 안전점검회의(TBM) 서류의 행 구조·결재표 회귀 시험
 *
 * 같은 초안으로 만든 실제 한글 파일(.hwpx)과 DocLang 꾸러미(.dclx)를 다시 읽어 값과 행 순서를 대조한다.
 *   1. 행 목록 — 위험요인 2행(가운데 빈 칸·칸 안 줄바꿈·특수 문자·10*20*30)이 두 파일과 Markdown 에 같은 값·같은 순서로
 *   2. 참석자 — 성명 목록이 번호·성명·빈 서명 칸의 표로. 이름을 적어도 서명한 것으로 치지 않는다
 *   3. 글 칸 — 줄 수가 같으면 줄 순서대로 행으로, 다르면 묶지 않고 확인이 필요하다고 알린다
 *   4. 결재표 — 역할·순서는 문서가 정한 결재선. 서명 칸만 있어도 이름이 빠지거나 역할이 뒤바뀌지 않고, 두 곳의 이름이 다르면 알린다
 *   5. 형식 — doclang 은 XML 글, dclx 는 꾸러미 파일, hwpx 는 두 파일
 *   6. 다른 문서 — 행 구조는 TBM 에만 적용, 빈 결재표의 역할은 문서마다 그 문서가 정한 결재선
 *   7. 내보내기 도구 — 서식 기호가 든 글이 Markdown·HTML·한글 파일에 글자 그대로
 *   8. 전용 작성 화면의 자료 모델 — 화면 값 ↔ 초안 ↔ 저장 값(글)이 오가도 행·참석자가 그대로, 묶지 못한 글은 그대로 남김
 *   9. 작성 화면 서버 — 전용 화면의 저장·검토·두 형식 내려받기(파일 대조 결과 포함)와 공통 화면의 DocLang 꾸러미
 *
 * 화면이 브라우저에서 그려지는 모습(입력 즉시 반영·인쇄·모바일)은 이 시험이 확인하지 않는다(브라우저가 있어야 한다).
 *
 * 한글 프로그램에서 실제로 열리는지는 이 시험이 확인하지 않는다(프로그램이 있어야 한다).
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// ── 상수 ────────────────────────────────────────────────────────────
// 저장 폴더는 도구를 불러오기 전에 임시 폴더로 돌린다(사용자 자료를 건드리지 않는다)
process.env.SAFETY_LOCAL_DIR = mkdtempSync(join(tmpdir(), "tbm-form-test-"));
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DOCUMENTS_DIR = join(ROOT, "src", "ontology", "graph", "nodes", "documents");
const TBM = "daily_tbm";
const ROW_HEADERS = ["위험요인", "위험성 수준 결정 결과", "개선대책", "이행 결과 (작업 전 확인)"];
const ATTENDEE_HEADERS = ["번호", "성명", "서명"];
const APPROVAL_HEADERS = ["역할", "성명", "서명", "일자"];
const PAIR_HEADERS = ["항목", "내용"];
/** 결재선이 없는 문서의 빈 결재표 역할 */
const DEFAULT_ROLES = ["사업주", "관리감독자", "근로자대표"];
const LONG_ROW_COUNT = 40;
/** 결재선 역할마다 이어진 서명 칸(결재선 순서) */
const SIGN_KEYS = ["compiler_sign", "supervisor_sign", "principal_sign"];
const VIEWER_PORT = 20000 + Math.floor(Math.random() * 20000);
const VIEWER_START_TIMEOUT_MS = 30_000;
const VIEWER_POLL_MS = 200;
const DETAIL_SHOWN = 400;

/** 필수 칸을 채운 바탕 초안 — 인명·현장은 모두 가상 */
const BASE = {
  documentNumber: "TBM-261215-01",
  siteName: "한빛 업무시설 신축공사",
  compileDate: "2026-12-15",
  compiler: "김안전",
  tbmDate: "2026-12-15 07:30",
  presenter: "박감독",
  todayWork: "A동 4층 거푸집 해체",
  keyControl: "작업 구역과 변경된 이동 경로를 함께 확인한다.",
};
const ROWS = [
  { hazard: "해체 자재 낙하 | 하부 <통행로> & 야적장", riskDecision: "", improvement: "통행로 변경\n하부 출입 통제 (10*20*30 구역)", result: "확인 전" },
  { hazard: "차량·보행 동선 교차 *주의*", riskDecision: "허용 가능", improvement: "자재 반출 시간 분리", result: "" },
];
const ATTENDEES = ["홍길동", "", "Nguyen Van A", ""];
const NAMES = ["김안전", "박감독", "이책임"];

const { TOOLS } = await import("../../src/tool-registry.js");
const { unzip } = await import("../../src/lib/zip.js");
const { unpackDclx } = await import("../../src/lib/dclx.js");
const { doclangToBlocks } = await import("../../src/lib/doclang-reader.js");
const { applyTbmStructure } = await import("../../src/lib/tbm-record.js");
const { parseSignValue } = await import("../../src/lib/approval-chain.js");

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail: unknown = ""): void {
  if (cond) pass += 1;
  else {
    fail += 1;
    const shown = typeof detail === "string" ? detail : JSON.stringify(detail);
    console.error(`  ❌ ${name}${shown ? ` — ${shown.slice(0, DETAIL_SHOWN)}` : ""}`);
  }
}

type Table = string[][];
interface Called {
  text: string;
  structured: Record<string, any>;
  isError: boolean;
}

async function callTool(name: string, input: Record<string, unknown>): Promise<Called> {
  const tool = (TOOLS as Array<{ name: string; handler: (i: unknown) => Promise<any> }>).find((t) => t.name === name)!;
  const r = await tool.handler(input);
  return { text: (r.content ?? []).map((c: { text?: string }) => c.text ?? "").join("\n"), structured: r.structuredContent ?? {}, isError: r.isError === true };
}

const generate = (draft: Record<string, unknown>, format: string, docId = TBM): Promise<Called> =>
  callTool("generate_safety_document", { docId, format, useProfile: false, draft: structuredClone(draft) });

const unescapeXml = (t: string): string => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** 한글 파일의 표 — 칸 안의 문단은 줄바꿈으로 잇는다 */
function hwpxTables(file: string): Table[] {
  return hwpxTablesOf(readFileSync(file));
}

function hwpxTablesOf(data: Buffer): Table[] {
  const section = (unzip(data).get("Contents/section0.xml") as Buffer).toString("utf8");
  return [...section.matchAll(/<hp:tbl\b[\s\S]*?<\/hp:tbl>/g)].map((tbl) =>
    [...tbl[0].matchAll(/<hp:tr\b[\s\S]*?<\/hp:tr>/g)].map((tr) =>
      [...tr[0].matchAll(/<hp:tc\b[\s\S]*?<\/hp:tc>/g)].map((tc) =>
        [...tc[0].matchAll(/<hp:p\b[\s\S]*?<\/hp:p>/g)]
          .map((p) => [...p[0].matchAll(/<hp:t(?:\s[^>]*)?>([\s\S]*?)<\/hp:t>/g)].map((t) => unescapeXml(t[1] ?? "")).join(""))
          .join("\n"),
      ),
    ),
  );
}

/** 한글 파일의 글 전부(표 밖 문단 포함) */
function hwpxTexts(file: string): string[] {
  const section = (unzip(readFileSync(file)).get("Contents/section0.xml") as Buffer).toString("utf8");
  return [...section.matchAll(/<hp:t(?:\s[^>]*)?>([\s\S]*?)<\/hp:t>/g)].map((t) => unescapeXml(t[1] ?? ""));
}

/** DocLang 문서(XML 글)의 표 */
function doclangTables(documentXml: string): Table[] {
  const tables: Table[] = [];
  for (const block of doclangToBlocks(documentXml).blocks) if (block.kind === "table") tables.push(block.rows);
  return tables;
}

/** DocLang 꾸러미의 표 */
function dclxTables(file: string): Table[] {
  return doclangTables(unpackDclx(readFileSync(file)).documentXml);
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const withHeader = (tables: Table[], header: string[]): Table | undefined => tables.find((t) => same(t[0], header));
/** 항목·내용 표들에서 그 항목의 내용 — 없으면 undefined */
const pairValue = (tables: Table[], label: string): string | undefined =>
  tables.filter((t) => same(t[0], PAIR_HEADERS)).flatMap((t) => t.slice(1)).find((row) => row[0] === label)?.[1];

/** 두 파일을 만들고 표를 읽는다 */
async function bothFiles(draft: Record<string, unknown>): Promise<{ call: Called; hwpx: Table[]; dclx: Table[] }> {
  const call = await generate(draft, "hwpx");
  return { call, hwpx: hwpxTables(String(call.structured.hwpxPath)), dclx: dclxTables(String(call.structured.dclxPath)) };
}

const node = JSON.parse(readFileSync(join(DOCUMENTS_DIR, "daily-tbm.jsonld"), "utf8")) as {
  approvalChain: Array<{ role: string }>;
  sections: Array<{ fields: Array<{ key: string; label: string }> }>;
};
const ROLES = node.approvalChain.map((item) => item.role);
const labelOf = (key: string): string => node.sections.flatMap((s) => s.fields).find((f) => f.key === key)!.label;
const messages = (call: Called): string[] => (call.structured.validation?.issues ?? []).map((i: { message: string }) => i.message);

// 1·2. 행 목록과 참석자 — 실제 두 파일 대조
const chain = ROLES.map((role, i) => ({ role, name: NAMES[i], signed: false }));
const rowDraft = { ...BASE, crew: "6명", tbmRows: ROWS, workerProposals: "보행 통로가 겹치는 곳을 표시해 주세요.", proposalResponse: "오전 순회 때 함께 확인하기로 함.", attendees: ATTENDEES, approvalChain: chain };
const first = await bothFiles(rowDraft);
const expectedRows: Table = [ROW_HEADERS, ...ROWS.map((r) => [r.hazard, r.riskDecision, r.improvement, r.result])];
const expectedAttendees: Table = [ATTENDEE_HEADERS, ...ATTENDEES.map((name, i) => [String(i + 1), name, ""])];
const expectedApproval: Table = [APPROVAL_HEADERS, ...ROLES.map((role, i) => [role, NAMES[i], "", ""])];
check("두 파일이 만들어짐", !first.call.isError && String(first.call.structured.hwpxPath).endsWith(".hwpx") && String(first.call.structured.dclxPath).endsWith(".dclx"));
check("한글 파일의 위험요인 표 — 값·행 순서·가운데 빈 칸·줄바꿈·특수 문자", same(withHeader(first.hwpx, ROW_HEADERS), expectedRows), withHeader(first.hwpx, ROW_HEADERS));
check("DocLang 꾸러미의 위험요인 표 — 값·행 순서·가운데 빈 칸·줄바꿈·특수 문자", same(withHeader(first.dclx, ROW_HEADERS), expectedRows), withHeader(first.dclx, ROW_HEADERS));
check("두 파일의 표가 모두 같음", same(first.hwpx, first.dclx), `한글 ${first.hwpx.length}개 · DocLang ${first.dclx.length}개`);
check("한글 파일의 참석자 표 — 서명 칸은 빈 칸", same(withHeader(first.hwpx, ATTENDEE_HEADERS), expectedAttendees), withHeader(first.hwpx, ATTENDEE_HEADERS));
check("DocLang 꾸러미의 참석자 표 — 서명 칸은 빈 칸", same(withHeader(first.dclx, ATTENDEE_HEADERS), expectedAttendees), withHeader(first.dclx, ATTENDEE_HEADERS));
check("참석자 글 칸은 인원만 — 서명했다고 적지 않음", pairValue(first.dclx, labelOf("participants")) === "참석자 2명 — 성명은 아래 표, 서명은 자필", pairValue(first.dclx, labelOf("participants")));
check("한글 파일의 결재표 — 문서가 정한 역할 순서·서로 다른 이름·서명과 일자는 빈 칸", same(withHeader(first.hwpx, APPROVAL_HEADERS), expectedApproval), withHeader(first.hwpx, APPROVAL_HEADERS));
check("DocLang 꾸러미의 결재표 — 문서가 정한 역할 순서·서로 다른 이름·서명과 일자는 빈 칸", same(withHeader(first.dclx, APPROVAL_HEADERS), expectedApproval), withHeader(first.dclx, APPROVAL_HEADERS));
for (const key of ["hazardsToday", "riskDecisionToday", "improvementToday"]) {
  check(`행 표가 싣는 글 칸은 따로 되풀이하지 않음: ${key}`, pairValue(first.dclx, labelOf(key)) === undefined && pairValue(first.hwpx, labelOf(key)) === undefined);
}
check("행 목록만 주어도 필수 칸이 채워져 오류 없음", first.call.structured.validation?.errors === 0, first.call.structured.validation);
check("이름만 적은 결재자는 미서명으로 알림", ROLES.every((role) => messages(first.call).includes(`${role} 미서명`)), messages(first.call));
const firstMd = await generate(rowDraft, "md");
check("Markdown 의 위험요인 표 — 같은 값·10*20*30 그대로", firstMd.text.includes("| 해체 자재 낙하 \\| 하부 <통행로> & 야적장 |  | 통행로 변경<br>하부 출입 통제 (10*20*30 구역) | 확인 전 |"));
check("Markdown 의 행 순서", firstMd.text.indexOf(ROWS[0].hazard.slice(0, 8)) > 0 && firstMd.text.indexOf(ROWS[0].hazard.slice(0, 8)) < firstMd.text.indexOf(ROWS[1].hazard.slice(0, 8)));
check("Markdown 결재표 — 미서명 표시", ROLES.every((role, i) => firstMd.text.includes(`| ${role} | ${NAMES[i]} | (미서명) | (미기재) |`)));

// 긴 표 — 행이 잘리지 않는다
const longRows = Array.from({ length: LONG_ROW_COUNT }, (_, i) => ({ hazard: `위험요인 ${i + 1}`, riskDecision: "허용 가능", improvement: `대책 ${i + 1}`, result: "" }));
const long = await bothFiles({ ...BASE, tbmRows: longRows, participants: "별지" });
check("긴 표도 모든 행이 두 파일에", withHeader(long.hwpx, ROW_HEADERS)?.length === LONG_ROW_COUNT + 1 && same(withHeader(long.hwpx, ROW_HEADERS), withHeader(long.dclx, ROW_HEADERS)), withHeader(long.hwpx, ROW_HEADERS)?.length);

// 3. 글 칸만 있을 때
const textDraft = { ...BASE, participants: "6명 (별지 서명)", hazardsToday: "개구부 추락\n자재 낙하\n지게차 충돌", riskDecisionToday: "상\n\n하", improvementToday: "덮개 고정\n방지망 유지\n유도자 배치" };
const linked = await bothFiles(textDraft);
const expectedLinked: Table = [ROW_HEADERS, ["개구부 추락", "상", "덮개 고정", ""], ["자재 낙하", "", "방지망 유지", ""], ["지게차 충돌", "하", "유도자 배치", ""]];
check("줄 수가 같은 글 칸은 줄 순서대로 행으로 (한글 파일)", same(withHeader(linked.hwpx, ROW_HEADERS), expectedLinked), withHeader(linked.hwpx, ROW_HEADERS));
check("줄 수가 같은 글 칸은 줄 순서대로 행으로 (DocLang 꾸러미)", same(withHeader(linked.dclx, ROW_HEADERS), expectedLinked), withHeader(linked.dclx, ROW_HEADERS));
const unevenDraft = { ...textDraft, riskDecisionToday: "상", improvementToday: "덮개 고정\n방지망 유지" };
const uneven = await bothFiles(unevenDraft);
check("줄 수가 다르면 행으로 묶지 않음", withHeader(uneven.hwpx, ROW_HEADERS) === undefined && withHeader(uneven.dclx, ROW_HEADERS) === undefined);
check("묶지 않은 글은 칸별로 그대로 (DocLang 꾸러미)", pairValue(uneven.dclx, labelOf("hazardsToday")) === unevenDraft.hazardsToday && pairValue(uneven.dclx, labelOf("improvementToday")) === unevenDraft.improvementToday, pairValue(uneven.dclx, labelOf("hazardsToday")));
check("묶지 않은 글은 칸별로 그대로 (한글 파일)", pairValue(uneven.hwpx, labelOf("hazardsToday")) === unevenDraft.hazardsToday && pairValue(uneven.hwpx, labelOf("improvementToday")) === unevenDraft.improvementToday, pairValue(uneven.hwpx, labelOf("hazardsToday")));
check("줄 수가 달라 묶지 않았다고 알림", messages(uneven.call).some((m) => m.includes("줄 수가 달라") && m.includes("확인이 필요합니다")), messages(uneven.call));
const mixed = await generate({ ...BASE, participants: "별지", tbmRows: ROWS, hazardsToday: "행 목록과 다른 글" }, "md");
check("행 목록과 다른 글이 따로 있으면 지우지 않고 알림", mixed.text.includes("행 목록과 다른 글") && messages(mixed).some((m) => m.includes(labelOf("hazardsToday")) && m.includes("확인이 필요합니다")), messages(mixed));
const badRows = await generate({ ...BASE, participants: "별지", tbmRows: "개구부 추락" }, "md");
check("행 목록의 꼴이 맞지 않으면 알림", messages(badRows).some((m) => m.includes("행 목록의 꼴이 맞지 않아")), messages(badRows));

// 4. 결재표 — 서명 칸만 있을 때와 충돌
const signDraft = { ...BASE, participants: "별지", tbmRows: ROWS, compiler_sign: "김안전 (서명)", supervisor_sign: "박감독 (서명)", principal_sign: "이책임 (현장소장, 서명)" };
const signs = await bothFiles(signDraft);
check("서명 칸만 있어도 결재표에 이름이 역할대로 (한글 파일)", same(withHeader(signs.hwpx, APPROVAL_HEADERS), expectedApproval), withHeader(signs.hwpx, APPROVAL_HEADERS));
check("서명 칸만 있어도 결재표에 이름이 역할대로 (DocLang 꾸러미)", same(withHeader(signs.dclx, APPROVAL_HEADERS), expectedApproval), withHeader(signs.dclx, APPROVAL_HEADERS));
check("서명 칸에 이름을 적은 것만으로 서명 완료로 치지 않음", ROLES.every((role) => messages(signs.call).includes(`${role} 미서명`)) && signs.call.structured.validation?.errors === 0, signs.call.structured.validation);
const noCompiler: Record<string, unknown> = { ...signDraft };
delete noCompiler.compiler;
const writer = await generate(noCompiler, "doclang");
const writerTables = doclangTables(writer.text);
check("작성자 칸이 비어도 승인자를 작성책임자로 놓지 않음", pairValue(writerTables, "작성책임자") === "김안전", pairValue(writerTables, "작성책임자"));
const conflict = await bothFiles({ ...signDraft, approvalChain: chain, supervisor_sign: "최반장 (서명)" });
check("결재선 목록과 서명 칸의 이름이 다르면 목록의 이름을 싣고", same(withHeader(conflict.dclx, APPROVAL_HEADERS), expectedApproval) && same(withHeader(conflict.hwpx, APPROVAL_HEADERS), expectedApproval), withHeader(conflict.dclx, APPROVAL_HEADERS));
check("확인이 필요하다고 알림", messages(conflict.call).some((m) => m.includes("박감독") && m.includes("최반장") && m.includes("확인이 필요합니다")), messages(conflict.call));
const signedChain = await bothFiles({ ...rowDraft, approvalChain: chain.map((row, i) => (i === 0 ? { ...row, signed: true, date: "2026-12-15" } : row)) });
check("서명했다고 명시한 줄만 서명으로", !messages(signedChain.call).includes(`${ROLES[0]} 미서명`) && messages(signedChain.call).includes(`${ROLES[1]} 미서명`), messages(signedChain.call));
check("서명 칸 글에서 이름만 가름", same(parseSignValue("김안전 (작성자 (안전관리자), 서명)"), { name: "김안전", title: "작성자 (안전관리자)" }) && same(parseSignValue("박감독"), { name: "박감독" }));

// 5. 형식 구분
const asXml = await generate(rowDraft, "doclang");
check("doclang 은 XML 글 — 파일을 만들지 않음", asXml.text.trimStart().startsWith("<doclang") && asXml.structured.dclxPath === undefined && asXml.structured.hwpxPath === undefined);
const asDclx = await generate(rowDraft, "dclx");
check("dclx 는 꾸러미 파일 하나", String(asDclx.structured.dclxPath).endsWith(".dclx") && asDclx.structured.hwpxPath === undefined);
check("dclx 파일과 doclang 글의 위험요인 표가 같음", same(withHeader(dclxTables(String(asDclx.structured.dclxPath)), ROW_HEADERS), expectedRows));
check("md 는 파일을 만들지 않음", firstMd.structured.dclxPath === undefined && firstMd.structured.hwpxPath === undefined);

// 6. 다른 문서
const other = { tbmRows: ROWS, attendees: ATTENDEES, hazardsToday: "가\n나" };
const untouched = structuredClone(other);
check("행 구조는 TBM 에만 적용", applyTbmStructure("msds_register", other).linked === false && same(other, untouched));
const documents = readdirSync(DOCUMENTS_DIR)
  .filter((f) => f.endsWith(".jsonld"))
  .map((f) => JSON.parse(readFileSync(join(DOCUMENTS_DIR, f), "utf8")) as { docId: string; approvalChain?: Array<{ role?: string }> });
const wrongBlank: string[] = [];
for (const doc of documents) {
  const roles = (doc.approvalChain ?? []).map((item) => item.role ?? "").filter(Boolean);
  const expected = roles.length > 0 ? roles : DEFAULT_ROLES;
  const blank = await generate({}, "doclang", doc.docId);
  const approval = withHeader(doclangTables(blank.text), APPROVAL_HEADERS);
  if (!approval || !same(approval.slice(1).map((row) => row[0]), expected)) wrongBlank.push(doc.docId);
}
check(`빈 결재표의 역할이 문서가 정한 결재선과 같음 (문서 ${documents.length}종)`, wrongBlank.length === 0, wrongBlank.join(","));

// 7. 내보내기 도구
const exportDraft = {
  todayWork: "거푸집 10*20*30 해체 *주의* _밑줄_ `코드` [글](x)",
  hazardsToday: "자재 낙하 | 하부 <통행로> & 야적장\n# 제목처럼 보이는 줄\n- 목록처럼 보이는 줄\n> 인용처럼 보이는 줄",
  tbmRows: ROWS,
  approvalChain: [{ role: "관리감독자", name: "박*감독 | 팀장", title: "반장", signed: false }],
};
const exported = await callTool("export_drafted_document", { docId: TBM, draft: exportDraft, format: "hwpx" });
const exportedTexts = hwpxTexts(String(exported.structured.hwpxPath));
const exportedTables = hwpxTables(String(exported.structured.hwpxPath));
check("내보낸 한글 파일 — 별표·밑줄·괄호가 지워지지 않음", exportedTexts.includes(exportDraft.todayWork), exportedTexts.slice(0, 12));
check("내보낸 한글 파일 — 줄 첫머리의 # - > 가 글자 그대로", exportDraft.hazardsToday.split("\n").every((line) => exportedTexts.includes(line)), exportedTexts.slice(0, 16));
check("내보낸 한글 파일 — 결재표의 칸이 밀리지 않음", same(withHeader(exportedTables, ["역할", "성명", "직책", "서명", "일자"]), [["역할", "성명", "직책", "서명", "일자"], ["관리감독자", "박*감독 | 팀장", "반장", "(미서명)", ""]]), exportedTables);
check("내보낸 한글 파일 — 행 목록은 표로", same(withHeader(exportedTables, ROW_HEADERS), expectedRows), withHeader(exportedTables, ROW_HEADERS));
const exportedMd = await callTool("export_drafted_document", { docId: TBM, draft: exportDraft, format: "markdown" });
check("내보낸 Markdown — 서식 기호를 감쌈", exportedMd.text.includes("거푸집 10\\*20\\*30 해체 \\*주의\\*") && exportedMd.text.includes("\\# 제목처럼 보이는 줄") && exportedMd.text.includes("| 관리감독자 | 박\\*감독 \\| 팀장 | 반장 | (미서명) |  |"), exportedMd.text.slice(-500));
const exportedHtml = await callTool("export_drafted_document", { docId: TBM, draft: exportDraft, format: "html" });
check("내보낸 HTML — 글자 그대로", ["10*20*30", "*주의*", "&lt;통행로&gt; &amp; 야적장", "<th>위험성 수준 결정 결과</th>"].every((t) => exportedHtml.text.includes(t)));

// 8. 전용 작성 화면의 자료 모델
const { tbmFormSchema, tbmFormState, tbmDraftFromForm, tbmSavedValues, checkTbmOutput } = await import("../../src/lib/tbm-form.js");
const schema = tbmFormSchema(node as never);
check("틀 — 결재선의 역할·순서와 서명 칸이 문서 노드와 같음", same(schema.approval.map((item) => [item.role, item.signKey]), ROLES.map((role, i) => [role, SIGN_KEYS[i]])), schema.approval);
check("틀 — 표의 열 이름이 파일의 표와 같음", same(schema.rowColumns.map((column) => column.label), ROW_HEADERS) && same(schema.attendeeHeaders, ATTENDEE_HEADERS));
const screen = {
  values: { ...BASE, tbmDate: "2026-12-15T07:30", crew: "6명", compiler_sign: NAMES[0], supervisor_sign: NAMES[1], principal_sign: "", unknownKey: "x" },
  rows: [ROWS[0], { hazard: "", riskDecision: " ", improvement: "", result: "" }, ROWS[1]],
  attendees: ATTENDEES,
  loose: {},
};
const screenDraft = tbmDraftFromForm(schema, screen);
check("화면 값 → 초안 — 빈 행은 빼고 순서 유지, 모르는 칸은 받지 않음", same(screenDraft.tbmRows, ROWS) && same(screenDraft.attendees, ATTENDEES) && !("unknownKey" in screenDraft), screenDraft);
check("화면 값 → 초안 — 회의 일시는 날짜와 시각을 빈칸으로 띄움", screenDraft.tbmDate === "2026-12-15 07:30", screenDraft.tbmDate);
const stored = tbmSavedValues(schema, screenDraft);
check("저장 값 — 모두 글이고 비운 칸도 빈 글로 적음(지운 값이 되살아나지 않게)", Object.values(stored).every((value) => typeof value === "string") && stored.principal_sign === "" && stored.workerProposals === "", stored);
// 저장소는 글의 앞뒤를 다듬는다 — 첫 행의 빈 칸 때문에 글 칸의 첫 줄이 사라져도 다시 열면 같아야 한다
const trimmed = Object.fromEntries(Object.entries(stored).map(([key, value]) => [key, value.trim()]));
const reopenedState = tbmFormState(schema, trimmed);
check("저장 → 다시 열기 — 행·참석자가 그대로이고 따로 남는 글·알림이 없음", same(reopenedState.rows, ROWS) && same(reopenedState.attendees, ATTENDEES) && same(reopenedState.loose, {}) && reopenedState.notices.length === 0, reopenedState);
const fromStored = await bothFiles(trimmed);
check("글로 저장된 목록도 두 파일에 같은 표로", same(withHeader(fromStored.hwpx, ROW_HEADERS), expectedRows) && same(withHeader(fromStored.dclx, ROW_HEADERS), expectedRows) && same(withHeader(fromStored.dclx, ATTENDEE_HEADERS), expectedAttendees), withHeader(fromStored.dclx, ROW_HEADERS));
const legacyTexts = { hazardsToday: "가\n나", riskDecisionToday: "높음", improvementToday: "다\n라", participants: "홍길동, 김철수 (서명)" };
const legacyState = tbmFormState(schema, legacyTexts);
check("이전에 글로 적은 값 — 줄 수가 다르면 행으로 묶지 않고 글 그대로 남기며 알림", legacyState.rows.length === 0 && same(legacyState.loose, legacyTexts) && legacyState.notices.length === 1, legacyState);
check("남긴 글은 초안에 그대로 실림", same(tbmDraftFromForm(schema, { values: {}, rows: [], attendees: [], loose: legacyState.loose }), legacyTexts));
const renamed = tbmFormState(schema, { tbmRows: ROWS, hazardsToday: "따로 적은 글" });
check("알림은 칸의 이름으로 말함(내부 키가 아님)", renamed.notices.length === 1 && renamed.notices[0].includes(labelOf("hazardsToday")) && !renamed.notices[0].includes("hazardsToday"), renamed.notices);
const screenXml = (await generate(screenDraft, "doclang")).text;
const screenHwpx = readFileSync(String((await generate(screenDraft, "hwpx")).structured.hwpxPath));
const sameCheck = checkTbmOutput(schema, screenDraft, { documentXml: screenXml, hwpx: screenHwpx });
check("파일 대조 — 같은 초안으로 만든 두 파일은 화면과 같다고 알림", sameCheck.ok && sameCheck.lines.length === 3, sameCheck);
const swappedCheck = checkTbmOutput(schema, { ...screenDraft, tbmRows: [ROWS[1], ROWS[0]] }, { documentXml: screenXml });
check("파일 대조 — 행 순서가 다르면 확인이 필요하다고 알림", !swappedCheck.ok && swappedCheck.lines.some((line) => line.includes("확인이 필요")), swappedCheck);

// 9. 작성 화면 서버 — 저장 폴더는 이 시험의 임시 폴더(환경 변수를 물려준다)
const viewerBase = `http://127.0.0.1:${VIEWER_PORT}`;
const getJson = async (path: string): Promise<Record<string, any>> => (await fetch(viewerBase + path)).json() as Promise<Record<string, any>>;
const postJson = async (path: string, body: unknown): Promise<{ status: number; data: Record<string, any> }> => {
  const response = await fetch(viewerBase + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, data: (await response.json()) as Record<string, any> };
};
const viewerUp = (): Promise<boolean> =>
  new Promise((resolvePromise) => {
    const socket = connect({ host: "127.0.0.1", port: VIEWER_PORT, timeout: 1500 });
    socket.once("connect", () => { socket.destroy(); resolvePromise(true); });
    socket.once("error", () => resolvePromise(false));
    socket.once("timeout", () => { socket.destroy(); resolvePromise(false); });
  });
const viewer = spawn("npx", ["tsx", "src/viewer.ts"], { cwd: ROOT, env: { ...process.env, PORT: String(VIEWER_PORT), AGENT_SAFETY_NO_OPEN: "1" }, stdio: "ignore" });
try {
  const deadline = Date.now() + VIEWER_START_TIMEOUT_MS;
  while (!(await viewerUp())) {
    if (Date.now() > deadline) throw new Error("작성 화면 서버가 시간 안에 뜨지 않음");
    await new Promise((r) => setTimeout(r, VIEWER_POLL_MS));
  }
  const page = await (await fetch(`${viewerBase}/tbm`)).text();
  check("전용 화면이 열림", page.includes("<!doctype html>") && page.includes("TBM 회의록 작성"));
  const home = await (await fetch(`${viewerBase}/`)).text();
  check("공통 화면 — TBM 을 고르면 전용 화면으로 가고 DocLang 저장 버튼이 있음", home.includes('"daily_tbm":"/tbm"') && home.includes("onSaveDclx()"));
  const empty = await getJson("/api/tbm/state");
  check(
    "새 양식 — 저장한 것이 없으면 빈 값(예시 값이 섞이지 않음)",
    empty.ok === true && empty.saved === false && Object.values(empty.state.values).every((value) => value === "") && empty.state.rows.length === 0 && empty.state.attendees.length === 0,
    empty.state,
  );
  check("틀 — 서버가 준 결재선이 문서 노드와 같음", same(empty.schema.approval.map((item: { role: string }) => item.role), ROLES), empty.schema.approval);
  const savedReply = await postJson("/api/tbm/save", { form: screen, autosave: false });
  const reopened = await getJson("/api/tbm/state");
  check(
    "저장 → 다시 열기(서버) — 값·행·참석자가 그대로이고 알림이 없음",
    savedReply.data.ok === true && reopened.saved === true && same(reopened.state.rows, ROWS) && same(reopened.state.attendees, ATTENDEES) && reopened.state.values.tbmDate === "2026-12-15T07:30" && reopened.state.values.todayWork === BASE.todayWork && same(reopened.state.loose, {}) && reopened.state.notices.length === 0,
    reopened.state,
  );
  const reviewed = await postJson("/api/tbm/review", { form: screen });
  const reviewMessages: string[] = (reviewed.data.review?.issues ?? []).map((issue: { message: string }) => issue.message);
  check("검토 — 비운 결재자를 알림", reviewed.data.ok === true && reviewed.data.review.errors > 0 && reviewMessages.some((m) => m.includes(labelOf("principal_sign"))), reviewMessages);
  check("검토 — 성명만 적은 결재자를 서명한 것으로 치지 않음", reviewMessages.some((m) => m.includes(ROLES[0]) && m.includes("미서명")), reviewMessages);
  const screenApproval: Table = [APPROVAL_HEADERS, [ROLES[0], NAMES[0], "", ""], [ROLES[1], NAMES[1], "", ""], [ROLES[2], "", "", ""]];
  for (const format of ["hwpx", "dclx"]) {
    const made = await postJson("/api/tbm/export", { form: screen, format });
    const bytes = Buffer.from(String(made.data.base64 ?? ""), "base64");
    const tables = made.data.ok !== true ? [] : format === "hwpx" ? hwpxTablesOf(bytes) : doclangTables(unpackDclx(bytes).documentXml);
    check(
      `내려받기(${format}) — 위험요인·참석자·결재표가 화면 값과 같음`,
      same(withHeader(tables, ROW_HEADERS), expectedRows) && same(withHeader(tables, ATTENDEE_HEADERS), expectedAttendees) && same(withHeader(tables, APPROVAL_HEADERS), screenApproval),
      withHeader(tables, APPROVAL_HEADERS),
    );
    check(`내려받기(${format}) — 파일 대조와 검토 결과를 함께 돌려줌`, made.data.check?.ok === true && made.data.check.lines.length === 3 && made.data.review?.errors > 0, made.data.check);
  }
  const unknownFormat = await postJson("/api/tbm/export", { form: screen, format: "doclang" });
  check("내려받기 — 모르는 형식은 거절", unknownFormat.status === 400 && unknownFormat.data.ok === false, unknownFormat.status);
  const generic = await postJson("/api/export-dclx", { docId: TBM, draft: rowDraft });
  const genericTables = generic.data.ok === true ? doclangTables(unpackDclx(Buffer.from(String(generic.data.dclxBase64), "base64")).documentXml) : [];
  check("공통 화면의 DocLang 꾸러미 — 생성 도구가 만든 정본과 같은 표", same(withHeader(genericTables, ROW_HEADERS), expectedRows) && same(withHeader(genericTables, APPROVAL_HEADERS), expectedApproval), withHeader(genericTables, ROW_HEADERS));
  const badDoc = await postJson("/api/export-dclx", { docId: "../daily_tbm", draft: {} });
  check("공통 화면의 DocLang 꾸러미 — 문서 이름이 꼴에 맞지 않으면 거절", badDoc.status === 400 && badDoc.data.ok === false, badDoc.status);
} finally {
  viewer.kill("SIGTERM");
}

console.log(`[tbm-form] ${pass} 통과 / ${fail} 실패`);
process.exit(fail > 0 ? 1 : 0);
