/**
 * viewer-tbm.ts — 작업 전 안전점검회의(TBM) 회의록 전용 작성 화면
 *
 * 브라우저 입력 폼 서버(viewer.ts)에 붙는 한 화면이다.
 *   - 왼쪽: 오늘의 작업·위험요인 행·회의 내용·참석자·문서 정보와 결재선을 적는다.
 *   - 오른쪽: 적는 즉시 A4 회의록 미리보기에 보인다. 인쇄(PDF 저장)는 이 미리보기를 그대로 낸다.
 *   - 저장: 한글(.hwpx)과 DocLang 꾸러미(.dclx)를 따로 내려받는다. 두 파일은 생성 도구와 같은 정본에서 나온다.
 *
 * 칸 이름·필수 여부·결재선의 역할과 순서는 문서 노드가 정본이다(lib/tbm-form.ts).
 * 성명을 적어도 서명·승인·이행이 된 것으로 표시하지 않는다 — 서명과 이행 확인은 출력물에 손으로 적는다.
 * 작성 예시는 가상의 현장이며 「작성 예시」를 열 때만 보이고 저장되지 않는다.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolveApprovalChain } from "./lib/approval-chain.js";
import { DCLX_EXTENSION, DCLX_MIME_TYPE, packDclx } from "./lib/dclx.js";
import { getDocument } from "./lib/graph-nodes-loader.js";
import { buildDocumentHwpx } from "./lib/hwpx-export.js";
import { HWPX_MIME_TYPE } from "./lib/hwpx-writer.js";
import { autoFillFromProfile, invalidateProfileCache, loadProfile } from "./lib/site-profile.js";
import { checkTbmOutput, tbmDraftFromForm, tbmFormSchema, tbmFormState, tbmLabelOf, tbmSavedValues, type TbmFormSchema, type TbmOutputCheck } from "./lib/tbm-form.js";
import { applyTbmStructure, TBM_DOC_ID } from "./lib/tbm-record.js";

// ── 상수 ────────────────────────────────────────────────────────────
export const TBM_PAGE_PATH = "/tbm";
const API_STATE = "/api/tbm/state";
const API_SAVE = "/api/tbm/save";
const API_REVIEW = "/api/tbm/review";
const API_EXPORT = "/api/tbm/export";
const JSON_TYPE = "application/json";
const HWPX_EXTENSION = "hwpx";
/** 정본(DocLang 문서)의 시작 표지 */
const DOCLANG_MARK = "<doclang";
/** 내려받는 형식 */
const EXPORT_FORMATS = {
  [HWPX_EXTENSION]: { mime: HWPX_MIME_TYPE, label: "한글" },
  [DCLX_EXTENSION]: { mime: DCLX_MIME_TYPE, label: "DocLang" },
} as const;

// ── 자료형 ──────────────────────────────────────────────────────────
interface McpReply {
  ok: boolean;
  data?: any;
  text?: string;
  reason?: string;
}

/** viewer.ts 가 넘겨주는 서버 도우미 */
export interface TbmServerDeps {
  send(res: ServerResponse, status: number, contentType: string, body: string): void;
  readBody(req: IncomingMessage): Promise<string>;
  callMcp(tool: string, input?: Record<string, unknown>): McpReply;
}

interface TbmReview {
  errors: number;
  warnings: number;
  issues: Array<{ severity: string; message: string }>;
  /** 목록에 다 싣지 못한 건수 */
  more: number;
}

interface TbmModel {
  doc: Parameters<typeof resolveApprovalChain>[0];
  schema: TbmFormSchema;
}

// ── 서버 ────────────────────────────────────────────────────────────
let modelPromise: Promise<TbmModel | null> | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** 문서 노드와 화면 틀 — 한 번 읽어 둔다 */
function loadModel(): Promise<TbmModel | null> {
  modelPromise ??= getDocument(TBM_DOC_ID).then((doc) => {
    if (!doc) return null;
    const node = doc as unknown as TbmModel["doc"];
    return { doc: node, schema: tbmFormSchema(doc as unknown as Parameters<typeof tbmFormSchema>[0]) };
  });
  return modelPromise;
}

/** 현장 프로필에서 채울 수 있는 값 — 프로필이 없으면 빈 값 */
async function profilePrefill(): Promise<Record<string, unknown>> {
  try {
    invalidateProfileCache(); // 다른 화면에서 방금 고친 프로필을 읽는다
    const profile = await loadProfile();
    if (profile.sites.length === 0 && profile.projects.length === 0) return {};
    return autoFillFromProfile({}, { profile, docId: TBM_DOC_ID }).draft;
  } catch {
    return {};
  }
}

/** 생성 도구의 검사 결과에, 행 묶음·결재선 이름의 확인 사항을 빠짐없이 더한다(도구는 목록을 앞쪽만 돌려준다) */
function reviewOf(model: TbmModel, draft: Record<string, unknown>, data: unknown): TbmReview {
  const validation = isRecord(data) && isRecord(data.validation) ? data.validation : {};
  const issues = (Array.isArray(validation.issues) ? validation.issues : [])
    .filter(isRecord)
    .map((issue) => ({ severity: String(issue.severity ?? "warning"), message: String(issue.message ?? "") }));
  const copy: Record<string, unknown> = structuredClone(draft);
  const notices = [
    ...applyTbmStructure(TBM_DOC_ID, copy, tbmLabelOf(model.schema)).notices.map((notice) => notice.message),
    ...resolveApprovalChain(model.doc, copy).notices.map((notice) => notice.message),
  ];
  for (const message of notices) {
    if (!issues.some((issue) => issue.message === message)) issues.push({ severity: "warning", message });
  }
  const errors = Number(validation.errors ?? 0);
  const warnings = Number(validation.warnings ?? 0);
  return { errors, warnings, issues, more: Math.max(0, errors + warnings - issues.length) };
}

function reply(deps: TbmServerDeps, res: ServerResponse, status: number, body: Record<string, unknown>): true {
  deps.send(res, status, JSON_TYPE, JSON.stringify(body));
  return true;
}

/** 요청 본문에서 화면 값을 읽는다 — 꼴이 맞지 않으면 null */
async function readForm(deps: TbmServerDeps, req: IncomingMessage): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await deps.readBody(req));
    return isRecord(parsed) ? parsed : null;
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
}

/**
 * TBM 화면의 요청을 처리한다. 이 화면의 경로가 아니면 false 를 돌려준다.
 * 내려받기·검토는 화면에 보이는 값만 쓴다(현장 프로필로 빈칸을 몰래 채우지 않는다 — 화면과 파일이 달라지지 않게).
 */
export async function handleTbmRequest(req: IncomingMessage, res: ServerResponse, url: URL, deps: TbmServerDeps): Promise<boolean> {
  const path = url.pathname;
  if (path === TBM_PAGE_PATH && req.method === "GET") {
    deps.send(res, 200, "text/html", TBM_PAGE);
    return true;
  }
  if (![API_STATE, API_SAVE, API_REVIEW, API_EXPORT].includes(path)) return false;
  const model = await loadModel();
  if (!model) return reply(deps, res, 500, { ok: false, reason: "TBM 문서 정의를 읽지 못했습니다" });

  if (path === API_STATE && req.method === "GET") {
    const saved = deps.callMcp("load_form_draft", { docId: TBM_DOC_ID });
    const values = saved.ok && saved.data?.found && isRecord(saved.data.formValues) ? saved.data.formValues : {};
    const hasSaved = Object.values(values).some((value) => typeof value === "string" && value.trim() !== "");
    const prefill = tbmFormState(model.schema, await profilePrefill());
    return reply(deps, res, 200, {
      ok: true,
      schema: model.schema,
      state: hasSaved ? tbmFormState(model.schema, values) : prefill,
      prefill,
      saved: hasSaved,
    });
  }

  if (req.method !== "POST") return false;
  const body = await readForm(deps, req);
  if (!body) return reply(deps, res, 400, { ok: false, reason: "요청 형식 오류" });
  const draft = tbmDraftFromForm(model.schema, body.form);

  if (path === API_SAVE) {
    const saved = deps.callMcp("save_form_draft", { docId: TBM_DOC_ID, formValues: tbmSavedValues(model.schema, draft), autosave: body.autosave === true });
    return reply(deps, res, saved.ok ? 200 : 500, saved.ok ? { ok: true } : { ok: false, reason: "저장하지 못했습니다" });
  }

  if (path === API_REVIEW) {
    const made = deps.callMcp("generate_safety_document", { docId: TBM_DOC_ID, draft, format: "md", useProfile: false });
    if (!made.ok) return reply(deps, res, 500, { ok: false, reason: "검토하지 못했습니다" });
    return reply(deps, res, 200, { ok: true, review: reviewOf(model, draft, made.data) });
  }

  // 내려받기 — 정본(DocLang 문서)을 만들고, 그 정본에서 고른 형식의 파일을 만든다
  const format = typeof body.format === "string" && Object.hasOwn(EXPORT_FORMATS, body.format) ? (body.format as keyof typeof EXPORT_FORMATS) : null;
  if (!format) return reply(deps, res, 400, { ok: false, reason: "저장 형식을 알 수 없습니다" });
  const made = deps.callMcp("generate_safety_document", { docId: TBM_DOC_ID, draft, format: "doclang", useProfile: false });
  const documentXml = made.ok ? (made.text ?? "") : "";
  if (!documentXml.includes(DOCLANG_MARK)) return reply(deps, res, 500, { ok: false, reason: "정본을 만들지 못했습니다" });
  const hwpx = format === HWPX_EXTENSION ? (await buildDocumentHwpx(TBM_DOC_ID, documentXml, model.schema.title)).data : undefined;
  const data = hwpx ?? packDclx(documentXml);
  const check: TbmOutputCheck = checkTbmOutput(model.schema, draft, { documentXml, hwpx });
  return reply(deps, res, 200, {
    ok: true,
    format,
    label: EXPORT_FORMATS[format].label,
    mime: EXPORT_FORMATS[format].mime,
    base64: data.toString("base64"),
    review: reviewOf(model, draft, made.data),
    check,
  });
}

// ── 화면 ────────────────────────────────────────────────────────────
const PAGE_STYLE = String.raw`
:root{
  --bg:#F5F5F5;--card:#FFFFFF;--ink:#212121;--sub:#616161;--line:#E0E0E0;--edge:#757575;
  --strong:#0A0A0A;--strong-hover:#424242;--on-strong:#FFFFFF;
  --bad:#B91C1C;--warn:#B45309;--good:#15803D;
  --s1:4px;--s2:8px;--s3:12px;--s4:16px;--s6:24px;--s8:32px;
  --r1:4px;--r2:8px;--hit:48px;
}
*{box-sizing:border-box}
[hidden]{display:none!important}
body,h1,h2,h3,p,figure,dl,dd,fieldset,ul{margin:0}
ul{padding:0;list-style:none}
body{font:1rem/1.5 "Pretendard","Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif;color:var(--ink);background:var(--bg);word-break:keep-all;overflow-wrap:anywhere}
button,input,textarea{font:inherit;color:inherit}
button{cursor:pointer;font-weight:700}
a{color:var(--ink)}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.top{background:var(--card);border-bottom:1px solid var(--line)}
.top>div,.split{width:min(100%,84rem);margin-inline:auto;padding-inline:var(--s6)}
.top>div,.actions,.titlebar,.switch,.line{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:var(--s2)}
.top>div{padding-block:var(--s3)}
.brand{font-size:1.375rem;letter-spacing:-.04em;font-weight:900}
.hint,.top span,.titlebar span{color:var(--sub)}
.top a,.jump{display:inline-flex;align-items:center;min-height:var(--hit);font-weight:700}
.top nav{display:flex;align-items:center;flex-wrap:wrap;gap:var(--s2) var(--s4)}
.split{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,8fr);align-items:start;gap:var(--s6);padding-block:var(--s6)}
.editor,aside{min-width:0}
.editor{background:var(--card);border:1px solid var(--line);border-radius:var(--r2)}
.editor h1{font-size:1.5rem;letter-spacing:-.04em}
.lead,.section{padding:var(--s6)}
.section{border-top:1px solid var(--line)}
.section h2,.titlebar h2{font-size:1.125rem}
.lead p,.section>.hint{margin-top:var(--s2)}
.fields,.group{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s4);margin-top:var(--s4)}
.wide,.group{grid-column:1/-1}
.group{padding:var(--s4);border:1px solid var(--line);border-radius:var(--r1);min-width:0}
.group h3{font-size:1rem}
.field{display:flex;flex-direction:column;gap:var(--s2);min-width:0}
label{font-weight:650}
.need{color:var(--bad);font-weight:700}
input,textarea{scroll-margin-top:6rem;border:1px solid var(--edge);background:var(--card);padding:var(--s3);border-radius:var(--r1);width:100%;min-height:var(--hit);min-width:0}
textarea{resize:vertical;line-height:1.55}
button,.jump{background:var(--card);border:1px solid var(--edge);border-radius:var(--r1);min-height:var(--hit);min-width:var(--hit);padding:var(--s2) var(--s4);text-decoration:none}
button:hover:not(:disabled){background:var(--bg)}
button:disabled{cursor:default;border-style:dashed;color:var(--sub)}
.filled{background:var(--strong);color:var(--on-strong);border-color:var(--strong)}
.filled:hover:not(:disabled){background:var(--strong-hover)}
.switch{justify-content:flex-start;margin-top:var(--s4)}
.switch button{flex:1}
.switch button[aria-pressed=true]{background:var(--bg);border:2px solid var(--ink);text-decoration:underline;text-underline-offset:.24em}
.line{margin-top:var(--s4)}
.line>span{color:var(--sub)}
.titlebar{margin-bottom:var(--s3)}
.actions{justify-content:flex-end;padding-block:var(--s4)}
.sheet{border:1px solid var(--line);background:var(--card);padding:5%;container-type:inline-size}
aside{position:sticky;top:var(--s4)}
.scroll{max-height:max(15rem,calc(100dvh - 15rem));overflow:auto}
.notice{margin-top:var(--s4);padding:var(--s3) var(--s4);border:1px solid var(--warn);border-left-width:4px;border-radius:var(--r1)}
.notice li+li{margin-top:var(--s2)}
.review{margin-top:var(--s4)}
.review h3{font-size:1rem;margin-top:var(--s4)}
.review li{margin-top:var(--s2);padding:var(--s2) var(--s3);border-left:4px solid var(--edge);background:var(--bg)}
.review li.error{border-left-color:var(--bad)}
.review li.warning{border-left-color:var(--warn)}
.review li.same{border-left-color:var(--good)}
.review .tag{font-weight:700;margin-right:var(--s2)}
.foot{text-align:center;padding:var(--s6) var(--s4);color:var(--sub)}
.mobile-only{display:none!important}
@media(max-width:74rem){.split{grid-template-columns:minmax(0,2fr) minmax(0,3fr)}.group,.fields{grid-template-columns:1fr}}
@media(max-width:63.99rem){
  .split{display:block;max-width:48rem;padding:var(--s4)}
  .top>div{padding-inline:var(--s4)}
  aside{position:static}.scroll{max-height:none;overflow:visible}.mobile-only{display:inline-flex!important;justify-content:center;align-items:center}
  .top{position:sticky;top:0;z-index:2}.top span{display:none}
  html{scroll-padding-top:6rem}
  .editor{margin-bottom:var(--s6)}.sheet{padding:var(--s4)}
  .actions{justify-content:stretch}.actions button{flex:auto}
  .lead,.section{padding:var(--s4)}
}
@media(max-width:26rem){.brand{font-size:1.125rem}}
/* A4 회의록 */
.paper{--p-ink:#122e41;--p-sea:#00695f;--p-sub:#405667;--p-muted:#526571;--p-faint:#eaf3f1;--p-grid:#a1b0b5;--p-line:#637984;color:var(--p-ink);font-size:1rem;line-height:1.46;letter-spacing:-.025em;background:#fff;font-variant-numeric:tabular-nums;print-color-adjust:exact;-webkit-print-color-adjust:exact}
.mast{display:flex;justify-content:space-between;gap:1em;align-items:flex-end;border-bottom:.22em solid var(--p-ink);padding-bottom:1em}
.kicker{font-weight:800;color:var(--p-sea);letter-spacing:.03em}
.doc-title{font-size:2.28em;font-weight:900;letter-spacing:-.055em;line-height:1.22;margin-top:.18em}
.serial{display:grid;text-align:right;justify-items:end;gap:.45em;max-width:50%;color:var(--p-sub)}
.stamp{color:var(--p-sea);font-weight:750;border:1px solid var(--p-sea);padding:.17em .64em}
.serial strong{color:var(--p-ink);margin-left:.6em}
.serial strong:empty,.footnote [data-out]:empty{display:inline-block;min-width:8em;border-bottom:1px solid var(--p-line);vertical-align:bottom}
.meta{display:grid;grid-template-columns:1fr 1fr;margin:0}
.meta div{display:grid;grid-template-columns:5em 1fr;align-items:baseline;padding:.65em 0;border-bottom:1px solid var(--p-grid);gap:.4em}
.meta dt{color:var(--p-sub);font-weight:650}
.meta dd{font-weight:700}
.paper [data-out],.paper td,.paper .loose span{overflow-wrap:anywhere;white-space:pre-wrap;min-width:0}
.paper [data-out]:empty{min-height:1.46em}
.task{display:grid;grid-template-columns:5.4em 1fr;align-items:baseline;border-bottom:1.5px solid var(--p-line);padding-block:.85em}
.task b{color:var(--p-sea)}.task strong{font-size:1.19em;letter-spacing:-.035em}
.paper h3{font-weight:850;font-size:1.18em;letter-spacing:-.035em;line-height:1.3;margin:1.23em 0 .5em;break-after:avoid}
.paper h3 span{font-weight:500;float:right;color:var(--p-sub);font-size:.85em;letter-spacing:-.01em}
.paper table{border-collapse:collapse;table-layout:fixed;width:100%;font:inherit;border-top:1.6px solid var(--p-ink);border-bottom:1.2px solid var(--p-line)}
.paper th,.paper td{padding:.52em .62em;vertical-align:middle;text-align:left;border:1px solid var(--p-grid)}
.paper th{background:var(--p-faint);color:var(--p-ink);font-weight:750}
.paper th small{display:block;font-weight:500;color:var(--p-sub)}
.paper tr>*:first-child{border-left:none}.paper tr>*:last-child{border-right:none}
.paper tr,.note,.mast,.meta,.task{break-inside:avoid}
.paper thead{display:table-header-group}
.paper td{height:3.2em}
.paper .hazards td{height:4.4em}
.hazards td:first-child{font-weight:750}
.hazards :is(td,th):nth-child(even),.sign :is(td,th),.approve th{text-align:center}
.note{display:grid;grid-template-columns:7em 1fr;align-items:baseline;gap:.5em;border-bottom:1px solid var(--p-grid);padding:.72em 0;min-height:3.2em}
.note b{color:var(--p-sea)}
.sign td:nth-child(3),.sign th:nth-child(3){border-right:1.8px solid var(--p-line)}
.sign td:nth-child(3n+1){color:var(--p-muted)}
.paper .approve td{height:4.6em;vertical-align:top}
.approve .who{display:block;font-weight:700}
.approve .sig{display:block;margin-top:1.4em;text-align:right;color:var(--p-muted)}
.footnote{margin-top:1.25em;display:flex;justify-content:space-between;flex-wrap:wrap;gap:.6em;color:var(--p-sub);font-weight:550}
@media screen{
  @container(max-width:38rem){
    .mast{display:block}.serial{display:flex;flex-wrap:wrap;max-width:none;align-items:center;text-align:left;margin-top:.75em}
    .meta{grid-template-columns:1fr}.doc-title{font-size:1.7em}
    .paper h3 span{display:block;float:none;margin-top:.35em}
    .task,.note{grid-template-columns:1fr;gap:.45em}
    .paper table,.paper tbody{display:block}
    .paper thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
    .paper tr{display:grid;grid-template-columns:1fr;border-top:1px solid var(--p-line);padding:.4em 0}
    .paper td,.paper .hazards td,.paper .approve td{display:grid;grid-template-columns:minmax(5.2em,30%) 1fr;gap:.6em;height:auto;min-height:2.5em;text-align:left!important;border:0!important;padding:.4em 0}
    .paper td::before{content:attr(data-label);color:var(--p-sub);font-weight:650}
    .paper .sign tr{grid-template-columns:2.25em 1fr 1fr;padding:0}
    .paper .sign td{display:block;min-height:2.6em;border-bottom:1px solid var(--p-grid)!important}
    .paper .sign td::before{display:none}
    .paper .sign thead{position:static;display:block;clip-path:none;width:100%;height:auto}
    .paper .sign th:nth-child(n+4){display:none}
    .paper .sign td:nth-child(n+4){grid-row:2}
    .approve .sig{margin-top:0}
  }
}
@page{size:A4 portrait;margin:12mm 14mm}
@media print{
  html,body,main,aside,.sheet,.scroll{display:block!important;position:static!important;border:0!important;padding:0!important;margin:0!important;width:100%!important;max-width:none!important;max-height:none!important;overflow:visible!important;container-type:normal!important;background:#fff!important}
  .top,.editor,.titlebar,.actions,.foot,.mobile-only{display:none!important}
  .paper{font-size:10.5pt;line-height:1.42}
  .paper h3{margin-top:1.4em}
  .paper .sign td{height:12mm}
  .paper .hazards td{height:3.6em}
  .paper .approve td{height:15mm}
  .paper .approve,.paper .footnote{break-inside:avoid}
  .paper .approve{break-after:avoid}
}
`;

const PAGE_BODY = String.raw`
<header class="top"><div>
  <strong class="brand">TBM 회의록</strong>
  <span>작업 전 안전점검회의 · 매 작업일 작업을 시작하기 전</span>
  <nav aria-label="다른 화면">
    <a class="jump mobile-only" href="#sheet">양식 보기</a>
    <a href="/?doc=daily_tbm">공통 입력 폼으로 열기</a>
    <a href="/">다른 문서 작성</a>
  </nav>
</div></header>
<main class="split">
  <section class="editor" id="edit" aria-label="회의록 입력">
    <div class="lead">
      <h1>TBM 회의록 작성</h1>
      <p class="hint">입력한 내용이 양식에 바로 표시됩니다.</p>
      <div class="switch" role="group" aria-label="보기 고르기">
        <button type="button" id="mode-real" aria-pressed="true">내 회의록</button>
        <button type="button" id="mode-sample" aria-pressed="false">작성 예시</button>
      </div>
      <p class="hint" id="mode-note" hidden>작성 예시는 가상의 현장입니다. 고쳐 볼 수 있지만 내 회의록에는 저장되지 않습니다.</p>
      <div class="line" id="real-tools">
        <span id="saved" role="status" aria-live="polite"></span>
        <button type="button" id="reset">새로 쓰기</button>
      </div>
      <ul class="notice" id="notices" hidden></ul>
    </div>
    <form id="compose" novalidate>
      <div class="section"><h2>오늘의 작업</h2><div class="fields" id="meeting"></div></div>
      <div class="section">
        <h2>위험요인과 개선대책</h2>
        <p class="hint">위험요인 한 건을 한 항목으로 적습니다. 이행 결과는 작업 전에 확인한 내용만 적고, 확인 전이면 비워 둡니다.</p>
        <div id="records"></div>
        <div class="line"><span></span><button type="button" id="more">위험요인 추가</button></div>
        <div id="loose-rows"></div>
      </div>
      <div class="section"><h2>회의에서 나눈 내용</h2><div class="fields" id="speech"></div></div>
      <div class="section">
        <h2>참석자와 서명란</h2>
        <p class="hint">성명만 적습니다. 서명은 출력한 양식에 참석자가 직접 합니다. 빈 줄은 손으로 적을 자리로 남습니다.</p>
        <div class="fields" id="people"></div>
        <div class="line"><span id="people-status" role="status" aria-live="polite"></span><span></span>
          <button type="button" id="minus">두 칸 줄이기</button><button type="button" id="plus">두 칸 추가</button></div>
        <div id="loose-people"></div>
      </div>
      <div class="section">
        <h2>문서 정보와 결재선</h2>
        <div class="fields" id="meta"></div>
        <p class="hint">결재선에는 성명만 적습니다. 성명을 적어도 서명·승인된 것으로 표시하지 않으며, 서명과 일자는 출력한 양식에 직접 적습니다.</p>
        <div class="fields" id="approval"></div>
      </div>
      <div class="section" id="review-box" tabindex="-1" aria-live="polite">
        <h2>검토 결과</h2>
        <p class="hint" id="review-empty">「검토」를 누르거나 파일을 저장하면 빠진 항목과 확인할 점이 여기에 표시됩니다.</p>
        <div class="review" id="review"></div>
      </div>
    </form>
  </section>
  <aside aria-label="인쇄 미리보기">
    <div class="titlebar"><h2>인쇄 미리보기</h2><span>A4 세로 · 서명 전 · 길면 다음 장에 이어집니다</span></div>
    <div class="scroll"><div class="sheet"><article class="paper" id="sheet">
      <div class="mast">
        <div><div class="kicker">작업 전 안전점검회의</div><div class="doc-title">TBM 회의록</div></div>
        <div class="serial"><span class="stamp" id="stamp" hidden>작성 예시</span><span>문서번호<strong data-out="documentNumber"></strong></span></div>
      </div>
      <dl class="meta">
        <div><dt>현장명</dt><dd data-out="siteName"></dd></div>
        <div><dt>회의 일시</dt><dd data-out="tbmDate"></dd></div>
        <div><dt>진행자</dt><dd data-out="presenter"></dd></div>
        <div><dt>작업 인원</dt><dd data-out="crew"></dd></div>
      </dl>
      <div class="task"><b>오늘의 작업</b><strong data-out="todayWork"></strong></div>
      <h3>위험요인과 개선대책</h3>
      <table class="hazards"><colgroup><col style="width:25%"><col style="width:18%"><col style="width:39%"><col style="width:18%"></colgroup>
        <thead><tr id="risk-head"></tr></thead><tbody id="risks"></tbody></table>
      <div id="loose-out"></div>
      <h3>회의 내용</h3>
      <div class="note"><b>준수·주의사항</b><span data-out="keyControl"></span></div>
      <div class="note"><b>근로자 의견</b><span data-out="workerProposals"></span></div>
      <div class="note"><b>반영 결과</b><span data-out="proposalResponse"></span></div>
      <h3>참석자 <span>서명은 참석자가 직접</span></h3>
      <table class="sign"><colgroup><col style="width:8%"><col style="width:20%"><col style="width:22%"><col style="width:8%"><col style="width:20%"><col style="width:22%"></colgroup>
        <thead><tr id="roster-head"></tr></thead><tbody id="roster"></tbody></table>
      <h3>결재</h3>
      <table class="approve"><thead><tr id="approve-head"></tr></thead><tbody><tr id="approve-body"></tr></tbody></table>
      <div class="footnote"><span>작성일 <b data-out="compileDate"></b></span><span>작성자 <b data-out="compiler"></b></span></div>
    </article></div></div>
    <div class="actions">
      <button type="button" id="check">검토</button>
      <button type="button" id="save-hwpx">한글 저장 (.hwpx)</button>
      <button type="button" id="save-dclx">DocLang 저장 (.dclx)</button>
      <button type="button" id="print" class="filled">인쇄 / PDF 저장</button>
    </div>
  </aside>
</main>
<footer class="foot">Provided by <strong>황룡건설(주)</strong> · Developed by ㈜라텔웍스</footer>
`;

const PAGE_SCRIPT = String.raw`
'use strict';
(function () {
  // ── 상수 ──
  var API = { state: '/api/tbm/state', save: '/api/tbm/save', review: '/api/tbm/review', file: '/api/tbm/export' };
  var DOC_ID = 'daily_tbm';
  var DEFAULT_SLOTS = 6;
  var MIN_ROWS = 2;
  var SLOT_STEP = 2;
  var SAVE_DELAY_MS = 2500;
  var DATE_INPUT = /^\d{4}-\d{2}-\d{2}$/;
  var DATETIME_INPUT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
  var DATETIME_TEXT = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/;
  /** 구획마다 놓는 글 칸 — memo 는 여러 줄, wide 는 한 줄을 다 쓴다 */
  var LAYOUT = {
    meeting: [
      { key: 'todayWork', memo: true, wide: true },
      { key: 'siteName', wide: true }, { key: 'tbmDate', kind: 'datetime-local', wide: true },
      { key: 'presenter' }, { key: 'crew' }
    ],
    speech: [
      { key: 'keyControl', memo: true, wide: true },
      { key: 'workerProposals', memo: true, wide: true },
      { key: 'proposalResponse', memo: true, wide: true }
    ],
    meta: [{ key: 'documentNumber' }, { key: 'compiler' }, { key: 'compileDate', kind: 'date' }]
  };
  /** 표가 대신하지 못해 글 그대로 남긴 칸을 보여 줄 자리 */
  var LOOSE_PLACES = {
    'loose-rows': ['hazardsToday', 'riskDecisionToday', 'improvementToday'],
    'loose-people': ['participants', 'attendees']
  };
  /** 작성 예시 — 가상의 현장·가상의 인물. 위험성 판단과 이행 확인은 적지 않은 상태로 둔다 */
  var SAMPLE = {
    values: {
      siteName: '한빛 업무시설 신축공사', tbmDate: '2026-12-15T07:30', presenter: '박감독', crew: '6명',
      todayWork: 'A동 4층 거푸집 해체',
      keyControl: '작업 구역과 변경된 이동 경로를 함께 확인한다.',
      workerProposals: '자재 반출 동선과 보행 통로가 겹치는 곳을 표시해 주세요.',
      proposalResponse: '오전 현장 순회 때 표시할 위치를 함께 확인하기로 함.',
      documentNumber: 'TBM-261215-01', compileDate: '2026-12-15', compiler: '김안전'
    },
    rows: [
      { hazard: '해체 자재 낙하', riskDecision: '판단 전', improvement: '해체 구역 아래 통행로 변경 검토', result: '확인 전' },
      { hazard: '차량·보행 동선 교차', riskDecision: '판단 전', improvement: '자재 반출 시간 조정 검토', result: '확인 전' }
    ],
    attendees: ['', '', '', '', '', ''],
    loose: {}
  };

  // ── 상태 ──
  var schema = null;
  var prefill = null;
  var mode = 'real';
  var store = { real: null, sample: null };
  var saveTimer = null;
  var unsaved = false;

  function $(id) { return document.getElementById(id); }
  function make(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function emptyRow() { return { hazard: '', riskDecision: '', improvement: '', result: '' }; }
  function rowHasText(row) { return Object.keys(row).some(function (key) { return String(row[key] || '').trim() !== ''; }); }
  function doc() { return store[mode]; }
  function labelOf(key) { return (schema.fields[key] && schema.fields[key].label) || key; }
  function needOf(key) { return Boolean(schema.fields[key] && schema.fields[key].required); }

  /** 서버가 준 값을 화면 상태로 — 빈 행·빈 서명란을 채워 적을 자리를 만든다 */
  function toState(given) {
    var state = { values: {}, rows: [], attendees: [], loose: {} };
    var source = given || {};
    Object.keys(source.values || {}).forEach(function (key) { state.values[key] = String(source.values[key] || ''); });
    (source.rows || []).forEach(function (row) {
      var item = emptyRow();
      Object.keys(item).forEach(function (key) { item[key] = String(row[key] || ''); });
      state.rows.push(item);
    });
    while (state.rows.length < MIN_ROWS) state.rows.push(emptyRow());
    state.attendees = (source.attendees || []).map(function (name) { return String(name || ''); });
    if (state.attendees.length === 0) for (var i = 0; i < DEFAULT_SLOTS; i += 1) state.attendees.push('');
    if (state.attendees.length % SLOT_STEP) state.attendees.push('');
    Object.keys(source.loose || {}).forEach(function (key) { state.loose[key] = String(source.loose[key] || ''); });
    var stamp = DATETIME_TEXT.exec(state.values.tbmDate || '');
    if (stamp) state.values.tbmDate = stamp[1] + 'T' + stamp[2];
    return state;
  }

  /** 서명 칸의 글에서 성명만 — 괄호 안(직함·서명 표기)은 뺀다 */
  function nameOf(raw) {
    var text = String(raw || '').trim();
    var open = text.indexOf('(');
    var close = text.lastIndexOf(')');
    if (open < 0 || close < open) return text;
    return text.slice(0, open).trim();
  }

  // ── 입력 칸 ──
  function field(box, id, title, value, options, change) {
    var opts = options || {};
    var wrap = make('div', 'field' + (opts.wide ? ' wide' : ''));
    var label = make('label', '', title);
    label.htmlFor = id;
    if (opts.need) {
      label.appendChild(document.createTextNode(' '));
      var mark = make('span', 'need', '(필수)');
      label.appendChild(mark);
    }
    var control = document.createElement(opts.memo ? 'textarea' : 'input');
    if (opts.memo) control.rows = opts.rows || 2; else control.type = opts.kind || 'text';
    control.id = id;
    control.value = value || '';
    if (opts.need) control.setAttribute('aria-required', 'true');
    if (opts.hint) control.placeholder = opts.hint;
    control.addEventListener('input', function () { change(control.value); renderPaper(); touch(); });
    wrap.appendChild(label);
    wrap.appendChild(control);
    box.appendChild(wrap);
    return control;
  }

  /** 날짜·시각 칸 — 달력으로 적을 수 없는 글(이전에 적어 둔 값)은 글 칸으로 보여 지우지 않는다 */
  function kindFor(item, value) {
    if (item.kind === 'date') return !value || DATE_INPUT.test(value) ? 'date' : 'text';
    if (item.kind === 'datetime-local') return !value || DATETIME_INPUT.test(value) ? 'datetime-local' : 'text';
    return 'text';
  }

  function buildFields(boxId) {
    var box = $(boxId);
    box.replaceChildren();
    LAYOUT[boxId].forEach(function (item) {
      var value = doc().values[item.key] || '';
      field(box, 'f-' + item.key, labelOf(item.key), value,
        { memo: item.memo, wide: item.wide, kind: kindFor(item, value), need: needOf(item.key) },
        function (next) { doc().values[item.key] = next; });
    });
  }

  function buildRecords(focusIndex) {
    var box = $('records');
    box.replaceChildren();
    doc().rows.forEach(function (row, index) {
      var group = make('div', 'group');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', '위험요인 항목 ' + (index + 1));
      var head = make('div', 'line wide');
      head.style.marginTop = '0';
      head.appendChild(make('h3', '', '항목 ' + (index + 1)));
      var remove = make('button', '', '삭제');
      remove.type = 'button';
      remove.setAttribute('aria-label', '항목 ' + (index + 1) + ' 삭제');
      remove.disabled = doc().rows.length <= 1;
      remove.addEventListener('click', function () {
        if (rowHasText(row) && !window.confirm('항목 ' + (index + 1) + '에 적은 내용을 지울까요?')) return;
        doc().rows.splice(index, 1);
        buildRecords();
        renderPaper();
        touch();
      });
      head.appendChild(remove);
      group.appendChild(head);
      var first = null;
      schema.rowColumns.forEach(function (column, at) {
        var control = field(group, 'r-' + index + '-' + column.key, column.label, row[column.key],
          { memo: true, wide: true },
          function (next) { row[column.key] = next; });
        if (at === 0) first = control;
      });
      box.appendChild(group);
      // 새로 더한 항목의 첫 칸으로 간다(화면에 붙인 뒤라야 초점이 간다)
      if (focusIndex === index && first) first.focus();
    });
  }

  function buildPeople(focusIndex) {
    var box = $('people');
    box.replaceChildren();
    doc().attendees.forEach(function (name, index) {
      var control = field(box, 'p-' + index, '참석자 ' + (index + 1), name, {}, function (next) { doc().attendees[index] = next; });
      if (focusIndex === index) control.focus();
    });
    $('minus').disabled = doc().attendees.length <= SLOT_STEP;
  }

  function buildApproval() {
    var box = $('approval');
    box.replaceChildren();
    schema.approval.forEach(function (item, index) {
      if (!item.signKey) return;
      var title = '결재 ' + (index + 1) + ' — ' + item.role + (item.action ? ' (' + item.action + ')' : '');
      field(box, 'f-' + item.signKey, title, doc().values[item.signKey] || '',
        { wide: true, need: needOf(item.signKey), hint: '성명' },
        function (next) { doc().values[item.signKey] = next; });
    });
  }

  /** 표가 대신하지 못한 글 — 지우지 않고 보여 주며 고칠 수 있다 */
  function buildLoose() {
    Object.keys(LOOSE_PLACES).forEach(function (boxId) {
      var box = $(boxId);
      box.replaceChildren();
      var keys = LOOSE_PLACES[boxId].filter(function (key) { return doc().loose[key] !== undefined; });
      if (keys.length === 0) return;
      var group = make('div', 'group');
      group.appendChild(make('h3', 'wide', '이전에 글로 적어 둔 내용'));
      group.appendChild(make('p', 'hint wide', '표로 옮기지 못해 적힌 그대로 두었습니다. 문서에도 그대로 실립니다. 표로 옮겨 적었다면 이 글은 지워도 됩니다.'));
      keys.forEach(function (key) {
        field(group, 'l-' + key, labelOf(key), doc().loose[key], { memo: true, wide: true, rows: 3 },
          function (next) { doc().loose[key] = next; });
      });
      box.appendChild(group);
    });
  }

  function buildEditor() {
    Object.keys(LAYOUT).forEach(buildFields);
    buildRecords();
    buildPeople();
    buildApproval();
    buildLoose();
  }

  // ── 미리보기 ──
  function shown(key) {
    var value = doc().values[key] || '';
    return key === 'tbmDate' ? value.replace('T', ' ') : value;
  }

  function cellOf(text, label) {
    var cell = make('td', '', text);
    cell.setAttribute('data-label', label);
    return cell;
  }

  function renderPaper() {
    document.querySelectorAll('[data-out]').forEach(function (node) { node.textContent = shown(node.getAttribute('data-out')); });
    $('stamp').hidden = mode !== 'sample';

    // 위험요인 — 적은 행만 싣는다. 하나도 적지 않았으면 손으로 적을 빈 줄을 둔다
    var written = doc().rows.filter(rowHasText);
    var rows = written.length > 0 ? written : doc().rows;
    var risks = $('risks');
    risks.replaceChildren();
    rows.forEach(function (row) {
      var line = make('tr');
      schema.rowColumns.forEach(function (column) { line.appendChild(cellOf(row[column.key], column.label)); });
      risks.appendChild(line);
    });

    var looseOut = $('loose-out');
    looseOut.replaceChildren();
    Object.keys(doc().loose).forEach(function (key) {
      if (!String(doc().loose[key] || '').trim()) return;
      var note = make('div', 'note loose');
      note.appendChild(make('b', '', labelOf(key)));
      note.appendChild(make('span', '', doc().loose[key]));
      looseOut.appendChild(note);
    });

    var roster = $('roster');
    roster.replaceChildren();
    var people = doc().attendees;
    for (var i = 0; i < people.length; i += SLOT_STEP) {
      var pair = make('tr');
      for (var j = i; j < i + SLOT_STEP; j += 1) {
        var has = j < people.length;
        pair.appendChild(cellOf(has ? String(j + 1) : '', schema.attendeeHeaders[0]));
        pair.appendChild(cellOf(has ? people[j] : '', schema.attendeeHeaders[1]));
        pair.appendChild(cellOf('', schema.attendeeHeaders[2]));
      }
      roster.appendChild(pair);
    }

    // 결재 — 역할과 순서는 문서가 정한 결재선. 성명만 싣고 서명 자리는 비워 둔다
    var body = $('approve-body');
    body.replaceChildren();
    schema.approval.forEach(function (item) {
      var cell = make('td');
      cell.setAttribute('data-label', item.role);
      cell.appendChild(make('span', 'who', item.signKey ? nameOf(doc().values[item.signKey]) : ''));
      cell.appendChild(make('span', 'sig', '(서명)'));
      body.appendChild(cell);
    });
  }

  function renderHeads() {
    var riskHead = $('risk-head');
    riskHead.replaceChildren();
    schema.rowColumns.forEach(function (column) { riskHead.appendChild(make('th', '', column.label)); });
    var rosterHead = $('roster-head');
    rosterHead.replaceChildren();
    for (var i = 0; i < SLOT_STEP; i += 1) schema.attendeeHeaders.forEach(function (text) { rosterHead.appendChild(make('th', '', text)); });
    var approveHead = $('approve-head');
    approveHead.replaceChildren();
    schema.approval.forEach(function (item) {
      var head = make('th', '', item.role);
      if (item.action) head.appendChild(make('small', '', item.action));
      approveHead.appendChild(head);
    });
  }

  // ── 저장 ──
  function payload() {
    var state = doc();
    return { values: state.values, rows: state.rows, attendees: state.attendees, loose: state.loose };
  }

  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (response) { return response.json(); });
  }

  function clock() {
    var now = new Date();
    return String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  }

  function save(auto) {
    if (mode !== 'real') return Promise.resolve();
    window.clearTimeout(saveTimer);
    unsaved = false;
    return post(API.save, { form: { values: store.real.values, rows: store.real.rows, attendees: store.real.attendees, loose: store.real.loose }, autosave: Boolean(auto) })
      .then(function (data) { $('saved').textContent = data.ok ? '저장됨 ' + clock() : '저장하지 못했습니다'; })
      .catch(function () { $('saved').textContent = '저장하지 못했습니다'; });
  }

  /** 내 회의록을 고치면 잠시 뒤 저장한다. 작성 예시는 저장하지 않는다 */
  function touch() {
    if (mode !== 'real') return;
    unsaved = true;
    $('saved').textContent = '저장 전';
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(function () { save(true); }, SAVE_DELAY_MS);
  }

  // ── 검토·내려받기 ──
  function showReview(review, check, fileLabel) {
    var box = $('review');
    box.replaceChildren();
    $('review-empty').hidden = true;
    var total = review.errors + review.warnings;
    box.appendChild(make('p', '', total === 0
      ? '입력 검사에서 빠진 항목이나 확인할 점이 없습니다. (' + clock() + ')'
      : '빠졌거나 바로잡을 것 ' + review.errors + '건 · 확인할 것 ' + review.warnings + '건 (' + clock() + ')'));
    if (review.issues.length > 0) {
      var list = make('ul');
      review.issues.forEach(function (issue) {
        var item = make('li', issue.severity === 'error' ? 'error' : 'warning');
        item.appendChild(make('span', 'tag', issue.severity === 'error' ? '바로잡기' : '확인'));
        item.appendChild(document.createTextNode(issue.message));
        list.appendChild(item);
      });
      if (review.more > 0) list.appendChild(make('li', '', '이 밖에 ' + review.more + '건이 더 있습니다. 위 항목을 채운 뒤 다시 검토하세요.'));
      box.appendChild(list);
    }
    if (check) {
      box.appendChild(make('h3', '', fileLabel + ' 파일 대조'));
      var lines = make('ul');
      check.lines.forEach(function (text) { lines.appendChild(make('li', check.ok ? 'same' : 'warning', text)); });
      box.appendChild(lines);
    }
    $('review-box').focus();
  }

  function showFailure(text) {
    var box = $('review');
    box.replaceChildren();
    $('review-empty').hidden = true;
    var list = make('ul');
    list.appendChild(make('li', 'error', text));
    box.appendChild(list);
    $('review-box').focus();
  }

  function busy(on) {
    ['check', 'save-hwpx', 'save-dclx'].forEach(function (id) { $(id).disabled = on; });
  }

  function review() {
    busy(true);
    post(API.review, { form: payload() })
      .then(function (data) { if (data.ok) showReview(data.review, null, ''); else showFailure(data.reason || '검토하지 못했습니다'); })
      .catch(function () { showFailure('검토하지 못했습니다'); })
      .then(function () { busy(false); });
  }

  function fileName(extension) {
    var day = doc().values.compileDate || '';
    if (!DATE_INPUT.test(day)) {
      var now = new Date();
      day = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    }
    return DOC_ID + '-' + day + (mode === 'sample' ? '-예시' : '') + '.' + extension;
  }

  function download(base64, mime, name) {
    var binary = atob(base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    var link = document.createElement('a');
    var address = URL.createObjectURL(new Blob([bytes], { type: mime }));
    link.href = address;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(function () { URL.revokeObjectURL(address); }, 0);
  }

  function saveFile(extension) {
    busy(true);
    post(API.file, { form: payload(), format: extension })
      .then(function (data) {
        if (!data.ok) { showFailure(data.reason || '파일을 만들지 못했습니다'); return; }
        download(data.base64, data.mime, fileName(extension));
        showReview(data.review, data.check, data.label);
      })
      .catch(function () { showFailure('파일을 만들지 못했습니다'); })
      .then(function () { busy(false); });
  }

  // ── 보기 전환 ──
  function setMode(next) {
    if (next === 'sample' && !store.sample) store.sample = toState(copy(SAMPLE));
    if (mode === 'real' && unsaved) save(true);
    mode = next;
    $('mode-real').setAttribute('aria-pressed', String(mode === 'real'));
    $('mode-sample').setAttribute('aria-pressed', String(mode === 'sample'));
    $('mode-note').hidden = mode !== 'sample';
    $('real-tools').hidden = mode !== 'real';
    $('notices').hidden = mode !== 'real' || $('notices').children.length === 0;
    buildEditor();
    renderPaper();
  }

  function showNotices(list) {
    var box = $('notices');
    box.replaceChildren();
    (list || []).forEach(function (text) { box.appendChild(make('li', '', text)); });
    box.hidden = box.children.length === 0;
  }

  function bind() {
    $('mode-real').addEventListener('click', function () { setMode('real'); });
    $('mode-sample').addEventListener('click', function () { setMode('sample'); });
    $('more').addEventListener('click', function () {
      doc().rows.push(emptyRow());
      buildRecords(doc().rows.length - 1);
      renderPaper();
      touch();
    });
    $('plus').addEventListener('click', function () {
      var first = doc().attendees.length;
      for (var i = 0; i < SLOT_STEP; i += 1) doc().attendees.push('');
      $('people-status').textContent = '';
      buildPeople(first);
      renderPaper();
      touch();
    });
    $('minus').addEventListener('click', function () {
      var people = doc().attendees;
      var tail = people.slice(people.length - SLOT_STEP);
      if (tail.some(function (name) { return name.trim() !== ''; })) {
        $('people-status').textContent = '마지막 두 칸에 성명이 있어 줄이지 않았습니다. 성명을 먼저 지워 주세요.';
        return;
      }
      people.length = people.length - SLOT_STEP;
      $('people-status').textContent = '';
      buildPeople();
      renderPaper();
      touch();
    });
    $('reset').addEventListener('click', function () {
      if (!window.confirm('지금 적은 내용을 모두 지우고 새 회의록으로 시작할까요? 저장해 둔 내용도 비워집니다.')) return;
      store.real = toState(copy(prefill));
      showNotices([]);
      buildEditor();
      renderPaper();
      save(false);
    });
    $('check').addEventListener('click', review);
    $('save-hwpx').addEventListener('click', function () { saveFile('hwpx'); });
    $('save-dclx').addEventListener('click', function () { saveFile('dclx'); });
    $('print').addEventListener('click', function () { window.print(); });
    window.addEventListener('pagehide', function () {
      if (!unsaved || !store.real) return;
      fetch(API.save, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ form: { values: store.real.values, rows: store.real.rows, attendees: store.real.attendees, loose: store.real.loose }, autosave: true }) });
    });
  }

  fetch(API.state)
    .then(function (response) { return response.json(); })
    .then(function (data) {
      if (!data.ok) throw new Error(data.reason || '');
      schema = data.schema;
      prefill = data.prefill;
      store.real = toState(data.state);
      renderHeads();
      showNotices(data.state.notices);
      bind();
      setMode('real');
      $('saved').textContent = data.saved ? '저장해 둔 내용을 불러왔습니다' : '';
    })
    .catch(function () {
      $('saved').textContent = '양식을 불러오지 못했습니다. 화면을 새로 고쳐 주세요.';
    });
})();
`;

const TBM_PAGE = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TBM 회의록 작성</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
${PAGE_BODY}
<script>${PAGE_SCRIPT}</script>
</body>
</html>`;
