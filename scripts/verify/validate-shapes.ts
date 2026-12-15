// ─────────────────────────────────────────────────────────────────────────────
// validate-shapes
//
// SHACL declarative 검증 — shapes/safety-shapes.ttl 의 룰을 그래프 노드 전체에 적용.
// rdf-validate-shacl (zazuko) + jsonld 표준 라이브러리 조합.
//
// Document 는 파일 경로로 sub-class 분류 (general vs guide):
//   - documents/guides/*.jsonld → safety:DocumentGuide
//   - 그 외 documents/*.jsonld   → safety:DocumentGeneral
//
// 검증이 "대상이 없어서 통과"하지 않도록 입력을 함께 점검한다:
//   - 읽지 못한 파일, @id·@type 이 없는 파일, RDF 변환에 실패한 파일
//   - 적은 타입이 RDF 에 실리지 않은 노드 (문맥 정의에 없는 타입 이름은 변환에서 조용히 사라진다)
//   - 대상 노드가 0개인 규칙 (sh:targetClass)
//   - 파일 경로로 가른 문서 분류 수와 RDF 에 실린 수가 다른 경우
// 하나라도 있으면 SHACL 위반이 0건이어도 실패다.
//
// 사용:
//   npm run validate-shapes              # 요약
//   npm run validate-shapes -- --verbose # 위반 상세
//   npm run validate-shapes -- --strict  # 위반 시 exit 1 (CI)
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import jsonld from "jsonld";
// rdf-validate-shacl / @zazuko/env-node 는 자체 타입 제공 — 과거 @ts-expect-error 는 더 이상 필요 없음.
import SHACLValidator from "rdf-validate-shacl";
import rdf from "@zazuko/env-node";

// @zazuko/env-node 는 rdf-ext + clownface + N3 parser 통합 환경.
// SHACLValidator 가 요구하는 모든 메서드 (clownface, dataset, namedNode 등) 제공.
const factory: any = rdf;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = join(__dirname, "..", "..");
const NODES_ROOT = join(REPO_ROOT, "src/ontology/graph/nodes");
const SHAPES_PATH = join(REPO_ROOT, "shapes/safety-shapes.ttl");
const CONTEXT_PATH = join(REPO_ROOT, "src/ontology/graph/context.jsonld");
const SAFETY_NS = "https://safety.ratelworks.org/ontology/v1/";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SH_TARGET_CLASS = "http://www.w3.org/ns/shacl#targetClass";
/**
 * 파일 경로로 가르는 문서 하위 분류. 문맥 정의(context.jsonld)에 없는 이름이라
 * 짧은 이름("DocumentGeneral")으로 적으면 RDF 변환에서 사라진다 — 전체 IRI 로 싣는다.
 */
export const DOC_GENERAL_CLASS = `${SAFETY_NS}DocumentGeneral`;
export const DOC_GUIDE_CLASS = `${SAFETY_NS}DocumentGuide`;

// ─── Turtle → RDF dataset (zazuko env 사용) ───
async function loadTurtleDataset(turtle: string) {
  return await rdf.dataset().import(rdf.formats.parsers.import("text/turtle", Readable.from([turtle]))!);
}

/** 검증에 넣을 노드 하나 — file 은 보고에 쓰는 이름, raw 는 JSON-LD 본문 */
export interface NodeSource {
  file: string;
  raw: Record<string, any>;
}

export interface LoadedGraph {
  dataset: any;
  nodeCount: number;
  subSchemaInfo: { general: number; guide: number };
  /** 타입 IRI → 그 타입으로 실린 노드 수 */
  typeCounts: Map<string, number>;
  /** 입력 점검에서 걸린 것 (읽기 실패·변환 실패·사라진 타입) */
  problems: string[];
}

interface JsonLdTerm {
  termType: string;
  value: string;
  language?: string;
  datatype?: { value: string };
}

function toTerm(term: JsonLdTerm, blankPrefix: string): any {
  if (term.termType === "NamedNode") return factory.namedNode(term.value);
  // 익명 노드 이름(_:b0 …)은 파일마다 다시 0부터 붙는다 — 파일 번호를 붙여 서로 다른 노드로 남긴다
  if (term.termType === "BlankNode") return factory.blankNode(`${blankPrefix}${term.value.replace(/^_:/, "")}`);
  if (term.language) return factory.literal(term.value, term.language);
  return factory.literal(term.value, term.datatype ? factory.namedNode(term.datatype.value) : undefined);
}

/** 문서 노드에 파일 경로 기준 하위 분류를 붙인다 */
function classifyTypes(file: string, raw: Record<string, any>, subSchemaInfo: { general: number; guide: number }): string[] {
  const types: string[] = Array.isArray(raw["@type"]) ? [...raw["@type"]] : [raw["@type"]];
  if (types.includes("Document")) {
    if (file.includes("documents/guides/")) {
      types.push(DOC_GUIDE_CLASS);
      subSchemaInfo.guide++;
    } else {
      types.push(DOC_GENERAL_CLASS);
      subSchemaInfo.general++;
    }
  }
  return types;
}

// ─── JSON-LD 노드들 → RDF dataset (Document sub-class 부여) ───
export async function buildDataset(sources: NodeSource[]): Promise<LoadedGraph> {
  const ctx = JSON.parse(readFileSync(CONTEXT_PATH, "utf8"));
  const dataset = factory.dataset();
  const subSchemaInfo = { general: 0, guide: 0 };
  const typeCounts = new Map<string, number>();
  const problems: string[] = [];
  let nodeCount = 0;

  for (const [index, { file, raw }] of sources.entries()) {
    if (!raw["@id"] || !raw["@type"]) {
      problems.push(`${file} — @id 또는 @type 이 없어 검증 대상에서 빠진다`);
      continue;
    }
    const types = classifyTypes(file, raw, subSchemaInfo);
    nodeCount++;
    let quads: Array<{ subject: JsonLdTerm; predicate: JsonLdTerm; object: JsonLdTerm }>;
    let subjectIri: string;
    try {
      const expanded = (await jsonld.expand({ ...raw, "@type": types, "@context": ctx["@context"] })) as Array<Record<string, any>>;
      subjectIri = String(expanded[0]?.["@id"] ?? "");
      quads = (await jsonld.toRDF(expanded)) as unknown as typeof quads;
    } catch (e) {
      problems.push(`${file} — RDF 변환 실패: ${(e as Error).message.slice(0, 120)}`);
      continue;
    }
    const blankPrefix = `n${index}_`;
    const ownTypes = new Set<string>();
    for (const q of quads) {
      dataset.add(factory.quad(toTerm(q.subject, blankPrefix), toTerm(q.predicate, blankPrefix), toTerm(q.object, blankPrefix)));
      if (q.predicate.value === RDF_TYPE && q.subject.termType === "NamedNode" && q.subject.value === subjectIri) {
        ownTypes.add(q.object.value);
      }
    }
    for (const t of ownTypes) typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1);
    const declared = new Set(types).size;
    if (ownTypes.size < declared) {
      problems.push(`${file} — 적은 타입 ${declared}개(${types.join(", ")}) 가운데 ${ownTypes.size}개만 RDF 에 실린다 (문맥 정의에 없는 타입 이름)`);
    }
  }
  return { dataset, nodeCount, subSchemaInfo, typeCounts, problems };
}

/** 그래프 노드 폴더의 모든 jsonld 파일을 읽는다 — 읽지 못한 파일은 problems 로 돌려준다 */
export function readNodeSources(): { sources: NodeSource[]; problems: string[] } {
  const sources: NodeSource[] = [];
  const problems: string[] = [];
  function walk(dir: string): void {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith(".jsonld")) {
        const file = relative(NODES_ROOT, full);
        try {
          sources.push({ file, raw: JSON.parse(readFileSync(full, "utf8")) });
        } catch (e) {
          problems.push(`${file} — JSON 으로 읽지 못함: ${(e as Error).message.slice(0, 80)}`);
        }
      }
    }
  }
  walk(NODES_ROOT);
  return { sources, problems };
}

interface Violation {
  focusNode: string;
  path: string;
  message: string;
  severity: string;
  sourceShape: string;
}

export interface ShapeValidation {
  conforms: boolean;
  violations: Violation[];
  /** 규칙이 겨누는 클래스 → 그 클래스로 실린 노드 수 */
  targetCounts: Map<string, number>;
  /** 입력 점검에서 걸린 것 — 하나라도 있으면 conforms 는 거짓이다 */
  problems: string[];
  graph: LoadedGraph;
}

/**
 * 노드들을 SHACL 규칙으로 검증한다.
 * requireAllTargets 가 참이면(전체 그래프 검증) 대상이 0개인 규칙도 문제로 센다.
 */
export async function validateSources(sources: NodeSource[], opts: { requireAllTargets: boolean }): Promise<ShapeValidation> {
  const shapes = await loadTurtleDataset(readFileSync(SHAPES_PATH, "utf8"));
  const graph = await buildDataset(sources);
  const problems = [...graph.problems];

  // 규칙이 겨누는 클래스마다 실제 대상 수
  const targetCounts = new Map<string, number>();
  for (const q of shapes.match(null, factory.namedNode(SH_TARGET_CLASS), null)) {
    targetCounts.set(q.object.value, graph.typeCounts.get(q.object.value) ?? 0);
  }
  if (opts.requireAllTargets) {
    for (const [cls, count] of targetCounts) {
      if (count === 0) problems.push(`규칙 대상 ${cls.replace(SAFETY_NS, "safety:")} 의 노드가 0개 — 이 규칙은 아무것도 검사하지 않는다`);
    }
    const general = graph.typeCounts.get(DOC_GENERAL_CLASS) ?? 0;
    const guide = graph.typeCounts.get(DOC_GUIDE_CLASS) ?? 0;
    if (general !== graph.subSchemaInfo.general || guide !== graph.subSchemaInfo.guide) {
      problems.push(`문서 분류 수와 RDF 에 실린 수가 다르다 — 일반 ${graph.subSchemaInfo.general}→${general}, 가이드 ${graph.subSchemaInfo.guide}→${guide}`);
    }
  }

  const validator = new SHACLValidator(shapes, { factory });
  const report: any = await validator.validate(graph.dataset);
  const violations: Violation[] = [];
  for (const r of (report.results || []) as any[]) {
    const msgArr = Array.isArray(r.message) ? r.message : [r.message].filter(Boolean);
    violations.push({
      focusNode: r.focusNode?.value || "(unknown)",
      path: r.path?.value || "(no path)",
      message: msgArr[0]?.value || msgArr[0] || "(no message)",
      severity: r.severity?.value?.split("#")[1] || "Violation",
      sourceShape: r.sourceShape?.value || "(unknown)",
    });
  }
  return { conforms: Boolean(report.conforms) && problems.length === 0, violations, targetCounts, problems, graph };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const verbose = args.has("--verbose");
  const strict = args.has("--strict");

  console.log("[load] 그래프 노드 → JSON-LD expand → RDF 변환…");
  const { sources, problems: readProblems } = readNodeSources();
  const result = await validateSources(sources, { requireAllTargets: true });
  const problems = [...readProblems, ...result.problems];
  const { violations, graph } = result;
  console.log(`[load] 노드: ${graph.nodeCount} (Document general=${graph.subSchemaInfo.general}, guide=${graph.subSchemaInfo.guide})`);
  console.log(`[load] data: ${graph.dataset.size} triples\n`);

  // 그룹화
  const byShape: Record<string, Violation[]> = {};
  for (const v of violations) {
    const shape = v.sourceShape.split("#")[1] || v.sourceShape.replace(SAFETY_NS, "");
    byShape[shape] ??= [];
    byShape[shape].push(v);
  }

  console.log("┌──────────────────────────────────────────────┐");
  console.log("│  SHACL 검증 결과                              │");
  console.log("└──────────────────────────────────────────────┘");
  console.log(`전체 노드: ${graph.nodeCount}`);
  console.log(`전체 triples: ${graph.dataset.size}`);
  console.log(`규칙별 대상: ${[...result.targetCounts].map(([cls, n]) => `${cls.replace(SAFETY_NS, "")}=${n}`).join(", ")}`);
  console.log(`위반: ${violations.length}건`);
  console.log(`입력 점검: ${problems.length}건\n`);

  for (const [shape, list] of Object.entries(byShape).sort((a, b) => b[1].length - a[1].length)) {
    console.log(`[${shape}] ${list.length}건`);
    const limit = verbose ? list.length : 5;
    for (const v of list.slice(0, limit)) {
      const focus = v.focusNode.replace("https://safety.ratelworks.org/", "").replace(/\//g, ":");
      const path = v.path.split("#")[1] || v.path.split("/").pop() || v.path;
      console.log(`  - ${focus}.${path} — ${v.message}`);
    }
    if (!verbose && list.length > limit) {
      console.log(`    ... ${list.length - limit}건 더`);
    }
    console.log();
  }
  if (problems.length > 0) {
    console.log(`[입력 점검] ${problems.length}건`);
    for (const p of problems.slice(0, verbose ? problems.length : 10)) console.log(`  - ${p}`);
    if (!verbose && problems.length > 10) console.log(`    ... ${problems.length - 10}건 더`);
    console.log();
  }

  const ok = result.conforms && readProblems.length === 0;
  if (ok) {
    console.log("✅ PASS — 모든 노드가 SHACL shapes 통과");
  } else {
    console.log(`❌ FAIL — SHACL 위반 ${violations.length}건 · 입력 점검 ${problems.length}건`);
  }

  if (strict && !ok) {
    process.exit(1);
  }
}

// 다른 스크립트가 불러 쓸 때는 실행하지 않는다
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error("validate-shapes 실패:", e);
    process.exit(2);
  });
}
