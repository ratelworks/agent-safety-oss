#!/usr/bin/env tsx
/**
 * test-orderer-duties.ts — 발주처에 따라 달라지는 안전 의무의 표와 판정
 *
 *   1. 표의 근거가 실제 조문 노드를 가리키거나 확인한 판을 적었고, 구절이 원문에 그대로 있으며, 기준값이 그 구절의 수다
 *   2. 발주처 종류·발주처 — 발주청의 범위가 법 제2조제6호와 같고, 발주처의 종류가 표와 어긋나면 받지 않는다
 *   3. 줄별 판정 — 민간·국가기관·공기업·준정부기관·지방자치단체가 서로 다르게 나온다, 발주처를 모르면 「사실 모자람」, 하도급
 *   4. 발주처 기준 — 금액·깊이 경계, 안전관리계획 대상 공사일 때
 *   5. 도구(find_construction_start_duties) — 발주처를 주지 않은 호출의 여섯 줄이 그대로다, 틀린 입력을 받지 않는다
 *
 * 사용: tsx scripts/test/test-orderer-duties.ts
 */
import { readFile, access } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { judgeConstructionStartDuties, loadConstructionStartDutyTable, type ConstructionStartInput } from "../../src/lib/construction-start-duties.js";
import { judgeOrdererDuties, loadOrdererDutyTable, ORDERER_KINDS, ORDERER_CODES, type OrdererDuty, type OrdererInput } from "../../src/lib/orderer-duties.js";
import { findConstructionStartDutiesTool } from "../../src/tools/find-construction-start-duties.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const NODES = resolve(ROOT, "src", "ontology", "graph", "nodes");
const LIB_SOURCE = resolve(ROOT, "src", "lib", "orderer-duties.ts");
const EOK = 100_000_000;
const MAN = 10_000;
/** 아무 대상도 아닌 원도급 현장 — 사례마다 한 사실만 바꿔 본다 */
const PLAIN: ConstructionStartInput = {
  position: "prime",
  amount: 30 * EOK,
  civil: true,
  startDate: "2027-03-02",
  endDate: "2027-11-30",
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
/** 원문 대조용: 빈칸을 없애고 가운뎃점 두 가지를 하나로 */
const flat = (s: string): string => s.replace(/\s+/g, "").replace(/ㆍ/g, "·");
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

/** 근거 주소 → 조문 노드 파일 (가지 조문 「65의2」 포함) */
function nodeFileOf(iri: string): string | null {
  const art = iri.match(/^art:(.+):([^:]+)$/);
  return art ? resolve(NODES, "articles", `${art[1]}-§${art[2]}.jsonld`) : null;
}

/** 구절에 적힌 수: 「5억 원」 → 500000000, 「1천만원」 → 10000000, 「1.5m」 → 1.5, 「5.0m」 → 5 */
function quoteNumbers(quote: string): number[] {
  const unit: Record<string, number> = { 만: MAN, 억: EOK };
  return [...quote.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(천)?\s*(만|억)?/g)].map((m) => Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1) * (m[3] ? unit[m[3]] : 1));
}

async function main(): Promise<void> {
  const [table, startTable] = await Promise.all([loadOrdererDutyTable(), loadConstructionStartDutyTable()]);
  const judge = (input: OrdererInput): Record<string, OrdererDuty> => {
    const result = judgeOrdererDuties(table, input, judgeConstructionStartDuties(startTable, input));
    return Object.fromEntries(result.duties.map((d) => [d.key, d]));
  };
  const plain = (over: OrdererInput = {}): Record<string, OrdererDuty> => judge({ ...PLAIN, ...over });
  const verdicts = (duties: Record<string, OrdererDuty>): string => Object.values(duties).map((d) => `${d.key}=${d.verdict}`).join(" ");

  // 1. 표 ↔ 근거 원문
  const nodeTexts: Record<string, string> = {};
  const broken: string[] = [];
  const noAsOf: string[] = [];
  for (const [key, source] of Object.entries(table.sources)) {
    if (!source.iri) { if (!source.asOf) noAsOf.push(key); continue; }
    const file = nodeFileOf(source.iri);
    if (!file || !(await exists(file))) { broken.push(`${key}(${source.iri})`); continue; }
    const node = JSON.parse(await readFile(file, "utf8")) as { "@id": string; description: string };
    if (node["@id"] !== source.iri) { broken.push(`${key}(${source.iri} ≠ ${node["@id"]})`); continue; }
    nodeTexts[key] = flat(node.description);
  }
  check("근거 주소가 모두 실제 조문 노드를 가리킨다", broken.length === 0 && Object.keys(nodeTexts).length > 0, broken.join(", "));
  check("원문 노드가 없는 근거에는 확인한 판이 적혀 있다", noAsOf.length === 0, noAsOf.join(", "));
  const asOfNoDate = Object.entries(table.sources).filter(([, s]) => s.asOf !== undefined && !/\d{4}-\d{2}-\d{2} 확인/.test(s.asOf)).map(([k]) => k);
  check("확인한 판에는 확인한 날이 적혀 있다", asOfNoDate.length === 0, asOfNoDate.join(", "));

  const values = Object.entries(table.values);
  const unsourced = values.filter(([, v]) => !(v.source in table.sources)).map(([k]) => k);
  check("기준값마다 근거가 표의 근거 목록에 있다", values.length > 0 && unsourced.length === 0, unsourced.join(", "));
  const numberOff = values.filter(([, v]) => !quoteNumbers(v.quote).includes(v.value)).map(([k, v]) => `${k}=${v.value}「${v.quote}」`);
  check(`기준값 ${values.length}개가 그 구절에 적힌 수와 같다`, numberOff.length === 0, numberOff.join(" / "));

  const quotes = [
    ...values.map(([k, v]) => ({ where: k, source: v.source, quote: v.quote })),
    ...Object.entries(table.rows).flatMap(([k, row]) => row.quotes.map((q) => ({ where: k, source: q.source, quote: q.quote }))),
    ...table.sundayExceptions.map((e) => ({ where: "sundayExceptions", source: "ctaDecree103of2", quote: e.quote })),
    ...Object.entries(table.kinds).filter(([, kind]) => kind.quote !== undefined).map(([k, kind]) => ({ where: `kinds.${k}`, source: "cta2", quote: kind.quote as string })),
  ];
  const quoteNoSource = quotes.filter((q) => !(q.source in table.sources)).map((q) => q.where);
  check("구절마다 근거가 표의 근거 목록에 있다", quoteNoSource.length === 0, quoteNoSource.join(", "));
  const checkable = quotes.filter((q) => q.source in nodeTexts);
  const notInText = checkable.filter((q) => !nodeTexts[q.source].includes(flat(q.quote))).map((q) => `${q.where}「${q.quote}」`);
  check(`원문 노드가 있는 구절 ${checkable.length}개가 조문 원문에 그대로 있다`, checkable.length >= 20 && notInText.length === 0, notInText.join(" / "));
  check("일요일 공사 제한의 예외가 시행령 제103조의2 의 여섯 호와 같다", table.sundayExceptions.length === 6 && (nodeTexts.ctaDecree103of2 ?? "").includes("6.도서"));

  const rowSourceOff = Object.entries(table.rows).filter(([, row]) => row.sources.length === 0 || row.sources.some((s) => !(s in table.sources))).map(([k]) => k);
  check("줄마다 근거가 있다", rowSourceOff.length === 0, rowSourceOff.join(", "));
  const ordererRowOff = Object.entries(table.rows).filter(([k, row]) => (row.group === "orderer") !== (row.orderer !== undefined) || (row.orderer !== undefined && !k.startsWith(`${row.orderer}.`))).map(([k]) => k);
  check("발주처 기준 줄은 그 발주처의 것으로 적혀 있다", ordererRowOff.length === 0, ordererRowOff.join(", "));
  const lib = await readFile(LIB_SOURCE, "utf8");
  const usedValues = [...lib.matchAll(/\bv\("([^"`$]+)"\)/g)].map((m) => m[1]);
  const unknownValues = [...new Set(usedValues)].filter((k) => !(k in table.values));
  check("판정이 읽는 기준값이 모두 표에 있다", usedValues.length > 0 && unknownValues.length === 0, unknownValues.join(", "));
  const usedRows = [...lib.matchAll(/(?:line|subAsk)\("([^"]+)"/g)].map((m) => m[1]);
  const unknownRows = [...new Set(usedRows)].filter((k) => !(k in table.rows));
  check("판정이 내는 줄이 모두 표에 있다", usedRows.length > 0 && unknownRows.length === 0, unknownRows.join(", "));
  const rawNumbers = [...lib.matchAll(/`[^`]*`/g)].flatMap((m) => [...m[0].replace(/\$\{[^}]*\}/g, "").matchAll(/\d+(?:\.\d+)?\s*(?:억|만원|m 이상|일 이내|일 전|개월|시간 이내)/g)].map((n) => n[0]));
  check("판정 글에 손으로 적은 기준값이 없다(표에서만 읽는다)", rawNumbers.length === 0, rawNumbers.join(", "));

  // 2. 발주처 종류 · 발주처
  check("발주처 종류 다섯 가지가 표에 있고 민간만 발주청이 아니다", ORDERER_KINDS.every((k) => k in table.kinds) && ORDERER_KINDS.filter((k) => !table.kinds[k].orderingAgency).join() === "private");
  check("표의 발주처마다 종류가 있다", ORDERER_CODES.every((c) => c in table.orderers && table.orderers[c].kind in table.kinds));
  let mismatch = "";
  try { plain({ orderer: "krc", ordererKind: "private" }); } catch (error) { mismatch = (error as Error).message; }
  check("발주처와 발주처 종류가 어긋나면 받지 않는다", mismatch.includes("한국농어촌공사"), mismatch);
  check("발주처와 종류를 같이 맞게 주면 받는다", plain({ orderer: "krc", ordererKind: "public_corp" })["krc.sitePlan"] !== undefined);

  // 3. 줄별 판정 — 발주처 종류
  const unknown = plain();
  check("발주처를 모르면 「발주처 종류」 가 사실 모자람이고 일요일 공사 제한은 내지 않는다", unknown.ordererKind?.verdict === "need" && unknown.ordererKind.missing.join() === "ordererKind" && unknown.sundayWork === undefined, verdicts(unknown));
  check("발주처를 몰라도 건설사고 통보는 대상이다", unknown.accidentReport?.verdict === "due");
  const priv = plain({ ordererKind: "private" });
  const nat = plain({ ordererKind: "national" });
  const pub = plain({ ordererKind: "public_corp" });
  const loc = plain({ ordererKind: "local" });
  check("민간 공사 — 일요일 공사 제한·공사계약일반조건이 대상 아님", priv.sundayWork.verdict === "none" && priv.generalConditions.verdict === "none", verdicts(priv));
  check("국가기관 공사 — 일요일 공사 제한·공사계약일반조건이 대상", nat.sundayWork.verdict === "due" && nat.generalConditions.verdict === "due", verdicts(nat));
  check("공기업·준정부기관 공사(기관 모름) — 일반조건은 사람 확인, 공공기관 지침 조건 줄이 나온다", pub.sundayWork.verdict === "due" && pub.generalConditions.verdict === "ask" && pub.publicInstitutionTerms?.verdict === "ask", verdicts(pub));
  check("지방자치단체 공사 — 일요일 공사 제한은 대상, 계약 조건은 사람 확인(지방계약 예규는 싣지 않았다)", loc.sundayWork.verdict === "due" && loc.generalConditions.verdict === "ask" && loc.publicInstitutionTerms === undefined, verdicts(loc));
  check("건설사고 통보 — 민간 공사는 인·허가기관의 장, 발주청 공사는 발주청도", !(priv.accidentReport.dueNote ?? "").includes("발주청") && (nat.accidentReport.dueNote ?? "").includes("발주청(국가기관)과 인·허가기관의 장"));
  check("건설사고 통보 기한과 건설사고의 범위가 표의 값이다", (nat.accidentReport.dueNote ?? "").includes("6시간 이내") && nat.accidentReport.reasons.join(" ").includes("3일 이상") && nat.accidentReport.reasons.join(" ").includes("1,000만원"));

  // 안전관리계획을 승인받는 곳 — 착공 전 의무의 판정을 따른다
  check("안전관리계획 대상이 아니면 승인받는 곳도 대상 아님", nat.planApproval.verdict === "none");
  const planNat = plain({ ordererKind: "national", excavationDepthM: 12 });
  const planPriv = plain({ ordererKind: "private", excavationDepthM: 12 });
  check("안전관리계획 대상 + 발주청 — 발주청에 내고 안전점검 수행기관 지정도 발주청에 요청", planNat.planApproval.verdict === "due" && planNat.planApproval.dueDate === "2027-03-01" && /발주청\(국가기관\)에 내 승인/.test(planNat.planApproval.dueNote ?? "") && (planNat.planApproval.dueNote ?? "").includes("안전점검 수행기관 지정"), planNat.planApproval.dueNote);
  check("안전관리계획 대상 + 민간 — 발주자가 사본을 인·허가기관의 장에게", planPriv.planApproval.verdict === "due" && (planPriv.planApproval.dueNote ?? "").includes("사본을 인·허가기관의 장에게"), planPriv.planApproval.dueNote);
  const planNeed = judge({ ...PLAIN, ordererKind: "national", floors: undefined });
  check("안전관리계획 대상인지 못 가리면 승인받는 곳도 사실 모자람", planNeed.planApproval.verdict === "need" && planNeed.planApproval.missing.includes("floors"), verdicts(planNeed));
  const small = plain({ ordererKind: "private", floors: 5, facilityUse: "apartment", floorAreaM2: 2000 });
  check("소규모안전관리계획 + 민간 — 인·허가기관의 장에게 내고, 안전점검 수행기관 문장은 없다", small.planApproval.verdict === "due" && (small.planApproval.dueNote ?? "").startsWith("소규모안전관리계획") && !(small.planApproval.dueNote ?? "").includes("수행기관") && small.planApproval.basis.map((b) => b.source).join() === "cta62of2", small.planApproval.dueNote);

  // 하도급
  const subNat = plain({ ordererKind: "national", position: "sub" });
  check("하도급 — 계약 줄은 사람 확인, 일요일 공사 제한·건설사고 통보는 그대로 대상", subNat.generalConditions.verdict === "ask" && subNat.sundayWork.verdict === "due" && subNat.accidentReport.verdict === "due", verdicts(subNat));

  // 4. 발주처 기준
  const krc = plain({ orderer: "krc" });
  check("한국농어촌공사 — 종류는 공기업·준정부기관, 일반조건은 대상(특수조건이 일반조건을 따른다)", krc.sundayWork.verdict === "due" && krc.generalConditions.verdict === "due" && krc.publicInstitutionTerms === undefined && krc.generalConditions.basis.some((b) => b.source === "krcSpecial"), verdicts(krc));
  check("한국농어촌공사 — 30억원·안전관리계획 대상 아님이면 시공 안전 계획 대상(착공 전날)", krc["krc.sitePlan"].verdict === "due" && krc["krc.sitePlan"].dueDate === "2027-03-01", krc["krc.sitePlan"].dueNote);
  check("한국농어촌공사 — 5억원 경계", plain({ orderer: "krc", amount: 5 * EOK - 1 })["krc.sitePlan"].verdict === "none" && plain({ orderer: "krc", amount: 5 * EOK })["krc.sitePlan"].verdict === "due");
  check("한국농어촌공사 — 공사금액을 모르면 시공 안전 계획은 사실 모자람", judge({ ...PLAIN, orderer: "krc", amount: undefined })["krc.sitePlan"].missing.join() === "amount");
  const krcPlan = plain({ orderer: "krc", excavationDepthM: 12 });
  check("한국농어촌공사 — 안전관리계획 대상 공사면 시공 안전 계획은 사람 확인(전 공정을 포함하는지)", krcPlan["krc.sitePlan"].verdict === "ask" && krcPlan["krc.sitePlan"].open.join(" ").includes("전 공정"), krcPlan["krc.sitePlan"].open.join(" "));
  check("한국농어촌공사 — 굴착 1.5m 경계로 위험 공정 작업 허가가 갈린다", plain({ orderer: "krc", excavationDepthM: 1.5 })["krc.workPermit"].verdict === "due" && plain({ orderer: "krc", excavationDepthM: 1.4 })["krc.workPermit"].verdict === "ask");
  check("한국농어촌공사 — 150억원 이상이면 휴일 작업에 원도급사 직원 2명 이상", (plain({ orderer: "krc", amount: 150 * EOK })["krc.holidayWork"].dueNote ?? "").includes("2명 이상 현장에 상주") && !(krc["krc.holidayWork"].dueNote ?? "").includes("2명 이상 현장에 상주"));
  const krcSub = plain({ orderer: "krc", position: "sub" });
  check("한국농어촌공사 하도급 — 내는 것은 사람 확인, 2인 1조는 그대로 대상", krcSub["krc.sitePlan"].verdict === "ask" && krcSub["krc.fiveTasks"].verdict === "ask" && krcSub["krc.pairWork"].verdict === "due", verdicts(krcSub));
  check("한국농어촌공사 — 건설사고 통보 근거에 공사 지침이 붙는다", krc.accidentReport.basis.some((b) => b.source === "krcGuideline"));

  const kwater = plain({ orderer: "kwater", excavationDepthM: 2 });
  check("한국수자원공사 — 위험공종 작업계획 승인·관리비 집행내역 제출·밀폐공간 2인 1조는 대상, 수준평가는 사람 확인", kwater["kwater.workPermit"].verdict === "due" && kwater["kwater.costReport"].verdict === "due" && kwater["kwater.confinedPair"].verdict === "due" && kwater["kwater.levelCheck"].verdict === "ask", verdicts(kwater));
  const lh = plain({ orderer: "lh" });
  check("한국토지주택공사 — 특수조건 줄은 조달청이 계약한 공공주택 공사인지 사람 확인, 안전관리지침은 받아서 확인", ["lh.startDocs", "lh.dailyRisk", "lh.guideline"].every((k) => lh[k]?.verdict === "ask") && lh["lh.startDocs"].open.join(" ").includes("조달청"), verdicts(lh));
  const mnd = plain({ orderer: "mnd" });
  check("국방부·각 군 — 종류는 국가기관(일반조건 대상), 확약서·제출 기한·촬영은 사람 확인", mnd.generalConditions.verdict === "due" && mnd.publicInstitutionTerms === undefined && ["mnd.pledge", "mnd.planLead", "mnd.photo"].every((k) => mnd[k]?.verdict === "ask") && mnd["mnd.planLead"].reasons.join(" ").includes("착공 20일 전"), verdicts(mnd));
  const everyAsk = [pub, krcPlan, kwater, lh, mnd].flatMap((r) => Object.values(r)).filter((d) => d.verdict === "ask");
  check("사람 확인 줄에는 확인할 조건이 있다", everyAsk.length > 0 && everyAsk.every((d) => d.open.length > 0));
  const asOfBasis = [krc, kwater, lh, mnd].flatMap((r) => Object.values(r)).filter((d) => d.group === "orderer").flatMap((d) => d.basis).filter((b) => !b.iri);
  check("발주처 기준 줄의 근거에 확인한 판이 붙는다", asOfBasis.length > 0 && asOfBasis.every((b) => (b.asOf ?? "").length > 0));

  // 5. 도구
  const call = async (args: Record<string, unknown>): Promise<{ text: string; structured: { duties: unknown; orderer: { kind?: string; duties: OrdererDuty[] } } }> => {
    const result = await findConstructionStartDutiesTool.handler(args);
    return { text: (result.content[0] as { text: string }).text, structured: result.structuredContent as { duties: unknown; orderer: { kind?: string; duties: OrdererDuty[] } } };
  };
  const without = await call({ ...PLAIN });
  const withKrc = await call({ ...PLAIN, orderer: "krc" });
  check("발주처를 주지 않은 호출의 여섯 줄이 착공 전 의무 판정과 같다", isDeepStrictEqual(without.structured.duties, judgeConstructionStartDuties(startTable, PLAIN)));
  check("발주처를 줘도 여섯 줄은 바뀌지 않는다", isDeepStrictEqual(without.structured.duties, withKrc.structured.duties));
  check("도구가 발주처 줄을 판정과 같게 낸다", isDeepStrictEqual(withKrc.structured.orderer.duties, Object.values(krc)) && withKrc.structured.orderer.kind === "public_corp");
  check("도구 글에 발주처 표와 확인한 판이 보인다", withKrc.text.includes("## 발주처에 따라 달라지는 것 (한국농어촌공사 — 발주청이 발주한 공사)") && withKrc.text.includes("[2025-01-01 전부개정본]") && withKrc.text.includes("계약문서에 첨부된 판을 확인한다"));
  check("발주처를 주지 않으면 도구 글이 그렇게 적는다", without.text.includes("발주처 종류를 받지 못했다") && without.text.includes("발주처 종류(ordererKind) 또는 발주처(orderer)"));
  const rejects = async (args: Record<string, unknown>): Promise<boolean> => Promise.resolve().then(() => findConstructionStartDutiesTool.handler(args)).then(() => false, () => true);
  check("도구가 없는 발주처·없는 종류·어긋난 조합을 받지 않는다", (await rejects({ orderer: "nobody" })) && (await rejects({ ordererKind: "state" })) && (await rejects({ orderer: "mnd", ordererKind: "public_corp" })));

  console.log(failed === 0 ? "\n✅ 전체 통과" : `\n❌ 실패 ${failed}건`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
