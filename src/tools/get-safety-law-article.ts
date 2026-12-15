import { z } from "zod";
import type { ToolDefinition, McpToolResult } from "../lib/types.js";
import {
  getArticle,
  listLaws,
  getLawHeaderMeta,
  type LawCode,
} from "../lib/safety-laws-loader.js";
import { legalRefToIri } from "../lib/article-iri-map.js";
import { getNode } from "../lib/graph-nodes-loader.js";
import { findMeasuresCiting, CONTROL_LEVEL_LABEL, type FieldMeasure } from "../lib/field-measures.js";
import { findSupplementsFor, type SupplementForArticle } from "../lib/supplements.js";
import { findKoshaMediaFor, type KoshaMedia } from "../lib/kosha-media.js";
import { findUpcomingChangesFor, loadUpcomingLawChangeTable, type UpcomingChange } from "../lib/upcoming-law-changes.js";

// 파일 최상단 상수 — 특정 조문 원문 조회
/** 법률인 법령 키 — 시행령·시행규칙·규칙(regulation)과 구분한다. 조문 노드의 법령 종류 표기는 일부가 섞여 있어 키로 가른다 */
const STATUTE_KEYS: ReadonlySet<string> = new Set(["산안법", "중처법", "건진법"]);
/** 조문 노드의 법령 종류 가운데 권고 기준인 것 (고시·지침) */
const NOTICE_LEGISLATION_TYPES: ReadonlySet<string> = new Set(["Notification", "Notice"]);
/** "굴착공사 표준안전 작업지침 제5조" · "… §5의2" → 법령명과 조 번호 */
const NOTICE_REF_PATTERN = /^(.*?)\s*(?:§\s*|제\s*)(\d+)\s*조?(?:\s*의\s*(\d+))?/;


/** 현장 감소대책 표시 선택지 — 조문만 필요한 호출은 'none' */
const FIELD_MEASURE_MODES = ["show", "none"] as const;
type FieldMeasureMode = (typeof FIELD_MEASURE_MODES)[number];

/** 조문 응답에 보여 줄 현장 대책 수 — 넘으면 줄인 건수를 적는다 (전체는 structuredContent 에) */
const MAX_FIELD_MEASURES_SHOWN = 12;
/** 조문 응답에 보여 줄 부칙 수와 부칙 본문 길이 — 넘으면 줄인 건수를 적는다 (전체는 structuredContent 에) */
const MAX_SUPPLEMENTS_SHOWN = 6;
const SUPPLEMENT_TEXT_CHARS = 220;
/** 조문 응답에 보여 줄 공단 연관 자료 수 */
const MAX_MEDIA_SHOWN = 8;
/** 시행예정 개정 하나에서 보여 줄 달라지는 줄 수와 줄 길이 — 넘으면 줄인 건수를 적는다 (전체는 structuredContent 에) */
const MAX_UPCOMING_LINES = 8;
const UPCOMING_LINE_CHARS = 300;

/** 달라지는 줄 묶음 — 줄 수와 줄 길이를 줄여서 */
function upcomingLines(label: string, lines: string[]): string[] {
  if (lines.length === 0) return [];
  const shown = lines.slice(0, MAX_UPCOMING_LINES).map((l) => `  - ${l.length > UPCOMING_LINE_CHARS ? `${l.slice(0, UPCOMING_LINE_CHARS)}…` : l}`);
  return [`- ${label}`, ...shown, ...(lines.length > MAX_UPCOMING_LINES ? [`  - … 외 ${lines.length - MAX_UPCOMING_LINES}줄 (전체는 structuredContent.upcomingChanges)`] : [])];
}

/** 시행예정 개정 하나 — 시행일·공포번호, 달라지는 줄, 부칙의 시행일 조 */
function upcomingBlock(c: UpcomingChange): string[] {
  const passed = c.status === "passed";
  const lines = [`### ${c.effectiveDate} 시행${passed ? " (시행일이 지났습니다)" : ""} — ${c.promulgation} (${c.promulgationDate} 공포) · ${c.kind}`, ""];
  if (passed) lines.push("> 이 수록본을 만든 뒤 시행일이 지났습니다. 위 본문이 개정 전 문구일 수 있으니 법제처 현행본을 확인하세요.", "");
  lines.push(...upcomingLines(c.kind === "신설" ? "새로 생기는 조문" : "새로 들어가는 줄", c.added), ...upcomingLines("빠지는 줄", c.removed));
  if (c.effectiveDates.length > 1) lines.push(`- 이 개정의 시행일: ${c.effectiveDates.join(" · ")} — 규정마다 시행일이 다릅니다. 아래 시행일 조를 보세요.`);
  if (c.effectiveClause) lines.push(`- 부칙의 시행일 조: ${c.effectiveClause.replace(/\s+/g, " ")}`);
  lines.push("");
  return lines;
}

/** 이 조문에 예정된 개정 — 공포됐지만 아직 시행 전이라 위 본문에는 없는 것 */
export async function upcomingSection(iri: string | null, today?: string): Promise<{ md: string; data?: UpcomingChange[] }> {
  if (!iri) return { md: "" };
  const found = await findUpcomingChangesFor(iri, today);
  if (found.length === 0) return { md: "" };
  const table = await loadUpcomingLawChangeTable();
  const lines = [
    "",
    `## 시행예정 개정 — ${found.length}건`,
    "",
    found.some((c) => c.status === "passed")
      ? `> 아래 개정 가운데 시행일이 지난 것이 있습니다. 위 본문은 ${table.checkedAt} 에 확인한 문구라 그 개정이 들어 있지 않을 수 있습니다 — 법제처 현행본을 확인하세요.`
      : `> 위 본문은 지금 시행 중인 문구입니다. 아래는 공포됐지만 아직 시행 전인 개정으로, 시행일부터 문구가 바뀝니다 (법제처 시행일 기준 본문, ${table.checkedAt} 확인).`,
    "",
  ];
  for (const c of found) lines.push(...upcomingBlock(c));
  return { md: lines.join("\n"), data: found };
}

/** 현행 법령에는 없고 시행예정 개정으로 새로 생기는 조문 — 시행 전이라는 사실과 예정 본문을 낸다. 해당 없으면 null */
export async function findUpcomingOnlyArticle(ref: string, today?: string): Promise<McpToolResult | null> {
  const m = ref.trim().match(NOTICE_REF_PATTERN);
  if (!m || !m[1].trim()) return null;
  const canonical = legalRefToIri(m[1].trim(), `§${m[2]}`).canonical;
  if (!canonical) return null;
  const num = m[3] ? `${m[2]}의${m[3]}` : m[2];
  const iri = `art:${canonical}:${num}`;
  const found = (await findUpcomingChangesFor(iri, today)).filter((c) => c.kind === "신설");
  if (found.length === 0) return null;
  const first = found[0];
  const table = await loadUpcomingLawChangeTable();
  const md = [
    `# ${first.lawName} 제${num.replace("의", "조의")}${num.includes("의") ? "" : "조"} ${first.title} — ${first.status === "passed" ? "수록본에 아직 없는 조문 (시행일 지남)" : "아직 시행 전인 조문"}`,
    "",
    `> 이 조문의 **시행일은 ${first.effectiveDate}** 입니다 (${first.promulgation}, ${first.promulgationDate} 공포). ${first.status === "passed" ? "이 수록본을 만든 뒤 시행일이 지났습니다 — 법제처 현행본을 확인하세요." : "지금은 효력이 없습니다 — 현행 의무의 근거로 인용하지 마세요."}`,
    `> 법제처 시행일 기준 본문, ${table.checkedAt} 확인`,
    ...(first.effectiveDates.length > 1 ? [`> 이 개정의 시행일: ${first.effectiveDates.join(" · ")} — 규정마다 시행일이 다릅니다.`] : []),
    ...(first.effectiveClause ? [`> 부칙의 시행일 조: ${first.effectiveClause.replace(/\s+/g, " ")}`] : []),
    "",
    "---",
    "",
    first.text ?? first.added.join("\n"),
    "",
  ].join("\n");
  return { content: [{ type: "text", text: md }], structuredContent: { query: { ref }, found: false, upcomingOnly: true, iri, upcomingChanges: found } };
}

/** 이 조문을 언급한 부칙 — 언제부터 시행·적용되는지, 경과조치가 있는지 */
async function supplementSection(iri: string | null): Promise<{ md: string; data?: SupplementForArticle[] }> {
  if (!iri) return { md: "" };
  const found = await findSupplementsFor(iri);
  if (found.length === 0) return { md: "" };
  const lines = [
    "",
    `## 이 조문에 관한 부칙 — ${found.length}건`,
    "",
    "> 부칙 본문이 이 조문을 언급한 것입니다(시행일·적용례·경과조치·특례). 최근 공포된 부칙부터 보입니다.",
    "",
  ];
  for (const s of found.slice(0, MAX_SUPPLEMENTS_SHOWN)) {
    // 제목에 이미 있는 부칙 조 머리말 "제N조(제목)" 은 본문에서 뺀다
    const body = s.text.replace(/\s+/g, " ").trim().replace(/^제\d+조(?:의\d+)?\s*\([^)]*\)\s*/, "");
    lines.push(`- **[${s.kindLabel}]** ${s.title}: ${body.length > SUPPLEMENT_TEXT_CHARS ? `${body.slice(0, SUPPLEMENT_TEXT_CHARS)}…` : body}`);
  }
  if (found.length > MAX_SUPPLEMENTS_SHOWN) lines.push(`- … 외 ${found.length - MAX_SUPPLEMENTS_SHOWN}건`);
  lines.push("");
  return { md: lines.join("\n"), data: found };
}

/** 이 조문 옆에 QR 로 실린 공단 자료실 자료 (만화로 보는 산업안전보건기준에 관한 규칙) */
async function koshaMediaSection(iri: string | null): Promise<{ md: string; data?: KoshaMedia[] }> {
  if (!iri) return { md: "" };
  const found = await findKoshaMediaFor(iri);
  if (found.length === 0) return { md: "" };
  const lines = [
    "",
    `## 공단 연관 자료 — ${found.length}건`,
    "",
    "> 안전보건공단 「만화로 보는 산업안전보건기준에 관한 규칙」이 이 조문 옆에 QR 로 실어 둔 공단 자료실 자료입니다. 내용은 공단 자료실에서 보세요.",
    "",
  ];
  for (const m of found.slice(0, MAX_MEDIA_SHOWN)) lines.push(`- ${m.form ? `**[${m.form}]** ` : ""}${m.title}${m.url ? ` — ${m.url}` : ""}`);
  if (found.length > MAX_MEDIA_SHOWN) lines.push(`- … 외 ${found.length - MAX_MEDIA_SHOWN}건`);
  lines.push("");
  return { md: lines.join("\n"), data: found };
}

/** 이 조문을 근거로 한 공종 단계의 감소대책 — 조문이 현장에서 어떤 조치로 쓰이는지 */
async function fieldMeasureSection(
  iri: string | null,
  mode: FieldMeasureMode,
): Promise<{ md: string; data?: { total: number; works: string[]; measures: FieldMeasure[] } }> {
  if (!iri || mode === "none") return { md: "" };
  const measures = await findMeasuresCiting(iri);
  if (measures.length === 0) return { md: "" };
  const works = [...new Set(measures.flatMap((m) => m.works))].sort((a, b) => a.localeCompare(b, "ko"));
  const lines = [
    "",
    `## 이 조문을 근거로 한 현장 감소대책 — ${measures.length}건, 공종 ${works.length}개`,
    "",
    `> 공종 단계 자료에서 이 조문을 근거로 든 대책입니다. 조문의 문장이 아니라 현장 조치를 적은 문장입니다.`,
    "",
  ];
  for (const m of measures.slice(0, MAX_FIELD_MEASURES_SHOWN)) {
    const level = m.controlLevel ? ` [${CONTROL_LEVEL_LABEL[m.controlLevel] ?? m.controlLevel}]` : "";
    lines.push(`- ${m.scope ? `**${m.scope}** — ` : ""}${m.variant ? `(${m.variant}) ` : ""}${m.measure}${level} · ${m.works.join(", ")}`);
  }
  if (measures.length > MAX_FIELD_MEASURES_SHOWN) {
    lines.push(`- … 외 ${measures.length - MAX_FIELD_MEASURES_SHOWN}건 (전체는 structuredContent.fieldMeasures.measures)`);
  }
  lines.push("", `공종: ${works.join(", ")}`);
  return { md: lines.join("\n"), data: { total: measures.length, works, measures } };
}

const inputSchema = z.object({
  ref: z
    .string()
    .describe(
      "조문 참조 — 예: '산안법 §36', '§38', '산안기준규칙 §38', '중처법 §4', '산업안전보건법 시행규칙 §37'",
    ),
  lawCode: z
    .enum([
      "osha",
      "osha-decree",
      "osha-rule",
      "osha-standard",
      "severe-accident",
      "risk-assessment-notice",
    ])
    .optional()
    .describe("명시적 법령 코드 지정 (ref 에 법령명 없을 때)"),
  fieldMeasures: z
    .enum(FIELD_MEASURE_MODES)
    .default("show")
    .describe("이 조문을 근거로 한 현장 감소대책을 함께 볼지 — 'show'(기본) / 'none'(조문만)"),
});

type Input = z.infer<typeof inputSchema>;

/** 조문 노드로만 수록한 고시·지침의 조문을 찾아 응답을 만든다. 법령명을 식별하지 못하면 null. */
async function findNoticeArticle(ref: string, mode: FieldMeasureMode): Promise<McpToolResult | null> {
  const m = ref.trim().match(NOTICE_REF_PATTERN);
  let canonical: string | null;
  let num: string;
  if (m && m[1].trim()) {
    canonical = legalRefToIri(m[1].trim(), `§${m[2]}`).canonical;
    num = m[3] ? `${m[2]}의${m[3]}` : m[2];
  } else {
    // 조문 번호 없이 고시 이름만 — 번호 붙은 조문 없이 본문 한 덩어리인 고시는 "본문" 노드로 찾는다
    canonical = legalRefToIri(ref.trim().replace(/\s*본문$/, ""), "").canonical;
    num = "본문";
  }
  if (!canonical) return null;
  const iri = `art:${canonical}:${num}`;
  const node = (await getNode(iri)) as
    | { title?: string; description?: string; legislationIdentifier?: string; legislationDate?: string; legislationType?: string; _meta?: Record<string, unknown> }
    | undefined;
  if (!node?.description) return null;
  const lawName = node.legislationIdentifier ?? canonical;
  const meta = node._meta ?? {};
  // 근거 등급은 찾은 경로가 아니라 조문 노드에 적힌 법령 종류로 정한다 — 법·시행령·규칙은 의무, 고시·지침은 권고
  const isNotice = NOTICE_LEGISLATION_TYPES.has(node.legislationType ?? "");
  const md = [
    num === "본문" ? `# ${lawName}` : `# ${lawName} §${num} ${node.title ?? ""}`,
    "",
    `> **법령**: ${lawName}${meta.admRulNo ? ` (고용노동부${String(meta.admRulKind ?? "고시")} 제${String(meta.admRulNo)}호)` : ""}`,
    num === "본문" ? "> **조문**: 본문 (번호 붙은 조문이 없는 고시)" : `> **조문**: §${num} ${node.title ?? ""}`,
    `> **발령일**: ${node.legislationDate ?? "(미기재)"}`,
    `> **출처 URL**: ${typeof meta.sourceUrl === "string" ? meta.sourceUrl : "https://www.law.go.kr"}`,
    `> **마지막 동기화**: ${typeof meta.fetchedAt === "string" ? meta.fetchedAt : "(미기재)"}`,
    `> **저작권**: 저작권법 §7 비보호 저작물 (자유 인용)`,
    "",
    "---",
    "",
    node.description,
    "",
    "---",
    "",
    isNotice
      ? "**인용 시 근거 등급**: `basisType: notice` / `legalWeight: recommended` — 사업주에게 지도·권고하는 기술상 지침입니다. 법적 의무는 상위 법령(산업안전보건법·안전보건규칙) 조문으로 확인하세요."
      : "**인용 시 근거 등급**: `basisType: law | regulation` / `legalWeight: mandatory`",
  ].join("\n");
  const field = await fieldMeasureSection(iri, mode);
  const upcoming = await upcomingSection(iri);
  const supplements = await supplementSection(iri);
  const media = await koshaMediaSection(iri);
  return {
    content: [{ type: "text", text: md + upcoming.md + supplements.md + media.md + field.md }],
    structuredContent: {
      query: { ref },
      found: true,
      ...(upcoming.data ? { upcomingChanges: upcoming.data } : {}),
      ...(supplements.data ? { supplements: supplements.data } : {}),
      ...(media.data ? { koshaMedia: media.data } : {}),
      ...(field.data ? { fieldMeasures: field.data } : {}),
      iri,
      law: lawName,
      article: num,
      title: node.title ?? "",
      source: "graph_node",
      basisType: isNotice ? "notice" : STATUTE_KEYS.has(canonical) ? "law" : "regulation",
      legalWeight: isNotice ? "recommended" : "mandatory",
    },
  };
}

/** ref 에 법령명이 없고 법령 코드를 받았으면 그 법령의 약칭을 앞에 붙인다 — 조문 노드와 시행예정 표에서 찾는 경로는 법령명으로 법령을 가린다 */
function refWithLaw(ref: string, lawCode?: string): string {
  if (!lawCode) return ref;
  const m = ref.trim().match(NOTICE_REF_PATTERN);
  if (!m || m[1].trim()) return ref;
  const law = listLaws().find((l) => l.code === lawCode);
  return law ? `${law.shortName} ${ref.trim()}` : ref;
}

async function handler(rawInput: unknown): Promise<McpToolResult> {
  const input: Input = inputSchema.parse(rawInput ?? {});

  const article = await getArticle(input.ref, input.lawCode as LawCode | undefined);

  // 본문 파일로 수록하지 않고 조문 노드로만 가진 고시·지침은 노드에서 찾는다
  if (!article) {
    const named = refWithLaw(input.ref, input.lawCode);
    const fromGraph = await findNoticeArticle(named, input.fieldMeasures);
    if (fromGraph) return fromGraph;
    // 현행 법령에는 없지만 시행예정 개정으로 새로 생기는 조문
    const upcomingOnly = await findUpcomingOnlyArticle(named);
    if (upcomingOnly) return upcomingOnly;
  }

  if (!article) {
    const availableLaws = listLaws()
      .map((l) => `- ${l.shortName} (${l.code})`)
      .join("\n");
    const md = [
      `# 조문 조회 실패: "${input.ref}"`,
      "",
      "매칭되는 조문이 번들에 없습니다. 다음을 확인하세요:",
      "",
      "1. 법령명을 포함해서 재시도 (예: `산안법 §36`, `산안기준규칙 §38`)",
      "2. `search_safety_laws` 로 키워드 기반 검색",
      "3. 번들에 없는 조문은 법제처 원문 확인: https://www.law.go.kr",
      "",
      "## 번들된 법령 목록",
      "",
      availableLaws,
    ].join("\n");

    return {
      content: [{ type: "text", text: md }],
      structuredContent: {
        query: input,
        found: false,
        availableLaws: listLaws(),
      },
    };
  }

  // 법령 헤더 메타 조회 (검토 상태·기준일·출처 URL)
  const headerMeta = await getLawHeaderMeta(article.lawCode);

  const statusBadge = (() => {
    switch (headerMeta.reviewStatus) {
      case "verified":
        return "✅ 원문 대조 완료";
      case "partial":
        return "🟡 부분 검증 (일부 조문만 확인됨)";
      case "needs_review":
        return "⚠ 조문 재대조 권장";
      default:
        return "ℹ️ 검토 상태 미기재";
    }
  })();

  // MD 응답
  const md = [
    `# ${article.lawShortName} ${article.ref} ${article.title}`,
    "",
    `> **법령**: ${article.lawShortName}`,
    `> **조문**: ${article.ref} ${article.title}`,
    `> **현행 기준**: ${headerMeta.currentLawId ?? "(법령 헤더 미기재)"}`,
    `> **출처 URL**: ${headerMeta.sourceUrl ?? "https://www.law.go.kr"}`,
    `> **마지막 동기화**: ${headerMeta.lastSyncedAt ?? "(미기재)"}`,
    `> **검토 상태**: ${statusBadge}`,
    headerMeta.manualReviewRequired
      ? `> **검토 필요 여부**: ${headerMeta.manualReviewRequired}`
      : "",
    headerMeta.nextReviewDue
      ? `> **다음 검토 권장**: ${headerMeta.nextReviewDue}`
      : "",
    `> **저작권**: 저작권법 §7 비보호 저작물 (자유 인용)`,
    "",
    "---",
    "",
    article.body.replace(/^##\s+§[^\n]+\n/, ""), // 헤딩 중복 제거
    "",
    "---",
    "",
    "**인용 시 근거 등급**: `basisType: law | regulation` / `legalWeight: mandatory`",
    "",
    headerMeta.reviewStatus === "verified"
      ? "> ✅ 본 조문은 법제처 현행본과 직접 대조 검증 완료."
      : headerMeta.reviewStatus === "partial"
        ? "> 🟡 본 법령은 일부 조문만 원문 검증됨. 해당 조문 인용 전 법제처 현행본 확인 권장."
        : "> ⚠ 본 법령은 기준일 메타만 확인됐으며 개별 조문 원문 재대조를 권장한다. 법적 판단·판례 참조 시 법제처 공식본 필수.",
  ]
    .filter((x) => x !== "")
    .join("\n");

  const articleIri = legalRefToIri(article.lawShortName, article.ref).iri;
  const field = await fieldMeasureSection(articleIri, input.fieldMeasures);
  const upcoming = await upcomingSection(articleIri);
  const supplements = await supplementSection(articleIri);
  const media = await koshaMediaSection(articleIri);

  return {
    content: [{ type: "text", text: md + upcoming.md + supplements.md + media.md + field.md }],
    structuredContent: {
      query: input,
      found: true,
      ...(upcoming.data ? { upcomingChanges: upcoming.data } : {}),
      ...(articleIri ? { iri: articleIri } : {}),
      ...(supplements.data ? { supplements: supplements.data } : {}),
      ...(media.data ? { koshaMedia: media.data } : {}),
      ...(field.data ? { fieldMeasures: field.data } : {}),
      article: {
        lawCode: article.lawCode,
        lawShortName: article.lawShortName,
        ref: article.ref,
        title: article.title,
        basisType: "law",
        legalWeight: "mandatory",
      },
      lawMeta: headerMeta,
    },
  };
}

export const getSafetyLawArticleTool: ToolDefinition = {
  name: "get_safety_law_article",
  title: "법령 조문 본문 조회",
  description:
    "특정 법령 조문의 원문을 Markdown 으로 반환. ref 는 '산안법 §36', '§38', '산안기준규칙 §38', '중처법 §4' 같이 법령명+조번호 형식. LLM 이 위험성평가·작업계획서 작성 시 'mandatory 근거' 로 이 응답을 그대로 인용. 본문은 지금 시행 중인 문구이고, 공포됐지만 아직 시행 전인 개정이 있으면 「시행예정 개정」 구역에 시행일·달라지는 줄·부칙의 시행일 조를 따로 붙인다(현행 본문과 섞지 않는다). 아직 시행 전이라 현행 법령에 없는 조문을 물으면 조회 실패가 아니라 시행일과 예정 본문으로 답한다. 저작권법 §7 비보호 저작물이라 복제·재배포 자유.",
  inputSchema,
  handler,
};
