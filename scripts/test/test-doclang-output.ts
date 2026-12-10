#!/usr/bin/env tsx
/**
 * DocLang 출력 포맷 회귀 테스트.
 *
 * 의존성 추가 없이 현 repo의 tsx 테스트 패턴으로 실행한다.
 */
import "./isolated-storage.js"; // 저장 폴더를 임시 폴더로 — 사용자 문서 폴더에 파일을 남기지 않는다
import { XMLParser } from "fast-xml-parser";
import { TOOLS } from "../../src/tool-registry.js";
import type { McpToolResult } from "../../src/lib/types.js";
import type { DocumentNode } from "../../src/lib/graph-nodes-loader.js";
import {
  DOCLANG_VERSION,
  DOCLANG_NAMESPACE,
  serializeSafetyDocumentToDoclang,
  tableToOtsl,
} from "../../src/lib/doclang-serializer.js";

const DOC_ID = "daily_tbm";
const TEST_DRAFT = {
  tbmDate: "2026-05-04T07:30",
  todayWork: "A동 굴착 & 양중 <테스트>",
  siteName: "테스트 현장",
  supervisor: "테스트 책임자",
};
const XML_PARSER = new XMLParser({ ignoreAttributes: false });

function requireTool(name: string) {
  const tool = TOOLS.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`tool not found: ${name}`);
  return tool;
}

async function callTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  const result = await requireTool(name).handler(input);
  if (result.isError) {
    throw new Error(`${name} failed: ${result.content?.[0]?.text ?? "unknown"}`);
  }
  return result;
}

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

/** 루트 요소가 DocLang 네임스페이스를 선언하고 현재 버전을 적었는지 */
function hasDoclangRoot(xml: string): boolean {
  return xml.startsWith(`<doclang xmlns="${DOCLANG_NAMESPACE}" version="${DOCLANG_VERSION}">`);
}

function textOf(result: McpToolResult): string {
  return result.content?.[0]?.text ?? "";
}

function parseXml(xml: string): Record<string, unknown> {
  return XML_PARSER.parse(xml) as Record<string, unknown>;
}

function testOtslMergedGrid(): void {
  const xml = tableToOtsl({
    hasHeader: true,
    rows: [
      [
        { text: "열1", isHeader: true },
        { text: "열2-3", isHeader: true, colSpan: 2 },
        {},
      ],
      [
        { text: "행병합", rowSpan: 2 },
        { text: "양방향", rowSpan: 2, colSpan: 2 },
        {},
      ],
      [{}, {}, {}],
    ],
  });

  assert(xml.includes("<ched/>열2-3"), "column header must use ched token");
  assert(xml.includes("<lcel/>"), "colSpan covered cell must use lcel token");
  assert(xml.includes("<ucel/>"), "rowSpan covered cell must use ucel token");
  assert(xml.includes("<xcel/>"), "rowSpan+colSpan covered cell must use xcel token");
  assert(xml.includes("<nl/>"), "table rows must end with nl token");
}

function testHeaderDirection(): void {
  // 첫 행 전체 헤더 = 열 헤더 밴드 (가로로 나란함 → 전부 ched, rhed 금지)
  const headerBand = tableToOtsl({
    rows: [
      [{ text: "역할", isHeader: true }, { text: "성명", isHeader: true }, { text: "일자", isHeader: true }],
      [{ text: "사업주" }, { text: "홍길동" }, { text: "2026-06-12" }],
    ],
  });
  assert((headerBand.match(/<ched\/>/g) ?? []).length === 3, "first-row header band must be all ched");
  assert(!headerBand.includes("<rhed/>"), "horizontal header band must not emit rhed");

  // 첫 열에 세로로 쌓인 헤더 = 행 헤더 (rhed)
  const keyColumn = tableToOtsl({
    rows: [
      [{ text: "항목", isHeader: true }, { text: "내용", isHeader: true }],
      [{ text: "현장명", isHeader: true }, { text: "테스트 현장" }],
      [{ text: "작성일", isHeader: true }, { text: "2026-06-12" }],
    ],
  });
  assert(keyColumn.includes("<rhed/>현장명"), "stacked first-column headers must be rhed");
  assert(keyColumn.includes("<rhed/>작성일"), "last stacked header must also be rhed");
  assert(keyColumn.includes("<ched/>항목"), "top-left corner of header band must stay ched");
}

function testSerializerStructure(): void {
  const document: DocumentNode = {
    "@id": "doc:test_doclang",
    "@type": "Document",
    docId: "test_doclang",
    title: "테스트 & <문서>",
    description: "설명 & <검증>",
    cycle: "test",
    requiredFields: [
      { key: "filledField", label: "작성 <필드>", source: "test" },
      { key: "emptyField", label: "미작성 <필드>", source: "test" },
    ],
    reviewRules: [],
    sections: [
      {
        title: "섹션 & <A>",
        legalSource: "산안법 & 기준",
        fields: [
          { key: "filledField", label: "작성 <필드>", required: true },
          { key: "emptyField", label: "미작성 <필드>", required: true },
        ],
      },
    ],
    legalBasis: ["art:test:<basis>&1"],
    retention: "3년 & 보관",
  };

  const xml = serializeSafetyDocumentToDoclang({
    document,
    draft: { filledField: "A & B <C> \"D\"" + String.fromCharCode(7) + "BEL" },
    sections: document.sections ?? [],
    kosha: [],
    hazards: [],
    controls: [],
    directControlIris: new Set(),
    legalBodyByIri: new Map(),
    hazardFallbackSuppressed: false,
    documentCategory: "test_category",
    missingRequiredCount: 1,
  });

  assert(hasDoclangRoot(xml), "root must declare DocLang namespace and pin version");
  // 대조군 — 네임스페이스 선언이 빠진 루트, 버전이 다른 루트는 실패해야 한다
  assert(!hasDoclangRoot(xml.replace(` xmlns="${DOCLANG_NAMESPACE}"`, "")), "root without namespace must be rejected");
  assert(!hasDoclangRoot(xml.replace(`version="${DOCLANG_VERSION}"`, 'version="0.6"')), "root with another version must be rejected");
  assert(xml.includes("<head>"), "metadata head must exist");
  assert(xml.includes("<title>테스트 &amp; &lt;문서&gt;</title>"), "head/title must be XML escaped");
  assert(!/<doclang[^>]*>\s*<custom>/.test(xml), "root-level custom must not be emitted");
  assert(xml.includes("<heading level=\"1\"><custom>"), "domain custom must live inside an element");
  assert(xml.includes("<doc_id>test_doclang</doc_id>"), "docId custom metadata must be present");
  assert(
    xml.includes("<legal_basis><iri>art:test:&lt;basis&gt;&amp;1</iri></legal_basis>"),
    "legal basis IRI must be stored in element-level custom",
  );
  assert(xml.includes("<field_region>"), "fillable field region must be emitted");
  assert(
    xml.includes("<field_item><key>미작성 &lt;필드&gt;</key><value class=\"fillable\"></value></field_item>"),
    "missing input must be represented as fillable value",
  );
  assert(xml.includes("A &amp; B &lt;C&gt; &quot;D&quot;BEL"), "field value must be XML escaped");
  assert(!xml.includes(String.fromCharCode(7)), "XML 1.0 illegal control characters must be stripped");
  assert(parseXml(xml).doclang, "DocLang XML must parse");
}

async function testGenerateSafetyDocumentIntegration(): Promise<void> {
  const defaultMd = await callTool("generate_safety_document", {
    docId: DOC_ID,
    useProfile: false,
    draft: TEST_DRAFT,
  });
  const explicitMd = await callTool("generate_safety_document", {
    docId: DOC_ID,
    useProfile: false,
    format: "md",
    draft: TEST_DRAFT,
  });
  const doclang = await callTool("generate_safety_document", {
    docId: DOC_ID,
    useProfile: false,
    format: "doclang",
    draft: TEST_DRAFT,
  });

  // 형식을 주지 않으면 정본(.dclx)을 저장하고, 응답은 같은 Markdown 본문(미리보기) 뒤에 정본 경로를 붙인다
  assert(typeof defaultMd.structuredContent?.dclxPath === "string", "omitted format must save the canonical .dclx");
  assert(textOf(defaultMd).startsWith(`${textOf(explicitMd)}\n\n---\n\n> 📄 **정본(.dclx)을 저장했습니다**`), "omitted format must return the md body as preview followed by the canonical path");
  assert(hasDoclangRoot(textOf(doclang)), "doclang format must return XML with namespace and version");
  assert(textOf(doclang).includes("<field_region>"), "doclang output must include field_region");
  assert(textOf(doclang).includes("<custom>"), "doclang output must preserve element-level custom metadata");
  assert(textOf(doclang).includes("A동 굴착 &amp; 양중 &lt;테스트&gt;"), "doclang output must escape draft values");
  assert(parseXml(textOf(doclang)).doclang, "generated DocLang XML must parse");

  // 공백 규칙(DocLang 0.9~) — <content> 밖의 줄바꿈은 한 칸으로 읽히므로, 여러 줄 입력은 <content> 로 감싸 전달한다
  const multiLine = await callTool("generate_safety_document", {
    docId: DOC_ID,
    useProfile: false,
    format: "doclang",
    draft: { ...TEST_DRAFT, todayWork: "1층 굴착\n2층 거푸집 조립" },
  });
  assert(
    textOf(multiLine).includes("<value><content>1층 굴착\n2층 거푸집 조립</content></value>"),
    "multi-line draft value must be wrapped in <content>",
  );
  // 대조군 — 한 줄 값은 감싸지 않는다
  assert(!textOf(doclang).includes("<content>A동"), "single-line draft value must not be wrapped in <content>");
  // 문단(<text>) 안에는 줄바꿈이 남지 않는다 — 여러 줄 본문은 줄마다 문단으로 나뉜다
  assert(!/<text>[^<]*\n[^<]*<\/text>/.test(textOf(multiLine)), "<text> paragraphs must not contain line breaks");

  const mdStructured = explicitMd.structuredContent ?? {};
  const doclangStructured = doclang.structuredContent ?? {};
  for (const key of ["docId", "title", "koshaGuideCount", "hazardCount", "controlCount", "sectionsCount", "legalBasisCount", "bodyMarkdownLength"]) {
    assert(
      mdStructured[key] === doclangStructured[key],
      `structuredContent.${key} must stay identical across formats`,
    );
  }
}

async function main(): Promise<void> {
  testOtslMergedGrid();
  testHeaderDirection();
  testSerializerStructure();
  await testGenerateSafetyDocumentIntegration();
  console.log(JSON.stringify({
    ok: true,
    version: DOCLANG_VERSION,
    otslMergedGrid: true,
    headerDirection: true,
    serializerStructure: true,
    generateSafetyDocumentIntegration: true,
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
