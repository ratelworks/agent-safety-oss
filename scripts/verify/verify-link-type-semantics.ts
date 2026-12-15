#!/usr/bin/env tsx
/**
 * verify-link-type-semantics.ts — 관계 양끝의 실제 타입을 선언과 전수 대조한다
 *
 * 선언은 두 곳에 있다.
 *   - 운영 프로필(profile.jsonld)의 LinkType — fromObjectType → toObjectType (여럿이면 그 가운데 하나)
 *   - 뼈대(skeleton.jsonld)의 ObjectProperty — rdfs:domain → rdfs:range (owl:unionOf 면 그 가운데 하나)
 *
 * 그래프 노드의 그 관계를 하나도 빼지 않고 읽어, 주어·대상 노드의 타입이 선언에 맞는지 본다.
 *   - 타입은 노드에 적힌 이름이 아니라 문맥 정의(context.jsonld)로 펼친 IRI 로 비교한다
 *     (Activity 와 WorkActivity 처럼 같은 IRI 로 펴지는 이름은 같은 타입이다).
 *   - 뼈대의 rdfs:subClassOf 를 따라 하위 클래스는 상위 클래스 선언에 맞는 것으로 본다.
 *
 * 선언 밖 조합(주어 타입 → 대상 타입)은 기준선 파일에 적힌 것만 통과한다.
 *   - 기준선에 없는 조합이 생기면 실패 — 새 어긋남을 막는다.
 *   - 기준선에 있는데 그래프에 더는 없는 조합도 실패 — 기준선을 실제와 같게 둔다.
 *   - 대상 노드가 없는 관계는 실패.
 * 기준선은 "선언을 넓힐지 자료를 고칠지 아직 정하지 않은 조합"의 목록이다. 손으로만 고친다.
 * 맞는 쓰임으로 확인한 조합은 기준선이 아니라 선언(프로필·뼈대)에 적는다.
 *
 * 끝에 검사기 자체 점검을 돌린다 — 잘못된 타입·없는 대상·낡은 기준선을 넣은 사본이 실제로 걸리는지.
 *
 * 사용: tsx scripts/verify/verify-link-type-semantics.ts [--pairs]
 *   --pairs  기준선에 있는 조합까지 건수와 함께 모두 보여 준다
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const PROFILE_PATH = resolve(ROOT, "src", "ontology", "operational", "profile.jsonld");
const SKELETON_PATH = resolve(ROOT, "src", "ontology", "skeleton", "skeleton.jsonld");
const CONTEXT_PATH = resolve(ROOT, "src", "ontology", "graph", "context.jsonld");
const NODES_DIR = resolve(ROOT, "src", "ontology", "graph", "nodes");
const BASELINE_PATH = resolve(__dirname, "link-type-known-deviations.json");
const SAFETY_PREFIX = "safety:";
/** 운영 프로필에서 그래프 노드로 구현된 관계의 상태값 */
const IMPLEMENTED_STATUS = "implemented";
const PAIR_ARROW = " → ";
const UNTYPED = "(타입 없음)";
/** 선언에 여러 클래스를 적었을 때 화면에 보여 주는 구분 */
const CLASS_OR = " | ";
/** 조합마다 보여 주는 예시 수 */
const EXAMPLES_PER_PAIR = 1;
/** 새 조합·없는 대상을 화면에 보여 주는 최대 줄 수 */
const MAX_LISTED = 20;

// ── 타입 ────────────────────────────────────────────────────────────
type RawNode = Record<string, unknown>;

export type DeclarationSource = "profile" | "skeleton";

export interface LinkDeclaration {
  source: DeclarationSource;
  /** 노드에 적는 관계 이름 (safety: 접두 없이) */
  predicate: string;
  /** 주어 클래스 — 여럿이면 그 가운데 하나. 선언이 없으면 undefined (어떤 주어든 맞는다) */
  from?: string[];
  /** 대상 클래스 — 여럿이면 그 가운데 하나 */
  to: string[];
}

export interface GraphNode {
  id: string;
  file: string;
  raw: RawNode;
}

export interface PairStat {
  pair: string;
  count: number;
  examples: string[];
}

export interface DeclarationResult {
  declaration: LinkDeclaration;
  total: number;
  conforming: number;
  /** 선언 밖 조합 — 건수 많은 순 */
  deviations: PairStat[];
  /** 대상 노드가 없는 관계 */
  missingTargets: string[];
}

export type Baseline = Record<DeclarationSource, Record<string, string[]>>;

export interface BaselineDiff {
  /** 기준선에 없는 선언 밖 조합 */
  unexpected: Array<{ declaration: LinkDeclaration; stat: PairStat }>;
  /** 기준선에 있는데 그래프에 없는 조합 */
  stale: Array<{ source: DeclarationSource; predicate: string; pair: string }>;
  missingTargets: string[];
}

// ── 읽기 ────────────────────────────────────────────────────────────
function readJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

function idOf(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof (value as RawNode)["@id"] === "string") return (value as RawNode)["@id"] as string;
  return undefined;
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

/** 문맥 정의의 이름 → 펼친 IRI (접두 꼴 그대로 — safety:Hazard) */
export function loadTermMap(contextPath = CONTEXT_PATH): Map<string, string> {
  const raw = readJson(contextPath)["@context"];
  const merged: RawNode = Array.isArray(raw) ? Object.assign({}, ...raw.filter((x) => x && typeof x === "object")) : raw;
  const terms = new Map<string, string>();
  for (const [term, value] of Object.entries(merged)) {
    if (term.startsWith("@")) continue;
    const id = idOf(value);
    if (id) terms.set(term, id);
  }
  return terms;
}

/** 클래스 → 자기 자신과 모든 상위 클래스 (뼈대의 rdfs:subClassOf 를 따라) */
export function loadSuperClasses(skeletonPath = SKELETON_PATH): Map<string, Set<string>> {
  const parents = new Map<string, string[]>();
  for (const item of asArray<RawNode>(readJson(skeletonPath)["@graph"])) {
    const id = idOf(item);
    if (!id) continue;
    const supers = asArray(item["rdfs:subClassOf"]).map(idOf).filter((x): x is string => Boolean(x));
    if (supers.length > 0) parents.set(id, supers);
  }
  const closure = new Map<string, Set<string>>();
  const collect = (cls: string, seen: Set<string>): void => {
    if (seen.has(cls)) return;
    seen.add(cls);
    for (const parent of parents.get(cls) ?? []) collect(parent, seen);
  };
  for (const cls of parents.keys()) {
    const seen = new Set<string>();
    collect(cls, seen);
    closure.set(cls, seen);
  }
  return closure;
}

/** 선언에 적힌 클래스들 — 클래스 하나({"@id"}) 또는 합집합({"owl:unionOf": {"@list": [...]}}) */
function classRefs(value: unknown): string[] {
  if (value && typeof value === "object" && !Array.isArray(value) && "owl:unionOf" in (value as RawNode)) {
    const union = (value as RawNode)["owl:unionOf"];
    const members = union && typeof union === "object" && !Array.isArray(union) && "@list" in (union as RawNode) ? (union as RawNode)["@list"] : union;
    return asArray(members as unknown).map(idOf).filter((x): x is string => Boolean(x));
  }
  return asArray(value).map(idOf).filter((x): x is string => Boolean(x));
}

export function loadDeclarations(profilePath = PROFILE_PATH, skeletonPath = SKELETON_PATH): LinkDeclaration[] {
  const declarations: LinkDeclaration[] = [];
  const stripPrefix = (iri: string): string => (iri.startsWith(SAFETY_PREFIX) ? iri.slice(SAFETY_PREFIX.length) : iri);

  const profileItems = asArray<RawNode>(readJson(profilePath)["@graph"]);
  const classOfObjectType = new Map<string, string>();
  for (const item of profileItems) {
    if (!asArray(item["@type"]).includes("safety:ObjectType")) continue;
    const id = idOf(item);
    const cls = idOf(item["safety:mapsToClass"]);
    if (id && cls) classOfObjectType.set(id, cls);
  }
  for (const item of profileItems) {
    if (!asArray(item["@type"]).includes("safety:LinkType")) continue;
    if (item["safety:implementationStatus"] !== IMPLEMENTED_STATUS) continue; // 실행 중 저장되는 관계는 그래프 노드가 없다
    const classesOf = (key: string): string[] =>
      asArray(item[key]).map((ref) => {
        const cls = classOfObjectType.get(idOf(ref) ?? "");
        if (!cls) throw new Error(`운영 프로필의 관계 선언이 모르는 객체 타입을 가리킴: ${idOf(item)} ${key} → ${idOf(ref)}`);
        return cls;
      });
    const from = classesOf("safety:fromObjectType");
    const to = classesOf("safety:toObjectType");
    const predicate = stripPrefix(String(item["safety:implementedByPredicate"] ?? ""));
    if (!predicate || from.length === 0 || to.length === 0) throw new Error(`운영 프로필의 관계 선언을 읽을 수 없음: ${idOf(item)}`);
    declarations.push({ source: "profile", predicate, from, to });
  }

  for (const item of asArray<RawNode>(readJson(skeletonPath)["@graph"])) {
    if (!asArray(item["@type"]).some((t) => String(t).endsWith("ObjectProperty"))) continue;
    const id = idOf(item);
    const to = classRefs(item["rdfs:range"]);
    if (!id || to.length === 0) continue;
    const from = classRefs(item["rdfs:domain"]);
    declarations.push({ source: "skeleton", predicate: stripPrefix(id), from: from.length > 0 ? from : undefined, to });
  }
  return declarations;
}

export function loadGraphNodes(dir = NODES_DIR): Map<string, GraphNode> {
  const nodes = new Map<string, GraphNode>();
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".jsonld")) {
        const raw = readJson(path) as RawNode;
        const id = idOf(raw);
        if (id) nodes.set(id, { id, file: relative(dir, path), raw });
      }
    }
  };
  walk(dir);
  return nodes;
}

export function loadBaseline(path = BASELINE_PATH): Baseline {
  const raw = readJson(path);
  return { profile: raw.profile ?? {}, skeleton: raw.skeleton ?? {} };
}

// ── 검사 ────────────────────────────────────────────────────────────
/** 노드의 타입을 펼친 IRI 로 — 문맥 정의에 없는 이름은 RDF 에서 사라지므로 타입으로 세지 않는다 */
function classesOf(node: RawNode, terms: Map<string, string>): string[] {
  return asArray(node["@type"])
    .map((t) => (typeof t === "string" ? (terms.get(t) ?? (t.includes(":") ? t : undefined)) : undefined))
    .filter((x): x is string => Boolean(x));
}

/** 조합 이름에 쓰는 타입 표기 — 자체 어휘 클래스만, 접두 없이 */
function typeLabel(classes: string[]): string {
  const own = classes.filter((c) => c.startsWith(SAFETY_PREFIX)).map((c) => c.slice(SAFETY_PREFIX.length));
  const shown = own.length > 0 ? own : classes;
  return shown.length > 0 ? [...new Set(shown)].sort().join("+") : UNTYPED;
}

function conforms(classes: string[], declared: string[] | undefined, superClasses: Map<string, Set<string>>): boolean {
  if (declared === undefined) return true;
  return classes.some((c) => declared.some((d) => c === d || (superClasses.get(c)?.has(d) ?? false)));
}

export function checkLinkEnds(
  nodes: Map<string, GraphNode>,
  declarations: LinkDeclaration[],
  terms: Map<string, string>,
  superClasses: Map<string, Set<string>>,
): DeclarationResult[] {
  return declarations.map((declaration) => {
    const predicateIri = `${SAFETY_PREFIX}${declaration.predicate}`;
    // 같은 IRI 로 펴지는 이름을 모두 읽는다 (이름이 아니라 IRI 가 같은 관계)
    const fields = [...terms].filter(([, iri]) => iri === predicateIri).map(([term]) => term);
    const pairs = new Map<string, PairStat>();
    const missingTargets: string[] = [];
    let total = 0;
    let conforming = 0;
    for (const node of nodes.values()) {
      const subjectClasses = classesOf(node.raw, terms);
      for (const field of fields) {
        for (const value of asArray(node.raw[field])) {
          const targetId = idOf(value);
          if (!targetId) continue;
          total++;
          const target = nodes.get(targetId);
          if (!target) {
            missingTargets.push(`${declaration.predicate}: ${node.file} → ${targetId}`);
            continue;
          }
          const targetClasses = classesOf(target.raw, terms);
          if (conforms(subjectClasses, declaration.from, superClasses) && conforms(targetClasses, declaration.to, superClasses)) {
            conforming++;
            continue;
          }
          const pair = `${typeLabel(subjectClasses)}${PAIR_ARROW}${typeLabel(targetClasses)}`;
          const stat = pairs.get(pair) ?? { pair, count: 0, examples: [] };
          stat.count++;
          if (stat.examples.length < EXAMPLES_PER_PAIR) stat.examples.push(`${node.file} → ${targetId}`);
          pairs.set(pair, stat);
        }
      }
    }
    return { declaration, total, conforming, deviations: [...pairs.values()].sort((a, b) => b.count - a.count), missingTargets };
  });
}

export function compareWithBaseline(results: DeclarationResult[], baseline: Baseline): BaselineDiff {
  const diff: BaselineDiff = { unexpected: [], stale: [], missingTargets: [] };
  const seen = new Set<string>();
  for (const result of results) {
    const { source, predicate } = result.declaration;
    const accepted = new Set(baseline[source][predicate] ?? []);
    diff.missingTargets.push(...result.missingTargets);
    for (const stat of result.deviations) {
      seen.add(`${source}|${predicate}|${stat.pair}`);
      if (!accepted.has(stat.pair)) diff.unexpected.push({ declaration: result.declaration, stat });
    }
  }
  for (const source of ["profile", "skeleton"] as const) {
    for (const [predicate, pairs] of Object.entries(baseline[source])) {
      for (const pair of pairs) if (!seen.has(`${source}|${predicate}|${pair}`)) diff.stale.push({ source, predicate, pair });
    }
  }
  // 같은 관계가 프로필·뼈대 양쪽에 선언돼 있으면 없는 대상이 두 번 잡힌다
  diff.missingTargets = [...new Set(diff.missingTargets)];
  return diff;
}

// ── 검사기 자체 점검 ────────────────────────────────────────────────
/** 잘못 만든 사본이 실제로 걸리는지 — 걸리지 않는 항목의 설명을 돌려준다 */
export function selfCheck(
  nodes: Map<string, GraphNode>,
  declarations: LinkDeclaration[],
  terms: Map<string, string>,
  superClasses: Map<string, Set<string>>,
  baseline: Baseline,
): string[] {
  const failures: string[] = [];
  const firstOf = (cls: string): GraphNode | undefined => [...nodes.values()].find((n) => classesOf(n.raw, terms).includes(cls));
  const hazard = firstOf("safety:Hazard");
  const control = firstOf("safety:ControlMeasure");
  const activity = firstOf("safety:WorkActivity");
  const hasHazard = declarations.filter((d) => d.predicate === "hasHazard");
  if (!hazard || !control || !activity || hasHazard.length === 0) return ["자체 점검에 쓸 노드·선언(Hazard·ControlMeasure·WorkActivity·hasHazard)을 찾지 못함"];

  const withNode = (id: string, raw: RawNode): Map<string, GraphNode> => new Map(nodes).set(id, { id, file: `self-check/${id}`, raw });
  const run = (mutated: Map<string, GraphNode>): BaselineDiff =>
    compareWithBaseline(checkLinkEnds(mutated, hasHazard, terms, superClasses), { profile: { hasHazard: baseline.profile.hasHazard ?? [] }, skeleton: { hasHazard: baseline.skeleton.hasHazard ?? [] } });

  // 1. 대상 타입이 틀린 관계 (위험요인 자리에 대책)
  const wrongTarget = run(withNode("self-check:wrong-target", { "@id": "self-check:wrong-target", "@type": "Activity", hasHazard: [control.id] }));
  if (!wrongTarget.unexpected.some((u) => u.stat.pair === `WorkActivity${PAIR_ARROW}ControlMeasure`)) failures.push("대상 타입이 틀린 관계(작업 → 대책)를 잡지 못함");

  // 2. 주어 타입이 틀린 관계 (대책이 위험요인을 가진다)
  const wrongSubject = run(withNode("self-check:wrong-subject", { "@id": "self-check:wrong-subject", "@type": "Control", hasHazard: [hazard.id] }));
  if (!wrongSubject.unexpected.some((u) => u.stat.pair === `ControlMeasure${PAIR_ARROW}Hazard`)) failures.push("주어 타입이 틀린 관계(대책 → 위험요인)를 잡지 못함");

  // 3. 대상 노드가 없는 관계
  const dangling = run(withNode("self-check:dangling", { "@id": "self-check:dangling", "@type": "Activity", hasHazard: ["hazard:self-check-none"] }));
  if (dangling.missingTargets.length !== 1) failures.push("대상 노드가 없는 관계를 잡지 못함");

  // 4. 같은 IRI 로 펴지는 타입 이름은 같은 타입 — 선언대로인 관계는 걸리지 않는다
  const sameClass = run(withNode("self-check:same-class", { "@id": "self-check:same-class", "@type": "Activity", hasHazard: [hazard.id] }));
  if (sameClass.unexpected.length !== 0 || sameClass.missingTargets.length !== 0) failures.push("선언대로인 관계(작업 → 위험요인)를 어긋남으로 셈");

  // 5. 문맥 정의에 없는 타입 이름은 타입으로 세지 않는다
  const unknownType = run(withNode("self-check:unknown-type", { "@id": "self-check:unknown-type", "@type": "NoSuchTypeName", hasHazard: [hazard.id] }));
  if (!unknownType.unexpected.some((u) => u.stat.pair === `${UNTYPED}${PAIR_ARROW}Hazard`)) failures.push("문맥 정의에 없는 타입 이름을 가진 주어를 잡지 못함");

  // 6. 그래프에 없는 조합이 기준선에 남아 있으면 낡은 기준선
  const stale = compareWithBaseline(checkLinkEnds(nodes, hasHazard, terms, superClasses), {
    profile: { hasHazard: [...(baseline.profile.hasHazard ?? []), `ControlMeasure${PAIR_ARROW}Hazard`] },
    skeleton: { hasHazard: baseline.skeleton.hasHazard ?? [] },
  });
  if (!stale.stale.some((s) => s.pair === `ControlMeasure${PAIR_ARROW}Hazard`)) failures.push("그래프에 없는 조합이 기준선에 남은 것을 잡지 못함");

  // 7. 여러 클래스를 적은 선언 — 그 가운데 하나면 맞고, 어느 것도 아니면 걸린다
  const unionDeclaration: LinkDeclaration[] = [{ source: "skeleton", predicate: "hasHazard", from: ["safety:ControlMeasure", "safety:WorkActivity"], to: ["safety:Hazard"] }];
  const unionNodes = new Map<string, GraphNode>([
    [hazard.id, hazard],
    ["self-check:union-member", { id: "self-check:union-member", file: "self-check/union-member", raw: { "@id": "self-check:union-member", "@type": "Control", hasHazard: [hazard.id] } }],
    ["self-check:union-outsider", { id: "self-check:union-outsider", file: "self-check/union-outsider", raw: { "@id": "self-check:union-outsider", "@type": "Document", hasHazard: [hazard.id] } }],
  ]);
  const union = compareWithBaseline(checkLinkEnds(unionNodes, unionDeclaration, terms, superClasses), { profile: {}, skeleton: {} });
  if (union.unexpected.length !== 1 || union.unexpected[0].stat.pair !== `Document${PAIR_ARROW}Hazard`) failures.push("여러 클래스를 적은 선언에서 그 가운데 하나인 주어는 통과시키고 아닌 주어만 잡아야 함");

  return failures;
}

// ── 실행 ────────────────────────────────────────────────────────────
function describe(declaration: LinkDeclaration): string {
  const one = (cls: string): string => (cls.startsWith(SAFETY_PREFIX) ? cls.slice(SAFETY_PREFIX.length) : cls);
  const short = (classes: string[] | undefined): string => (classes === undefined ? "(선언 없음)" : classes.map(one).join(CLASS_OR));
  const where = declaration.source === "profile" ? "프로필" : "뼈대";
  return `[${where}] ${declaration.predicate}: ${short(declaration.from)}${PAIR_ARROW}${short(declaration.to)}`;
}

function main(): void {
  const showPairs = process.argv.includes("--pairs");
  const terms = loadTermMap();
  const superClasses = loadSuperClasses();
  const declarations = loadDeclarations();
  const nodes = loadGraphNodes();
  const baseline = loadBaseline();

  const results = checkLinkEnds(nodes, declarations, terms, superClasses);
  const diff = compareWithBaseline(results, baseline);

  console.log("관계 양끝 타입 전수 대조");
  console.log(`  그래프 노드 ${nodes.size} · 관계 선언 ${declarations.length} (프로필 ${declarations.filter((d) => d.source === "profile").length} · 뼈대 ${declarations.filter((d) => d.source === "skeleton").length})`);
  console.log();
  for (const result of results) {
    if (result.total === 0) continue;
    const outside = result.deviations.reduce((sum, d) => sum + d.count, 0);
    console.log(`${describe(result.declaration)} — 관계 ${result.total} · 선언대로 ${result.conforming} · 선언 밖 ${outside} (조합 ${result.deviations.length}종)`);
    if (showPairs) for (const stat of result.deviations) console.log(`    ${String(stat.count).padStart(6)}  ${stat.pair}   예: ${stat.examples[0]}`);
  }
  const unused = results.filter((r) => r.total === 0).map((r) => r.declaration.predicate);
  if (unused.length > 0) console.log(`\n그래프에 관계가 하나도 없는 선언 ${unused.length}개: ${[...new Set(unused)].join(", ")}`);

  const outsideTotal = results.reduce((sum, r) => sum + r.deviations.length, 0);
  console.log(`\n선언 밖 조합 ${outsideTotal}종 — 기준선에 있음 ${outsideTotal - diff.unexpected.length} · 기준선에 없음 ${diff.unexpected.length}`);

  if (diff.unexpected.length > 0) {
    console.error(`\n✗ 기준선에 없는 선언 밖 조합 ${diff.unexpected.length}종`);
    for (const { declaration, stat } of diff.unexpected.slice(0, MAX_LISTED)) console.error(`  ${describe(declaration)}\n      ${stat.count}건  ${stat.pair}   예: ${stat.examples[0]}`);
  }
  if (diff.missingTargets.length > 0) {
    console.error(`\n✗ 대상 노드가 없는 관계 ${diff.missingTargets.length}건`);
    for (const line of diff.missingTargets.slice(0, MAX_LISTED)) console.error(`  ${line}`);
  }
  if (diff.stale.length > 0) {
    console.error(`\n✗ 기준선에 있지만 그래프에 없는 조합 ${diff.stale.length}종 — 기준선에서 지울 것`);
    for (const s of diff.stale.slice(0, MAX_LISTED)) console.error(`  [${s.source}] ${s.predicate}: ${s.pair}`);
  }

  const selfFailures = selfCheck(nodes, declarations, terms, superClasses, baseline);
  if (selfFailures.length > 0) {
    console.error(`\n✗ 검사기 자체 점검 실패 ${selfFailures.length}건`);
    for (const line of selfFailures) console.error(`  ${line}`);
  } else {
    console.log("검사기 자체 점검 7건 통과 (틀린 대상 타입·틀린 주어 타입·없는 대상·같은 IRI 의 타입 이름·문맥에 없는 타입 이름·낡은 기준선·여러 클래스 선언)");
  }

  if (diff.unexpected.length > 0 || diff.missingTargets.length > 0 || diff.stale.length > 0 || selfFailures.length > 0) {
    console.error(`\n❌ FAIL — 새 조합은 관계의 양끝을 바로잡거나, 맞는 쓰임이면 선언을 고친다 (기준선에 더하는 것은 결정을 미룰 때만)`);
    process.exit(1);
  }
  console.log(`\n✅ 새 어긋남 없음 — 선언 밖 조합은 모두 기준선에 있는 것`);
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    console.error("[verify-link-type-semantics] fatal:", error);
    process.exit(1);
  }
}
