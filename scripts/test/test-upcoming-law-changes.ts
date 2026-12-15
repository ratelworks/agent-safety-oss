#!/usr/bin/env tsx
/**
 * test-upcoming-law-changes.ts — 시행예정 개정 표와 그 안내
 *
 *   1. 표의 모양 — 판마다 시행일·공포번호·판 번호가 있고, 달라지는 조문·별표가 판과 서로 맞는다
 *   2. 표와 수록 본문 — 「빠지는 줄」 은 지금 수록한 조문(또는 바로 앞 시행예정 판)에 그대로 있고, 「신설」 조문은 수록본에 없다
 *   3. 날짜 경계 — 시행일 전에는 「시행예정」, 시행일부터는 「시행일 지남」 으로 갈린다
 *   4. 같은 조 안에서 더 늦게 시행되는 항 — 시행일 조와 그 개정의 시행일 전부가 함께 나온다
 *   5. 도구 — 조문 조회에 시행예정 구역이 붙고, 시행 전 조문은 「아직 시행 전」 으로 답하며, 법령 목록에 시행예정 판과 별표가 보인다
 *   6. 착공 전 의무 — 판정의 근거 조문에 시행예정 개정이 있으면 따로 알리고, 착공일·준공 예정일과의 앞뒤를 적는다 (판정은 바꾸지 않는다)
 *
 * 표는 법제처 본문에서 만든다(sync:upcoming-changes). 이 시험은 네트워크 없이 표와 수록 본문의 맞물림만 본다.
 *
 * 사용: tsx scripts/test/test-upcoming-law-changes.ts
 */
import { readFile, access } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadUpcomingLawChangeTable, upcomingChangesIn, upcomingEditionsIn, todayInKorea } from "../../src/lib/upcoming-law-changes.js";
import { getSafetyLawArticleTool, upcomingSection, findUpcomingOnlyArticle } from "../../src/tools/get-safety-law-article.js";
import { listCoreSafetyLawsTool } from "../../src/tools/list-core-safety-laws.js";
import { findConstructionStartDutiesTool, basisUpcomingChanges, basisUpcomingLines } from "../../src/tools/find-construction-start-duties.js";
import { findOrdererDuties } from "../../src/lib/orderer-duties.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const ARTICLES = resolve(ROOT, "src", "ontology", "graph", "nodes", "articles");
const ANNEXES = resolve(ROOT, "src", "ontology", "graph", "nodes", "annexes");
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PROMULGATION = /^(법률|대통령령|[가-힣]+령) 제\d+호$/;
/** 어느 시행예정 판보다도 앞선 날과 뒤선 날 — 날짜 경계를 볼 때 쓴다 */
const LONG_BEFORE = "2000-01-01";
const LONG_AFTER = "2999-12-31";
/** 조문 조회 도구가 받는 법령 코드 — 조문 주소의 법령 열쇠별 */
const LAW_CODE: Record<string, string> = { 산안법: "osha", 산안법시행령: "osha-decree", 산안법시행규칙: "osha-rule", 기준규칙: "osha-standard", 중처법: "severe-accident" };

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "✅" : "❌"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failed += 1;
}

/** 견줄 때 지우는 것 — 굵게 표시, 개정 꼬리표, 띄어쓰기, 가운뎃점 */
const norm = (s: string): string => s.replace(/\*\*/g, "").replace(/<[^>]*>/g, "").replace(/[\s·ㆍ‧]/g, "");
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);
const dayBefore = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const textOf = (r: { content: Array<{ type: string; text?: string }> }): string => r.content.map((c) => c.text ?? "").join("\n");

async function nodeDescription(target: string): Promise<string | null> {
  const [, law, num] = target.split(":");
  const path = resolve(ARTICLES, `${law}-§${num}.jsonld`);
  if (!(await exists(path))) return null;
  return String((JSON.parse(await readFile(path, "utf8")) as { description?: string }).description ?? "");
}

async function main(): Promise<void> {
  const table = await loadUpcomingLawChangeTable();
  const editions = new Map(table.editions.map((e) => [e.id, e]));
  const baseline = new Map(table.baseline.map((b) => [b.law, b]));

  // ── 1. 표의 모양 ──
  check("표에 판과 변경이 있다", table.editions.length > 0 && table.changes.length > 0 && ISO_DATE.test(table.checkedAt));
  const badEdition = table.editions.filter(
    (e) => e.id !== `${e.law}:${e.effectiveDate}` || !ISO_DATE.test(e.effectiveDate) || !ISO_DATE.test(e.promulgationDate) || !/^\d+$/.test(e.mst) || !PROMULGATION.test(e.promulgation) || !e.name,
  );
  check("판마다 시행일·공포일·공포번호·판 번호가 있다", badEdition.length === 0, badEdition.map((e) => e.id).join(", "));
  const noBase = table.editions.filter((e) => {
    const b = baseline.get(e.law);
    return !b || e.effectiveDate <= b.effectiveDate || e.promulgationDate > e.effectiveDate;
  });
  check("판의 시행일이 바탕 판(견준 현행 판)보다 뒤이고 공포일보다 앞서지 않는다", noBase.length === 0, noBase.map((e) => e.id).join(", "));
  const orphan = table.changes.filter((c) => !editions.has(c.edition) || !/^(art|annex):[^:]+:[^:]+$/.test(c.target) || !c.target.startsWith(`${c.target.split(":")[0]}:${editions.get(c.edition)?.law}:`));
  check("변경마다 판이 있고 대상이 그 법령의 조문·별표다", orphan.length === 0, orphan.map((c) => `${c.target}@${c.edition}`).join(", "));
  const mismatch = table.editions.filter((e) => {
    const mine = table.changes.filter((c) => c.edition === e.id);
    const arts = mine.filter((c) => c.target.startsWith("art:")).map((c) => c.target.split(":")[2]).sort().join(",");
    const anns = mine.filter((c) => c.target.startsWith("annex:")).map((c) => c.target.split(":")[2]).sort().join(",");
    return arts !== [...e.articles].sort().join(",") || anns !== [...e.annexes].sort().join(",");
  });
  check("판의 조문·별표 목록이 변경 목록과 같다", mismatch.length === 0, mismatch.map((e) => e.id).join(", "));
  const empty = table.changes.filter((c) => c.added.length === 0 && c.removed.length === 0);
  check("변경마다 달라지는 줄이 있다", empty.length === 0, empty.map((c) => `${c.target}@${c.edition}`).join(", "));
  const noText = table.changes.filter((c) => c.target.startsWith("art:") && c.kind !== "삭제" && !c.text);
  check("조문 변경에는 시행일부터의 본문이 있다", noText.length === 0, noText.map((c) => c.target).join(", "));

  // ── 2. 표와 수록 본문 ──
  const problems: string[] = [];
  const targets = [...new Set(table.changes.filter((c) => c.target.startsWith("art:")).map((c) => c.target))];
  for (const target of targets) {
    const chain = table.changes.filter((c) => c.target === target).sort((a, b) => editions.get(a.edition)!.effectiveDate.localeCompare(editions.get(b.edition)!.effectiveDate));
    const bundled = await nodeDescription(target);
    if (chain[0].kind === "신설" ? bundled !== null : bundled === null) {
      problems.push(`${target}: ${chain[0].kind} 인데 수록본에 ${bundled === null ? "없다" : "있다"}`);
      continue;
    }
    // 앞 판의 본문에서 뒤 판의 「빠지는 줄」 이 나와야 한다 (같은 조문이 여러 번 바뀌면 차례로 잇는다)
    let before = norm(bundled ?? "");
    for (const c of chain) {
      const missing = c.removed.filter((l) => !before.includes(norm(l)));
      if (missing.length > 0) problems.push(`${target}@${c.edition}: 빠지는 줄 ${missing.length}/${c.removed.length} 이 앞 본문에 없다 — ${missing[0].slice(0, 60)}`);
      const stale = c.added.filter((l) => before.includes(norm(l)) && norm(l).length > 0);
      if (stale.length === c.added.length && c.added.length > 0) problems.push(`${target}@${c.edition}: 새로 들어가는 줄이 이미 앞 본문에 전부 있다`);
      before = norm(c.text ?? "");
    }
  }
  check(`조문 ${targets.length}개 — 빠지는 줄이 앞 본문에 그대로 있고 신설 조문은 수록본에 없다`, problems.length === 0, problems.join(" / "));
  const annexMissing: string[] = [];
  for (const c of table.changes.filter((x) => x.target.startsWith("annex:") && x.kind !== "신설")) {
    const [, law, label] = c.target.split(":");
    if (!(await exists(resolve(ANNEXES, `${law}-${label}.jsonld`)))) annexMissing.push(c.target);
  }
  check("달라지는 별표가 수록한 별표다", annexMissing.length === 0, annexMissing.join(", "));

  // ── 3. 날짜 경계 ──
  const sample = table.changes.find((c) => c.target.startsWith("art:") && c.kind === "개정")!;
  const sampleDate = editions.get(sample.edition)!.effectiveDate;
  const at = (today: string) => upcomingChangesIn(table, sample.target, today).find((c) => c.effectiveDate === sampleDate)!;
  check("시행일 전날은 「시행예정」, 시행일 당일부터는 「시행일 지남」", at(dayBefore(sampleDate)).status === "upcoming" && at(sampleDate).status === "passed");
  check("모두 시행 전이면 전부 「시행예정」, 모두 지났으면 전부 「시행일 지남」", upcomingEditionsIn(table, LONG_BEFORE).every((e) => e.status === "upcoming") && upcomingEditionsIn(table, LONG_AFTER).every((e) => e.status === "passed"));
  const sorted = upcomingEditionsIn(table, LONG_BEFORE).map((e) => e.effectiveDate);
  check("판은 시행일이 이른 것부터 나온다", sorted.join() === [...sorted].sort().join() && sorted.length === table.editions.length);
  check("항·호 주소로 물어도 그 조문의 변경이 나온다", upcomingChangesIn(table, `${sample.target}:1`, LONG_BEFORE).length === upcomingChangesIn(table, sample.target, LONG_BEFORE).length);
  check("변경이 없는 조문은 빈 목록이다", upcomingChangesIn(table, "art:산안법:0", LONG_BEFORE).length === 0);
  check("오늘 날짜가 YYYY-MM-DD 로 나온다 (한국 시간)", ISO_DATE.test(todayInKorea()) && todayInKorea(new Date("2026-12-31T15:00:00Z")) === "2027-01-01");

  // ── 4. 같은 조 안에서 더 늦게 시행되는 항 ──
  // 한 개정(공포번호)이 여러 날에 나뉘어 시행되면, 조문의 변경에 그 날짜 전부와 시행일 조가 함께 나와야 한다
  const staged = table.editions.filter((e) => table.editions.some((o) => o.law === e.law && o.promulgation === e.promulgation && o.effectiveDate !== e.effectiveDate));
  const stagedChanges = staged.flatMap((e) => table.changes.filter((c) => c.edition === e.id && c.target.startsWith("art:")));
  const stagedOk = stagedChanges.every((c) => {
    const found = upcomingChangesIn(table, c.target, LONG_BEFORE).find((x) => x.effectiveDate === editions.get(c.edition)!.effectiveDate)!;
    return found.effectiveDates.length > 1 && Boolean(found.effectiveClause);
  });
  check(`나뉘어 시행되는 개정의 조문 ${stagedChanges.length}개에 시행일 전부와 시행일 조가 붙는다`, stagedChanges.length > 0 ? stagedOk : true);
  const silent = table.editions.filter((e) => e.articles.length === 0 && e.annexes.length === 0);
  check("달라지는 조문이 잡히지 않는 판은 시행일 조를 싣는다", silent.every((e) => Boolean(e.effectiveClause)), silent.map((e) => e.id).join(", "));

  // ── 5. 도구 ──
  const amended = editions.get(sample.edition)!;
  const refOf = (target: string, lawName: string): string => {
    const num = target.split(":")[2];
    return `${lawName} 제${num.includes("의") ? num.replace("의", "조의") : `${num}조`}`;
  };
  const before = await upcomingSection(sample.target, dayBefore(sampleDate));
  check("조문 조회의 시행예정 구역 — 시행일·공포번호와 달라지는 줄", before.md.includes("## 시행예정 개정") && before.md.includes(`${sampleDate} 시행 — ${amended.promulgation}`) && (before.data?.length ?? 0) > 0);
  const after = await upcomingSection(sample.target, LONG_AFTER);
  check("시행일이 지나면 수록 본문이 개정 전일 수 있다고 알린다", after.md.includes("시행일이 지났습니다") && after.md.includes("법제처 현행본을 확인하세요"));
  check("변경이 없는 조문에는 구역이 붙지 않는다", (await upcomingSection("art:산안법:0", LONG_BEFORE)).md === "" && (await upcomingSection(null)).md === "");

  const viaTool = await getSafetyLawArticleTool.handler({ ref: refOf(sample.target, amended.name), fieldMeasures: "none" });
  const toolData = viaTool.structuredContent as { found: boolean; upcomingChanges?: unknown[] };
  check("get_safety_law_article 이 조문 본문 뒤에 시행예정 구역을 낸다", toolData.found === true && textOf(viaTool).includes("## 시행예정 개정") && (toolData.upcomingChanges?.length ?? 0) > 0);

  const created = table.changes.find((c) => c.kind === "신설" && c.target.startsWith("art:"));
  if (created) {
    const e = editions.get(created.edition)!;
    const ref = refOf(created.target, e.name);
    const pending = await findUpcomingOnlyArticle(ref, dayBefore(e.effectiveDate));
    const pendingText = pending ? textOf(pending) : "";
    check("시행 전 조문을 물으면 「아직 시행 전인 조문」 으로 답한다", pendingText.includes("아직 시행 전인 조문") && pendingText.includes(`시행일은 ${e.effectiveDate}`) && pendingText.includes("현행 의무의 근거로 인용하지 마세요"));
    check("시행 전 조문의 응답은 found=false 이고 예정 본문을 싣는다", (pending?.structuredContent as { found: boolean; upcomingOnly: boolean }).found === false && (pending?.structuredContent as { upcomingOnly: boolean }).upcomingOnly === true && pendingText.includes(created.added[0].slice(0, 20)));
    const late = await findUpcomingOnlyArticle(ref, LONG_AFTER);
    check("그 조문의 시행일이 지나면 「수록본에 아직 없는 조문」 으로 답한다", Boolean(late) && textOf(late!).includes("수록본에 아직 없는 조문 (시행일 지남)") && !textOf(late!).includes("현행 의무의 근거로 인용하지 마세요"));
    const viaToolNew = await getSafetyLawArticleTool.handler({ ref, fieldMeasures: "none" });
    check("get_safety_law_article 이 시행 전 조문을 「조회 실패」 로 내지 않는다", !textOf(viaToolNew).includes("조문 조회 실패") && (viaToolNew.structuredContent as { upcomingOnly?: boolean }).upcomingOnly === true);
  }
  // 법령명 없이 조 번호와 법령 코드만 준 호출 — 조문 노드와 시행예정 표에서 찾는 경로도 법령 코드를 따른다
  const codedNew = table.changes.find((c) => c.kind === "신설" && c.target.split(":")[1] in LAW_CODE);
  if (codedNew) {
    const [, law, num] = codedNew.target.split(":");
    const byCode = await getSafetyLawArticleTool.handler({ ref: `§${num}`, lawCode: LAW_CODE[law], fieldMeasures: "none" });
    check("법령 코드와 조 번호만으로도 시행 전 조문을 답한다", (byCode.structuredContent as { upcomingOnly?: boolean }).upcomingOnly === true && !textOf(byCode).includes("조문 조회 실패"));
    const bare = await getSafetyLawArticleTool.handler({ ref: `§${num}`, fieldMeasures: "none" });
    check("법령명도 법령 코드도 없으면 시행 전 조문으로 답하지 않는다", (bare.structuredContent as { upcomingOnly?: boolean }).upcomingOnly === undefined);
  }
  const codedOld = table.changes.find((c) => c.kind === "개정" && c.target.startsWith("art:") && c.target.split(":")[1] in LAW_CODE);
  if (codedOld) {
    const [, law, num] = codedOld.target.split(":");
    const byCode = await getSafetyLawArticleTool.handler({ ref: `§${num}`, lawCode: LAW_CODE[law], fieldMeasures: "none" });
    check("법령 코드와 조 번호만으로 조회한 조문에도 시행예정 구역이 붙는다", (byCode.structuredContent as { found: boolean }).found === true && textOf(byCode).includes("## 시행예정 개정"));
  }
  const none = await getSafetyLawArticleTool.handler({ ref: `${amended.name} 제9999조`, fieldMeasures: "none" });
  check("없는 조문은 여전히 조회 실패다", (none.structuredContent as { found: boolean; upcomingOnly?: boolean }).found === false && (none.structuredContent as { upcomingOnly?: boolean }).upcomingOnly === undefined);
  check("개정이 아닌 조문은 시행 전 조문으로 답하지 않는다", (await findUpcomingOnlyArticle(refOf(sample.target, amended.name), LONG_BEFORE)) === null);

  const list = await listCoreSafetyLawsTool.handler({});
  const listText = textOf(list);
  const listData = list.structuredContent as { upcomingEditions: unknown[]; upcomingAnnexChanges: Array<{ target: string; added: string[] }> };
  check("list_core_safety_laws 가 시행예정 판을 전부 싣는다", listText.includes(`## 시행예정 개정 — ${table.editions.length}건`) && listData.upcomingEditions.length === table.editions.length && table.editions.every((e) => listText.includes(`**${e.effectiveDate}**`)));
  const annexChanges = table.changes.filter((c) => c.target.startsWith("annex:"));
  check(
    "list_core_safety_laws 가 달라지는 별표의 줄을 싣는다",
    listData.upcomingAnnexChanges.length === annexChanges.length && annexChanges.every((c) => listText.includes(c.added[0] ?? c.removed[0])),
    `${listData.upcomingAnnexChanges.length}/${annexChanges.length}`,
  );
  check("달라지는 조문이 잡히지 않는 판은 목록에 시행일 조가 보인다", silent.every((e) => listText.includes(`부칙의 시행일 조: ${e.effectiveClause!.replace(/\s+/g, " ")}`)));

  // ── 6. 착공 전 의무 ──
  const dayAfter = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const row = { title: "시험 줄", basis: [{ source: "x", label: "어느 법 제1조 — 제목", iri: `${sample.target}:2` }, { source: "y", label: "원문 노드가 없는 근거", asOf: "2026-01-01 시행본" }] };
  const basisFound = await basisUpcomingChanges([row, { ...row, title: "둘째 줄" }], dayBefore(sampleDate));
  check("근거 조문의 시행예정 개정을 조 단위로 한 번만 찾고 그 조문을 든 줄을 모두 적는다", basisFound.length === 1 && basisFound[0].iri === sample.target && basisFound[0].duties.join() === "시험 줄,둘째 줄" && basisFound[0].label === "어느 법 제1조");
  check("근거에 시행예정 개정이 없으면 구역이 없다", (await basisUpcomingChanges([{ title: "줄", basis: [{ source: "y", label: "근거", asOf: "판" }] }], LONG_BEFORE)).length === 0 && basisUpcomingLines([], table.checkedAt).length === 0);
  const noteOf = (start?: string, end?: string): string => basisUpcomingLines(basisFound, table.checkedAt, start, end).join("\n");
  check("착공일에 이미 시행 중이면 판정이 개정 전 조문으로 가린 것임을 알린다", noteOf(sampleDate, dayAfter(sampleDate)).includes(`착공일(${sampleDate})에는 이미 시행 중이다. 위 판정은 개정 전 조문으로 가린 것이다`));
  check("착공 뒤 준공 전에 시행되면 그렇게 적는다", noteOf(dayBefore(sampleDate), sampleDate).includes(`준공 예정일(${sampleDate}) 전에 시행된다`) && !noteOf(dayBefore(sampleDate), sampleDate).includes("이미 시행 중이다"));
  check("준공 뒤에 시행되거나 날짜를 받지 못하면 앞뒤를 적지 않는다", !/착공일\(|준공 예정일\(/.test(noteOf(dayBefore(dayBefore(sampleDate)), dayBefore(sampleDate))) && !/착공일\(|준공 예정일\(/.test(noteOf()));
  const passedBasis = await basisUpcomingChanges([row], LONG_AFTER);
  check("시행일이 지난 개정은 현행본을 확인하라고 적는다", basisUpcomingLines(passedBasis, table.checkedAt, sampleDate).join("\n").includes("시행일이 지났다"));

  const dutyInput = { position: "sub" as const, amount: 3_000_000_000, startDate: "2027-06-01", endDate: "2027-12-20" };
  const dutyResult = await findConstructionStartDutiesTool.handler(dutyInput);
  const dutyData = dutyResult.structuredContent as { duties: Array<{ key: string; verdict: string; basis: Array<{ iri?: string }> }>; orderer: { duties: Array<{ basis: Array<{ iri?: string }> }> }; upcomingBasisChanges?: Array<{ iri: string; label: string }> };
  const plain = await findOrdererDuties(dutyInput);
  check("시행예정 개정을 알려도 판정은 그대로다", dutyData.duties.map((d) => `${d.key}=${d.verdict}`).join() === plain.startDuties.map((d) => `${d.key}=${d.verdict}`).join());
  const citedIris = new Set([...dutyData.duties, ...dutyData.orderer.duties].flatMap((d) => d.basis.map((b) => b.iri?.split(":").slice(0, 3).join(":"))).filter(Boolean) as string[]);
  const expected = [...citedIris].filter((iri) => upcomingChangesIn(table, iri, todayInKorea()).length > 0).sort();
  const got = (dutyData.upcomingBasisChanges ?? []).map((b) => b.iri).sort();
  check(
    `find_construction_start_duties 가 근거 조문의 시행예정 개정 ${expected.length}건을 빠짐없이 싣는다`,
    got.join() === expected.join() && textOf(dutyResult).includes("## 근거 조문의 시행예정 개정") === expected.length > 0 && (dutyData.upcomingBasisChanges ?? []).every((b) => textOf(dutyResult).includes(`**${b.label}**`)),
    `${got.join()} / ${expected.join()}`,
  );

  console.log(failed === 0 ? "\n✅ 전체 통과" : `\n❌ 실패 ${failed}건`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
