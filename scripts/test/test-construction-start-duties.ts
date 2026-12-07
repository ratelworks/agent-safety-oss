#!/usr/bin/env tsx
/**
 * test-construction-start-duties.ts — 공사금액·규모로 착공 전 안전 의무를 가리는 표와 판정
 *
 *   1. 표의 기준값마다 근거가 있고, 구절이 이 저장소의 조문 원문에 그대로 있으며, 값이 그 구절의 숫자다
 *   2. 안전관리자 인원 표가 시행령 별표 3 건설업 줄과 같다
 *   3. 줄별 판정 — 금액·규모 경계, 사실이 없을 때(need: 대상 아님이 아니다), 하도급, 기한 날짜
 *   4. 도구(find_construction_start_duties)가 같은 결과를 내고 틀린 입력을 받지 않는다
 *   5. 다른 자리의 같은 사실(유해위험방지계획서 제출 기한·안전보건총괄책임자 금액)이 조문과 같다
 *
 * 사용: tsx scripts/test/test-construction-start-duties.ts
 */
import { readFile, access } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  judgeConstructionStartDuties,
  loadConstructionStartDutyTable,
  findConstructionStartDuties,
  START_DUTY_KEYS,
  type ConstructionStartInput,
  type StartDuty,
  type StartDutyKey,
} from "../../src/lib/construction-start-duties.js";
import { findConstructionStartDutiesTool } from "../../src/tools/find-construction-start-duties.js";
import { getConstructionStageDutiesTool } from "../../src/tools/get-construction-stage-duties.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const ONTOLOGY = resolve(ROOT, "src", "ontology");
const NODES = resolve(ONTOLOGY, "graph", "nodes");
const LIB_SOURCE = resolve(ROOT, "src", "lib", "construction-start-duties.ts");
const HAZARD_PLAN_DOC = "hazardous_risk_prevention_plan_construction";
const OVERALL_DOC = "safety_health_total_responsible_appointment";
const ANNEX3_LAW_ROWS = 12;
const EOK = 100_000_000;
const MAN = 10_000;
/** 아무 대상도 아닌 원도급 현장 — 사례마다 한 사실만 바꿔 본다 */
const PLAIN: ConstructionStartInput = {
  position: "prime",
  startDate: "2027-03-01",
  endDate: "2027-12-31",
  buildingPermit: false,
  heightM: 0,
  floorAreaM2: 0,
  floors: 0,
  excavationDepthM: 0,
  facilityUse: "other",
  specialStructures: [],
  facilityClass12: false,
  blastingNearby: false,
  remodelOrDemolition10: false,
  planMachines: [],
  listedTemporaryStructures: false,
  island: false,
  dedicatedSafetyManager: false,
};

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed += 1;
}
/** 원문 대조용: 빈칸과 표 선을 없애고 가운뎃점 두 가지를 하나로 */
const flat = (s: string): string => s.replace(/\s+/g, "").replace(/[│├┼┤─┌┐└┘┬┴]/g, "").replace(/ㆍ/g, "·");
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);
const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, "utf8")) as T;

/** 근거 주소 → 노드 파일 */
function nodeFileOf(iri: string): string | null {
  const art = iri.match(/^art:(.+):(\d+)$/);
  if (art) return resolve(NODES, "articles", `${art[1]}-§${art[2]}.jsonld`);
  const annex = iri.match(/^annex:(.+):(별표\d+)$/);
  if (annex) return resolve(NODES, "annexes", `${annex[1]}-${annex[2]}.jsonld`);
  return null;
}

/** 구절에 적힌 수: 「120억원」 → 12000000000, 「2천만 원」 → 20000000, 「3만제곱미터」 → 30000, 「1,000제곱미터」 → 1000 */
function quoteNumbers(quote: string): number[] {
  const unit: Record<string, number> = { 만: MAN, 억: EOK, 조: 1_000_000_000_000 };
  return [...quote.matchAll(/(\d[\d,]*)\s*(천)?\s*(만|억|조)?/g)].map((m) => Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1) * (m[3] ? unit[m[3]] : 1));
}

/** 시행령 별표 3 제49호(건설업)의 줄들 — 규모 칸과 인원 칸 */
function annex3ConstructionRows(annex3: string): Array<{ scale: string; count: string }> {
  const from = annex3.indexOf("49. 건설업");
  const section = annex3.slice(from, annex3.indexOf("└", from));
  const rows: Array<{ scale: string; count: string }> = [];
  let current = { scale: "", count: "" };
  for (const line of section.split("\n")) {
    if (!line.trim()) continue;
    if (/├─+┼/.test(line)) { rows.push(current); current = { scale: "", count: "" }; continue; }
    const cells = line.split("│");
    if (cells.length < 5) continue;
    current.scale += cells[cells.length - 4].trim();
    current.count += cells[cells.length - 3].trim();
  }
  rows.push(current);
  return from < 0 ? [] : rows;
}

async function main(): Promise<void> {
  const table = await loadConstructionStartDutyTable();
  const judge = (input: ConstructionStartInput): Record<StartDutyKey, StartDuty> =>
    Object.fromEntries(judgeConstructionStartDuties(table, input).map((d) => [d.key, d])) as Record<StartDutyKey, StartDuty>;
  const plain = (over: ConstructionStartInput = {}): Record<StartDutyKey, StartDuty> => judge({ ...PLAIN, ...over });
  const verdictOf = (d: StartDuty): string => `${d.verdict}${d.missing.length ? ` [${d.missing.join(",")}]` : ""}`;

  // 1. 표 ↔ 근거 원문
  const nodeTexts: Record<string, string> = {};
  const brokenNodes: string[] = [];
  const noAsOf: string[] = [];
  for (const [key, source] of Object.entries(table.sources)) {
    if (!source.iri) { if (!source.asOf) noAsOf.push(key); continue; }
    const file = nodeFileOf(source.iri);
    if (!file || !(await exists(file))) { brokenNodes.push(`${key}(${source.iri})`); continue; }
    const node = await readJson<{ "@id": string; description: string }>(file);
    if (node["@id"] !== source.iri) { brokenNodes.push(`${key}(${source.iri} ≠ ${node["@id"]})`); continue; }
    nodeTexts[key] = flat(node.description);
  }
  check("근거 주소가 모두 실제 조문 노드를 가리킨다", brokenNodes.length === 0 && Object.keys(nodeTexts).length > 0, brokenNodes.join(", "));
  check("원문 노드가 없는 근거에는 확인한 시행본이 적혀 있다", noAsOf.length === 0, noAsOf.join(", "));

  const annex3 = (await readJson<{ description: string }>(resolve(NODES, "annexes", "산안법시행령-별표3.jsonld"))).description;
  const lawRows = annex3ConstructionRows(annex3);
  // 별표 3 은 표라 칸마다 줄이 쪼개져 있다 — 건설업 줄의 규모 칸만 이어 읽은 글과 대조한다
  nodeTexts.decreeAnnex3 = flat(lawRows.map((r) => r.scale).join("\n"));

  const values = Object.entries(table.values);
  const unsourced = values.filter(([, v]) => !(v.source in table.sources)).map(([k]) => k);
  check("기준값마다 근거가 표의 근거 목록에 있다", values.length > 0 && unsourced.length === 0, unsourced.join(", "));
  const checkable = values.filter(([, v]) => v.source in nodeTexts);
  const notInText = checkable.filter(([, v]) => !nodeTexts[v.source].includes(flat(v.quote))).map(([k, v]) => `${k}「${v.quote}」`);
  check(`기준값 ${checkable.length}개의 구절이 조문 원문에 그대로 있다`, checkable.length > 0 && notInText.length === 0, notInText.join(" / "));
  const annex2 = nodeTexts.decreeAnnex2 ?? "";
  check("안전보건관리책임자 금액 구절이 별표 2 의 건설업 줄에 있다", annex2.includes(`33.건설업${flat(table.values["safetyChief.minAmount"].quote)}`));
  const numberOff = values.filter(([, v]) => !quoteNumbers(v.quote).includes(v.value)).map(([k, v]) => `${k}=${v.value}「${v.quote}」`);
  check("기준값이 그 구절에 적힌 수와 같다", numberOff.length === 0, numberOff.join(" / "));

  const facilityOff = table.hazardFacilities.filter((f) => !(nodeTexts.decree42 ?? "").includes(flat(f.quote))).map((f) => f.code);
  check(`유해위험방지계획서 대상 시설 ${table.hazardFacilities.length}종의 이름이 시행령 제42조 원문에 있다`, table.hazardFacilities.length > 0 && facilityOff.length === 0, facilityOff.join(", "));
  const machineOff = table.planMachines.filter((m) => !(nodeTexts.ctaDecree98 ?? "").includes(flat(m.quote))).map((m) => m.code);
  check(`안전관리계획 대상 건설기계 ${table.planMachines.length}종의 이름이 건설기술 진흥법 시행령 제98조 원문에 있다`, table.planMachines.length > 0 && machineOff.length === 0, machineOff.join(", "));
  const smallOff = table.smallPlanBuildings.filter((b) => !quoteNumbers(b.quote).includes(b.industrialComplexAreaM2 ?? b.areaM2)).map((b) => b.code);
  check("소규모안전관리계획 건축물의 연면적이 그 구절에 적힌 수와 같다", table.smallPlanBuildings.length > 0 && smallOff.length === 0, smallOff.join(", "));

  const usedKeys = [...(await readFile(LIB_SOURCE, "utf8")).matchAll(/basis\(([^()]*)\)/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((q) => q[1]));
  const unknownKeys = [...new Set(usedKeys)].filter((k) => !(k in table.sources));
  check("판정 코드가 드는 근거가 모두 표의 근거 목록에 있다", usedKeys.length > 0 && unknownKeys.length === 0, unknownKeys.join(", "));

  // 2. 안전관리자 인원 ↔ 별표 3 제49호
  check(`별표 3 건설업 줄을 ${ANNEX3_LAW_ROWS}개 읽었다`, lawRows.length === ANNEX3_LAW_ROWS, String(lawRows.length));
  check("인원 표의 줄 수가 별표 3 과 맞는다(첫 줄이 별표의 두 줄을 덮는다)", table.managerCounts.length === ANNEX3_LAW_ROWS - 1, String(table.managerCounts.length));
  const rowOff: string[] = [];
  table.managerCounts.forEach((row, i) => {
    const law = lawRows[i === 0 ? 0 : i + 1] ?? { scale: "", count: "" };
    if (!flat(law.scale).includes(flat(row.quote))) rowOff.push(`${i}: 규모 「${row.quote}」 ↔ 「${law.scale}」`);
    if (!flat(law.count).startsWith(flat(row.countQuote))) rowOff.push(`${i}: 인원 「${row.countQuote}」 ↔ 「${law.count.slice(0, 20)}」`);
    if (quoteNumbers(row.countQuote)[0] !== row.min) rowOff.push(`${i}: min ${row.min} ↔ 「${row.countQuote}」`);
    if (!quoteNumbers(row.quote).includes(row.from)) rowOff.push(`${i}: from ${row.from} ↔ 「${row.quote}」`);
    const next = table.managerCounts[i + 1];
    if (next ? row.below !== next.from : row.below !== undefined) rowOff.push(`${i}: below ${row.below} ↔ 다음 줄 from ${next?.from}`);
  });
  check("인원 표의 줄마다 규모·인원 구절이 별표 3 원문과 같고 구간이 이어진다", rowOff.length === 0, rowOff.join(" / "));
  const periodOff = table.managerCounts.filter((row, i) => flat(lawRows[i === 0 ? 0 : i + 1]?.count ?? "").includes("15에해당하는기간") !== (row.note ?? "").includes("15%")).map((row) => row.quote);
  check("별표 3 이 공사 앞·뒤 기간의 인원을 따로 정한 줄에는 그 알림이 있다", periodOff.length === 0 && table.managerCounts.some((row) => (row.note ?? "").includes("15%")), periodOff.join(", "));
  const second = lawRows[1] ?? { scale: "", count: "x" };
  check(
    "별표 3 둘째 줄(120억원 이상 800억원 미만)은 인원 칸이 비어 있고, 표는 그 구간을 첫 줄에 묶었다",
    second.count === "" && quoteNumbers(second.scale).includes(table.managerCounts[0].below ?? -1) && flat(second.scale).includes("800억원미만"),
    `규모 「${second.scale.slice(0, 30)}」 · 인원 「${second.count}」`,
  );

  // 3-1. 안전보건관리책임자
  check("안전보건관리책임자: 공사금액이 없으면 사실 모자람이다(대상 아님이 아니다)", verdictOf(judge({}).safetyChief) === "need [amount]", verdictOf(judge({}).safetyChief));
  check("안전보건관리책임자: 20억원에서 1원 모자라면 대상 아님", plain({ amount: 20 * EOK - 1 }).safetyChief.verdict === "none");
  check("안전보건관리책임자: 20억원이면 대상", plain({ amount: 20 * EOK }).safetyChief.verdict === "due");
  const chief = plain({ amount: 20 * EOK }).safetyChief;
  check("안전보건관리책임자: 선임 기한 날짜를 지어내지 않는다", chief.dueDate === undefined && (chief.dueNote ?? "").length > 0);
  check("안전보건관리책임자: 원도급이면 안전보건총괄책임자 지정을 근거(시행령 제52조)와 함께 알린다", chief.reasons.some((r) => r.includes("안전보건총괄책임자")) && chief.basis.some((b) => b.source === "decree52"));
  const chiefSub = plain({ amount: 20 * EOK, position: "sub" }).safetyChief;
  check("안전보건관리책임자: 하도급에는 안전보건총괄책임자 지정을 붙이지 않는다", chiefSub.verdict === "due" && !chiefSub.reasons.some((r) => r.includes("안전보건총괄책임자")) && !chiefSub.basis.some((b) => b.source === "decree52"));

  // 3-2. 안전관리자
  check("안전관리자: 공사금액이 없으면 사실 모자람", verdictOf(judge({ position: "prime" }).safetyManager) === "need [amount]");
  check("안전관리자: 50억원에서 1원 모자라면 대상 아님", plain({ amount: 50 * EOK - 1 }).safetyManager.verdict === "none");
  const manager50 = plain({ amount: 50 * EOK }).safetyManager;
  check("안전관리자: 원도급 50억원이면 대상 · 1명 이상 · 전담 아님", manager50.verdict === "due" && manager50.minCount === 1 && manager50.dedicated === false, `${manager50.verdict} · ${manager50.minCount} · ${manager50.dedicated}`);
  check("안전관리자: 50억원인데 원도급·하도급을 모르면 사실 모자람", verdictOf(judge({ amount: 50 * EOK }).safetyManager) === "need [position]", verdictOf(judge({ amount: 50 * EOK }).safetyManager));
  check("안전관리자: 하도급은 100억원에서 1원 모자라면 대상 아님", plain({ amount: 100 * EOK - 1, position: "sub" }).safetyManager.verdict === "none");
  const managerSub = plain({ amount: 100 * EOK, position: "sub" }).safetyManager;
  check("안전관리자: 하도급 100억원이면 대상", managerSub.verdict === "due");
  check("안전관리자: 하도급에는 도급인이 전담 안전관리자를 둔 때의 예외를 알린다", managerSub.reasons.some((r) => r.includes("선임하지 않을 수 있다")));
  check("안전관리자: 100억원 이상이면 원도급·하도급을 몰라도 대상", judge({ amount: 100 * EOK }).safetyManager.verdict === "due");
  check("안전관리자: 120억원에서 1원 모자라면 전담 아님", plain({ amount: 120 * EOK - 1 }).safetyManager.dedicated === false);
  check("안전관리자: 120억원인데 토목 여부를 모르면 전담 여부를 정하지 않는다", plain({ amount: 120 * EOK }).safetyManager.verdict === "due" && plain({ amount: 120 * EOK }).safetyManager.dedicated === undefined);
  check("안전관리자: 120억원 · 토목 아님이면 전담", plain({ amount: 120 * EOK, civil: false }).safetyManager.dedicated === true);
  check("안전관리자: 120억원 · 토목이면 전담 아님", plain({ amount: 120 * EOK, civil: true }).safetyManager.dedicated === false);
  check("안전관리자: 150억원 · 토목이면 전담", plain({ amount: 150 * EOK, civil: true }).safetyManager.dedicated === true);
  check("안전관리자: 800억원에서 1원 모자라면 1명 이상", plain({ amount: 800 * EOK - 1, civil: false }).safetyManager.minCount === 1);
  check("안전관리자: 800억원이면 2명 이상", plain({ amount: 800 * EOK, civil: false }).safetyManager.minCount === 2);
  check("안전관리자: 1조원이면 11명 이상", plain({ amount: 10_000 * EOK, civil: false }).safetyManager.minCount === 11);
  check("안전관리자: 800억원 이상이면 공사 앞·뒤 기간의 인원이 따로 있음을 알린다", plain({ amount: 800 * EOK, civil: false }).safetyManager.reasons.some((r) => r.includes("15%")) && !plain({ amount: 50 * EOK }).safetyManager.reasons.some((r) => r.includes("15%")));

  // 3-3. 유해위험방지계획서
  const hazardNoFacts = judge({ position: "prime" }).hazardPlan;
  check(
    "유해위험방지계획서: 규모 사실이 없으면 사실 모자람이고 넣을 사실을 모두 알린다",
    hazardNoFacts.verdict === "need" && isDeepStrictEqual(hazardNoFacts.missing, ["heightM", "floorAreaM2", "facilityUse", "specialStructures", "excavationDepthM"]),
    verdictOf(hazardNoFacts),
  );
  check("유해위험방지계획서: 한 사실만 「해당 없음」 으로 넣어도 남은 사실을 모르면 대상 아님이 아니다", judge({ position: "prime", heightM: 0 }).hazardPlan.verdict === "need");
  check("유해위험방지계획서: 기준에 닿는 것이 없으면 대상 아님", plain().hazardPlan.verdict === "none");
  check("유해위험방지계획서: 지상높이 30.9m 는 대상 아님", plain({ heightM: 30.9 }).hazardPlan.verdict === "none");
  check("유해위험방지계획서: 지상높이 31m 면 대상", plain({ heightM: 31 }).hazardPlan.verdict === "due");
  check("유해위험방지계획서: 연면적 29,999㎡ 는 대상 아님", plain({ floorAreaM2: 29_999 }).hazardPlan.verdict === "none");
  check("유해위험방지계획서: 연면적 30,000㎡ 면 대상", plain({ floorAreaM2: 30_000 }).hazardPlan.verdict === "due");
  check("유해위험방지계획서: 냉동·냉장 창고시설 4,999㎡ 는 대상 아님", plain({ floorAreaM2: 4_999, facilityUse: "cold_storage" }).hazardPlan.verdict === "none");
  check("유해위험방지계획서: 냉동·냉장 창고시설 5,000㎡ 면 대상", plain({ floorAreaM2: 5_000, facilityUse: "cold_storage" }).hazardPlan.verdict === "due");
  check("유해위험방지계획서: 공동주택 5,000㎡ 는 꼽힌 시설이 아니라 대상 아님", plain({ floorAreaM2: 5_000, facilityUse: "apartment" }).hazardPlan.verdict === "none");
  check("유해위험방지계획서: 5,000㎡ 이상인데 용도를 모르면 사실 모자람", verdictOf(judge({ ...PLAIN, floorAreaM2: 5_000, facilityUse: undefined }).hazardPlan) === "need [facilityUse]");
  check("유해위험방지계획서: 다리 지간 49.9m 는 대상 아님", plain({ specialStructures: ["bridge"], bridgeSpanM: 49.9 }).hazardPlan.verdict === "none");
  check("유해위험방지계획서: 다리 지간 50m 면 대상", plain({ specialStructures: ["bridge"], bridgeSpanM: 50 }).hazardPlan.verdict === "due");
  check("유해위험방지계획서: 다리인데 지간길이를 모르면 사실 모자람", verdictOf(plain({ specialStructures: ["bridge"] }).hazardPlan) === "need [bridgeSpanM]");
  check("유해위험방지계획서: 터널이면 대상", plain({ specialStructures: ["tunnel"] }).hazardPlan.verdict === "due");
  check("유해위험방지계획서: 굴착 9.9m 는 대상 아님", plain({ excavationDepthM: 9.9 }).hazardPlan.verdict === "none");
  check("유해위험방지계획서: 굴착 10m 면 대상", plain({ excavationDepthM: 10 }).hazardPlan.verdict === "due");
  check("유해위험방지계획서: 기한은 착공 전날이다(3월 1일 착공 → 2월 28일)", plain({ heightM: 31 }).hazardPlan.dueDate === "2027-02-28", plain({ heightM: 31 }).hazardPlan.dueDate ?? "없음");
  check("유해위험방지계획서: 착공일이 없으면 날짜 없이 대상만 알린다", plain({ heightM: 31, startDate: undefined, endDate: undefined }).hazardPlan.verdict === "due" && plain({ heightM: 31, startDate: undefined, endDate: undefined }).hazardPlan.dueDate === undefined);
  check("유해위험방지계획서: 하도급이면 누가 내는지 사람이 확인한다", plain({ heightM: 31, position: "sub" }).hazardPlan.verdict === "ask" && plain({ heightM: 31, position: "sub" }).hazardPlan.open.length === 1);
  check("유해위험방지계획서: 대상 규모인데 원도급·하도급을 모르면 사실 모자람", verdictOf(judge({ ...PLAIN, heightM: 31, position: undefined }).hazardPlan) === "need [position]");

  // 3-4. 안전관리계획·소규모안전관리계획
  check("안전관리계획: 층수·굴착 깊이가 없으면 사실 모자람", verdictOf(judge({ position: "prime" }).safetyPlan) === "need [floors,excavationDepthM]", verdictOf(judge({ position: "prime" }).safetyPlan));
  check("안전관리계획: 기준에 닿는 것이 없으면 대상 아님", plain().safetyPlan.verdict === "none");
  check("안전관리계획: 9층(그 밖의 용도)은 대상 아님", plain({ floors: 9 }).safetyPlan.verdict === "none");
  const plan10 = plain({ floors: 10 }).safetyPlan;
  check("안전관리계획: 10층이면 안전관리계획 대상이고 기한은 착공 전날", plan10.verdict === "due" && plan10.plan === "full" && plan10.dueDate === "2027-02-28", `${plan10.verdict} · ${plan10.plan} · ${plan10.dueDate}`);
  check("안전관리계획: 15층이면 대상", plain({ floors: 15 }).safetyPlan.verdict === "due");
  check("안전관리계획: 16층이고 1종·2종 시설물이 아니라고 넣었으면 대상 아님", plain({ floors: 16 }).safetyPlan.verdict === "none");
  const plan16 = plain({ floors: 16, facilityClass12: undefined }).safetyPlan;
  check("안전관리계획: 16층인데 1종·2종 시설물인지 모르면 사람 확인이고 2종시설물 기준을 알린다", plan16.verdict === "ask" && plan16.reasons.some((r) => r.includes("2종시설물")), plan16.verdict);
  check("안전관리계획: 굴착 9.9m 는 대상 아님", plain({ excavationDepthM: 9.9 }).safetyPlan.verdict === "none");
  check("안전관리계획: 굴착 10m 면 대상", plain({ excavationDepthM: 10 }).safetyPlan.verdict === "due");
  check("안전관리계획: 타워크레인을 쓰면 대상", plain({ planMachines: ["tower_crane"] }).safetyPlan.plan === "full");
  check("안전관리계획: 1종·2종 시설물이면 대상", plain({ facilityClass12: true }).safetyPlan.plan === "full");
  check("안전관리계획: 꼽힌 가설구조물을 쓰면 대상", plain({ listedTemporaryStructures: true }).safetyPlan.plan === "full");
  const planUnknown = judge({ position: "prime", floors: 3, excavationDepthM: 0, facilityUse: "other", floorAreaM2: 500 }).safetyPlan;
  check("안전관리계획: 상황 조건 다섯을 모르면 사람 확인이고 다섯 조건을 모두 알린다", planUnknown.verdict === "ask" && planUnknown.open.length === 5, `${planUnknown.verdict} · ${planUnknown.open.length}`);
  check("안전관리계획: 하도급이면 누가 내는지 사람이 확인한다", plain({ floors: 10, position: "sub" }).safetyPlan.verdict === "ask");
  check("소규모안전관리계획: 3층 공동주택 999㎡ 는 대상 아님", plain({ floors: 3, facilityUse: "apartment", floorAreaM2: 999 }).safetyPlan.verdict === "none");
  const small = plain({ floors: 3, facilityUse: "apartment", floorAreaM2: 1_000 }).safetyPlan;
  check("소규모안전관리계획: 3층 공동주택 1,000㎡ 면 대상이고 이름·종류가 소규모다", small.verdict === "due" && small.plan === "small" && small.title.startsWith("소규모안전관리계획"), `${small.verdict} · ${small.plan} · ${small.title}`);
  check("소규모안전관리계획: 1층 공동주택 1,000㎡ 는 대상 아님", plain({ floors: 1, facilityUse: "apartment", floorAreaM2: 1_000 }).safetyPlan.verdict === "none");
  check("소규모안전관리계획: 2층 근린생활시설 1,000㎡ 면 대상", plain({ floors: 2, facilityUse: "neighborhood", floorAreaM2: 1_000 }).safetyPlan.plan === "small");
  check("소규모안전관리계획: 2~9층인데 용도·연면적이 없으면 사실 모자람", verdictOf(judge({ ...PLAIN, floors: 3, facilityUse: undefined, floorAreaM2: undefined }).safetyPlan) === "need [facilityUse,floorAreaM2]");
  check("소규모안전관리계획: 공장 1,500㎡ 인데 산업단지인지 모르면 사실 모자람", verdictOf(plain({ floors: 2, facilityUse: "factory", floorAreaM2: 1_500 }).safetyPlan) === "need [industrialComplex]");
  check("소규모안전관리계획: 산업단지 공장 1,500㎡ 는 대상 아님", plain({ floors: 2, facilityUse: "factory", floorAreaM2: 1_500, industrialComplex: true }).safetyPlan.verdict === "none");
  check("소규모안전관리계획: 산업단지 밖 공장 1,500㎡ 면 대상", plain({ floors: 2, facilityUse: "factory", floorAreaM2: 1_500, industrialComplex: false }).safetyPlan.plan === "small");
  check("소규모안전관리계획: 산업단지 공장 2,000㎡ 면 대상", plain({ floors: 2, facilityUse: "factory", floorAreaM2: 2_000, industrialComplex: true }).safetyPlan.plan === "small");
  check("소규모안전관리계획: 창고 4,999㎡ 는 대상 아님", plain({ floors: 2, facilityUse: "warehouse", floorAreaM2: 4_999 }).safetyPlan.verdict === "none");
  check("소규모안전관리계획: 창고 5,000㎡ 면 대상", plain({ floors: 2, facilityUse: "warehouse", floorAreaM2: 5_000 }).safetyPlan.plan === "small");
  check("소규모안전관리계획: 하도급이면 누가 내는지 사람이 확인한다", plain({ floors: 3, facilityUse: "apartment", floorAreaM2: 1_000, position: "sub" }).safetyPlan.verdict === "ask");

  // 3-5. 기술지도
  const guidance = plain({ amount: EOK }).techGuidance;
  check("기술지도: 원도급 1억원이면 대상이고 계약 기한은 착공 전날", guidance.verdict === "due" && guidance.dueDate === "2027-02-28", `${guidance.verdict} · ${guidance.dueDate}`);
  check("기술지도: 계약을 맺는 쪽이 발주자임을 알린다", (guidance.dueNote ?? "").includes("건설공사발주자"));
  check("기술지도: 1억원에서 1원 모자라고 건축허가 대상이 아니면 대상 아님", plain({ amount: EOK - 1 }).techGuidance.verdict === "none");
  check("기술지도: 1억원 미만이어도 건축허가 대상이면 대상", plain({ amount: EOK - 1, buildingPermit: true }).techGuidance.verdict === "due");
  check("기술지도: 1억원 미만인데 건축허가 대상인지 모르면 사실 모자람", verdictOf(plain({ amount: EOK - 1, buildingPermit: undefined }).techGuidance) === "need [buildingPermit]");
  check("기술지도: 120억원에서 1원 모자라면 토목 여부를 몰라도 대상", plain({ amount: 120 * EOK - 1 }).techGuidance.verdict === "due");
  check("기술지도: 120억원인데 토목 여부를 모르면 사실 모자람", verdictOf(plain({ amount: 120 * EOK }).techGuidance) === "need [civil]");
  check("기술지도: 120억원 · 토목 아님이면 대상 아님", plain({ amount: 120 * EOK, civil: false }).techGuidance.verdict === "none");
  check("기술지도: 120억원 · 토목이면 대상", plain({ amount: 120 * EOK, civil: true }).techGuidance.verdict === "due");
  check("기술지도: 150억원 · 토목이면 대상 아님", plain({ amount: 150 * EOK, civil: true }).techGuidance.verdict === "none");
  check("기술지도: 금액 기준을 넘으면 건축허가 대상이어도 대상 아님(전담 안전관리자 규모)", plain({ amount: 120 * EOK, civil: false, buildingPermit: true }).techGuidance.verdict === "none");
  check("기술지도: 3월 1일 ~ 3월 30일은 1개월 미만이라 대상 아님", plain({ amount: EOK, endDate: "2027-03-30" }).techGuidance.verdict === "none");
  check("기술지도: 3월 1일 ~ 3월 31일은 1개월이라 대상", plain({ amount: EOK, endDate: "2027-03-31" }).techGuidance.verdict === "due");
  check("기술지도: 1월 31일 ~ 2월 27일은 1개월 미만이라 대상 아님", plain({ amount: EOK, startDate: "2027-01-31", endDate: "2027-02-27" }).techGuidance.verdict === "none");
  check("기술지도: 1월 31일 ~ 2월 28일(말일)은 1개월이라 대상", plain({ amount: EOK, startDate: "2027-01-31", endDate: "2027-02-28" }).techGuidance.verdict === "due");
  check("기술지도: 착공일·준공 예정일이 없으면 사실 모자람", verdictOf(plain({ amount: EOK, startDate: undefined, endDate: undefined }).techGuidance) === "need [startDate,endDate]");
  check("기술지도: 유해위험방지계획서 대상이면 대상 아님", plain({ amount: EOK, heightM: 31 }).techGuidance.verdict === "none");
  check("기술지도: 유해위험방지계획서 대상인지 가릴 사실이 모자라면 사실 모자람", plain({ amount: EOK, heightM: undefined }).techGuidance.verdict === "need" && plain({ amount: EOK, heightM: undefined }).techGuidance.missing.includes("heightM"));
  check("기술지도: 섬 지역 공사면 대상 아님", plain({ amount: EOK, island: true }).techGuidance.verdict === "none");
  check("기술지도: 전담 안전관리자를 둔 공사면 대상 아님", plain({ amount: EOK, dedicatedSafetyManager: true }).techGuidance.verdict === "none");
  check("기술지도: 하도급 계약에는 따로 생기지 않는다", plain({ amount: EOK, position: "sub" }).techGuidance.verdict === "none");
  check("기술지도: 대상 금액인데 원도급·하도급을 모르면 사실 모자람", plain({ amount: EOK, position: undefined }).techGuidance.verdict === "need" && plain({ amount: EOK, position: undefined }).techGuidance.missing.includes("position"));
  check("기술지도: 공사금액이 없으면 사실 모자람", plain().techGuidance.verdict === "need" && plain().techGuidance.missing.includes("amount"));

  // 3-6. 산업안전보건관리비
  const below20m = plain({ amount: 2_000 * MAN - 1 }).safetyCostBudget;
  check("산업안전보건관리비: 2천만원에서 1원 모자라면 기준 적용 밖이라 대상 아님", below20m.verdict === "none" && !below20m.reasons.join(" ").includes("적용되지만"), below20m.reasons.join(" "));
  const at20m = plain({ amount: 2_000 * MAN }).safetyCostBudget;
  check("산업안전보건관리비: 2천만원이면 기준은 적용되지만 별도 편성은 아직 아니다", at20m.verdict === "none" && at20m.reasons.join(" ").includes("적용되지만"), at20m.reasons.join(" "));
  check("산업안전보건관리비: 4천만원에서 1원 모자라면 대상 아님", plain({ amount: 4_000 * MAN - 1 }).safetyCostBudget.verdict === "none");
  check("산업안전보건관리비: 원도급 4천만원이면 대상", plain({ amount: 4_000 * MAN }).safetyCostBudget.verdict === "due");
  check("산업안전보건관리비: 4천만원인데 원도급·하도급을 모르면 사실 모자람", verdictOf(judge({ amount: 4_000 * MAN }).safetyCostBudget) === "need [position]");
  check("산업안전보건관리비: 하도급은 대상 아님(도급인의 일)", plain({ amount: 4_000 * MAN, position: "sub" }).safetyCostBudget.verdict === "none");
  check("산업안전보건관리비: 공사금액이 없으면 사실 모자람", verdictOf(plain().safetyCostBudget) === "need [amount]");

  // 3-7. 입력
  const throws = (input: ConstructionStartInput): boolean => { try { judgeConstructionStartDuties(table, input); return false; } catch (e) { return e instanceof RangeError; } };
  check("음수 공사금액은 받지 않는다", throws({ amount: -1 }));
  check("달력에 없는 날은 받지 않는다", throws({ startDate: "2027-02-30" }));
  check("준공 예정일이 착공일보다 앞서면 받지 않는다", throws({ startDate: "2027-03-01", endDate: "2027-02-28" }));
  const all = judgeConstructionStartDuties(table, {});
  check("아무 사실도 없으면 여섯 줄 모두 사실 모자람이다(대상 아님이 하나도 없다)", isDeepStrictEqual(all.map((d) => d.key), [...START_DUTY_KEYS]) && all.every((d) => d.verdict === "need"), all.map((d) => `${d.key}=${d.verdict}`).join(" "));
  check("줄마다 근거가 하나 이상 있다", all.every((d) => d.basis.length > 0) && Object.values(plain({ amount: 200 * EOK, civil: false, heightM: 31, floors: 12 })).every((d) => d.basis.length > 0));

  // 4. 도구
  const sample: ConstructionStartInput = { ...PLAIN, amount: 60 * EOK, floors: 12, heightM: 40 };
  const out = await findConstructionStartDutiesTool.handler(sample);
  const structured = out.structuredContent as { duties: StartDuty[]; counts: Record<string, number>; table: { version: string } };
  check("도구가 판정 함수와 같은 줄을 낸다", isDeepStrictEqual(structured.duties, await findConstructionStartDuties(sample)));
  check("도구의 판정 수 합이 여섯이다", Object.values(structured.counts).reduce((a, b) => a + b, 0) === START_DUTY_KEYS.length, JSON.stringify(structured.counts));
  const text = out.content[0]?.type === "text" ? out.content[0].text : "";
  check("도구의 글에 여섯 줄의 이름이 모두 있다", structured.duties.every((d) => text.includes(`| ${d.title} |`)));
  check("도구가 표의 판을 함께 낸다", structured.table.version === table.version);
  const rejects = async (input: unknown): Promise<boolean> => { try { await findConstructionStartDutiesTool.handler(input); return false; } catch { return true; } };
  check("도구는 소수 공사금액을 받지 않는다", await rejects({ amount: 1.5 }));
  check("도구는 목록에 없는 용도를 받지 않는다", await rejects({ facilityUse: "school" }));
  check("도구는 YYYY-MM-DD 가 아닌 날짜를 받지 않는다", await rejects({ startDate: "2027-3-1" }));

  // 5. 다른 자리의 같은 사실
  const rule42 = nodeTexts.rule42 ?? "";
  check("시행규칙 제42조제3항 원문: 건설공사 유해위험방지계획서는 착공 전날까지 낸다", rule42.includes("전날까지공단에2부를제출"));
  const stage = (await getConstructionStageDutiesTool.handler({ stage: "pre" })).structuredContent as { duties: Array<{ docId: string; why: string }> };
  const stageWhy = (docId: string): string => stage.duties.find((d) => d.docId === docId)?.why ?? "";
  check("단계별 의무 안내: 유해위험방지계획서 기한이 착공 전날이다", stageWhy(HAZARD_PLAN_DOC).includes("착공 전날") && !/\d+일 전/.test(stageWhy(HAZARD_PLAN_DOC)), stageWhy(HAZARD_PLAN_DOC));
  check("단계별 의무 안내: 안전보건총괄책임자 금액이 20억원이다", stageWhy(OVERALL_DOC).includes("20억") && !stageWhy(OVERALL_DOC).includes("50억"), stageWhy(OVERALL_DOC));
  const master = await readJson<{ documents: Array<{ docId: string; submitTo?: string; submitDeadline?: string }> }>(resolve(ONTOLOGY, "legal-duty-master.json"));
  const masterDoc = master.documents.find((d) => d.docId === HAZARD_PLAN_DOC);
  check("문서 마스터: 유해위험방지계획서 제출 기한이 착공 전날이다", (masterDoc?.submitDeadline ?? "").includes("착공 전날") && !/\d+일 전/.test(`${masterDoc?.submitDeadline} ${masterDoc?.submitTo}`), `${masterDoc?.submitTo} / ${masterDoc?.submitDeadline}`);
  const docNode = await readFile(resolve(NODES, "documents", `${HAZARD_PLAN_DOC.replace(/_/g, "-")}.jsonld`), "utf8");
  check("문서 노드: 유해위험방지계획서 기한에 「30일 전」·「15일 전」 이 없다", !/착공[^"]{0,12}\d+일 전/.test(docNode) && (JSON.parse(docNode) as { trigger?: string }).trigger?.includes("착공 전날") === true, docNode.match(/착공[^"]{0,12}\d+일 전/)?.[0] ?? "");
  check("문서 노드: 없는 조문(시행령 제42의3조)을 근거로 들지 않는다", !docNode.includes("42의3조"));
  const synonyms = await readFile(resolve(ONTOLOGY, "synonyms.json"), "utf8");
  check("동의어: 유해위험방지계획서 묶음에 「착공 30일 전」 이 없다", !synonyms.includes("착공 30일 전"));
  const personas = await readFile(resolve(ONTOLOGY, "user-personas.json"), "utf8");
  check("사용자 유형 예시: 유해위험방지계획서에 「착공 30일 전」 이 없다", !personas.includes("착공 30일 전"));

  if (failed > 0) {
    console.error(`\n❌ ${failed}건 실패`);
    process.exit(1);
  }
  console.log("\n✅ 착공 전 안전 의무 표·판정 통과");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
