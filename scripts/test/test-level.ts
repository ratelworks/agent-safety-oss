import assert from "node:assert/strict";
import { evaluateLevel, LEVEL_ITEMS } from "../../src/assessment/level.js";
import { evidenceSchema, type Evidence, type Review } from "../../src/assessment/model.js";

const YEAR = 2026;
const SITES = ["동관", "서관"];
const PERIOD = { from: "2025-12-01", to: "2026-05-31" };
const SAMPLE: Evidence = evidenceSchema.parse({
  id: "점검표", date: "2026-05-31", siteId: "동관", kind: "inspection",
  title: "자체점검표", detail: "본사 안전점검 지원과 현장 조치 내역", verified: true,
  refs: ["점검기록"], levelItems: ["SITE-B1.2", "HQ-D2.1"],
});
const VISIT: Evidence = evidenceSchema.parse({
  id: "방문", date: "2025-12-01", siteId: "동관", kind: "visit",
  title: "대표이사 순회", detail: "간담회와 현장 점검", verified: true, refs: ["방문기록"],
  visit: {
    attendees: "대표이사, 소장", meeting: "작업 전 안전회의", checks: "비상조치 확인",
    hazards: "단부 점검", support: "난간 추가", photoRef: "방문기록",
  },
});
const CHECK: Review = { item: "SITE-B1.2", siteId: "동관", points: 1, evidenceIds: ["점검표"], note: "실시 내역 확인" };
const HQ: Review = { item: "HQ-D2.1", points: 4.5, evidenceIds: ["점검표"], note: "일부 지원 실적 확인" };
const ZERO: Review = { item: "HQ-D1.1", points: 0, evidenceIds: [], note: "지원 절차 미수립" };

// 사진의 소분류 번호와 배점을 행 단위로 대조한다.
const blank = evaluateLevel(YEAR, SITES, [], []);
assert.equal(blank.edition, 2027);
assert.equal(LEVEL_ITEMS.length, 39);
assert.equal(new Set(LEVEL_ITEMS.map(row => row.code)).size, 39);
assert.deepEqual(blank.hq.sections.map(s => s.max), [47, 12, 15, 26]);
assert.deepEqual(blank.sites[0].sections.map(s => s.max), [28, 35, 19, 18]);
for (const [scope, sheet, expected] of [
  ["HQ", blank.hq, { A: [[5, 7, 2, 8, 5], [7, 7], [2, 4]], B: [[4, 4], [4]], C: [[3, 6], [3], [3]], D: [[14, 4], [8]] }],
  ["SITE", blank.sites[0], { A: [[5, 5, 4], [4], [10]], B: [[17, 2, 2], [5], [6, 3]], C: [[4, 3, 8], [4]], D: [[3], [2, 6], [4, 3]] }],
] as const) {
  const weights = Object.entries(expected).flatMap(([key, groups]) =>
    groups.flatMap((weights, g) => weights.map((points, i) => [`${scope}-${key}${g+1}.${i+1}`, points])));
  assert.deepEqual(sheet.items.map(row => [row.code, row.max]), weights);
  assert.equal(sheet.max, 100);
  assert.equal(sheet.scoredCount, 0);
  assert.equal(sheet.missing.length, weights.length);
  assert.equal(sheet.total, 0);
  assert(sheet.items.every(row => row.points === null));
}

// 원본 한 건으로 본사와 해당 현장을 각각 검토해도 확인과 채점은 별개다.
const members = [SAMPLE, VISIT, { ...SAMPLE, id: "초안", verified: false }];
const candidates = evaluateLevel(YEAR, SITES, members, []);
assert.deepEqual(candidates.period, { from: "2026-01-01", to: "2026-12-31" });
assert.equal(candidates.hq.total, 0);
assert.equal(candidates.sites[0].total, 0);
assert.deepEqual(candidates.sites[0].unscored, ["SITE-B1.2"]);
assert.deepEqual(candidates.sites[1].unscored, []);
assert.deepEqual(candidates.hq.unscored, ["HQ-B1.2", "HQ-D2.1"]);
const partial = evaluateLevel(YEAR, SITES, members, [CHECK, HQ, ZERO]);
assert.equal(partial.hq.total, 4.5);
assert.equal(partial.hq.scoredCount, 2);
assert.equal(partial.hq.items.find(item => item.code === ZERO.item)?.points, 0);
assert(!partial.hq.missing.some(code => code === ZERO.item));
assert.equal(partial.sites[0].total, 1);
assert.equal(partial.sites[1].total, 0);
const checked = partial.sites[0].items.find(item => item.code === CHECK.item)!;
assert.deepEqual(checked.evidenceIds, ["점검표", "초안"]);
assert.deepEqual(checked.verifiedEvidenceIds, ["점검표"]);
assert.deepEqual(checked.reviewedEvidenceIds, ["점검표"]);

const crossYear = evaluateLevel(YEAR, SITES, members, [CHECK], PERIOD);
assert.deepEqual(crossYear.hq.items.find(row => row.code === "HQ-A1.2")?.evidenceIds, ["방문"]);
assert.deepEqual(crossYear.sites[0].items.find(row => row.code === CHECK.item)?.evidenceIds, ["점검표", "방문", "초안"]);
const excludedSite = evaluateLevel(YEAR, ["서관"], members, [HQ], PERIOD);
assert.equal(excludedSite.hq.total, 4.5);
assert.deepEqual(excludedSite.sites.map(s => s.siteId), ["서관"]);
assert.equal(excludedSite.sites[0].missing.length, 20);
const companyOnly = evaluateLevel(YEAR, SITES, [
  evidenceSchema.parse({ ...SAMPLE, kind: "organization", siteId: undefined, levelItems: [] }),
], []);
assert.deepEqual(companyOnly.hq.unscored, ["HQ-A2.1"]);
assert(companyOnly.sites.every(s => s.missing.length === 20));

// 배점 전부를 검토자가 직접 채점해도 서로 다른 현장의 같은 번호는 독립적이다.
const allEvidence: Evidence[] = [];
const allReviews: Review[] = [];
for (const item of LEVEL_ITEMS) {
  const siteId = item.scope === "HQ" ? undefined : "동관";
  allEvidence.push(evidenceSchema.parse({
    ...SAMPLE, kind: "other", id: item.code, title: item.label, refs: [item.code],
    siteId, levelItems: [item.code],
  }));
  allReviews.push({ item: item.code, siteId, points: item.max, evidenceIds: [item.code], note: "원본 확인" });
}
allEvidence.push({ ...SAMPLE, siteId: "서관" });
allReviews.push({ ...CHECK, siteId: "서관" });
const completed = evaluateLevel(YEAR, SITES, allEvidence, allReviews);
assert.equal(completed.hq.total, 100);
assert.equal(completed.hq.scoredCount, 19);
assert.deepEqual(completed.sites.map(s => [s.total, s.scoredCount]), [[100, 20], [1, 1]]);
assert.deepEqual(completed.sites[0].missing, []);
assert.deepEqual(completed.sites[0].unscored, []);

// 경계일과 부적절한 근거 인용, 잘못된 점수는 수집 단계의 검증과 별도로 막는다.
assert.throws(() => evaluateLevel(YEAR, SITES, members, [CHECK], { ...PERIOD, to: "2026-05-30" }), /기간/);
assert.throws(() => evaluateLevel(YEAR, SITES, members, [], { ...PERIOD, from: "2026-06-01" }), /시작일/);
assert.throws(() => evaluateLevel(YEAR, ["동관", "동관"], [], []), /중복/);
assert.throws(() => evaluateLevel(YEAR, SITES, [SAMPLE, SAMPLE], []), /중복/);
assert.throws(() => evaluateLevel(YEAR, SITES, [{ ...SAMPLE, siteId: undefined }], []), /현장/);
assert.throws(() => evaluateLevel(YEAR, SITES, [{ ...SAMPLE, levelItems: ["HQ-A9.9"] }], []), /항목/);
assert.throws(() => evaluateLevel(YEAR, SITES, members, [CHECK, CHECK]), /중복/);
for (const patch of [
  { points: 2.01 }, { points: -1 }, { points: NaN }, { points: Infinity }, { note: " " },
  { siteId: undefined }, { siteId: "서관" }, { siteId: "미지정" }, { item: "HQ-D2.1" },
  { item: "SITE-B1.1" }, { item: "SITE-B9.9" }, { evidenceIds: [] }, { evidenceIds: ["초안"] },
  { evidenceIds: ["방문"] }, { evidenceIds: ["없음"] }, { evidenceIds: ["점검표", "초안"] },
  { evidenceIds: ["점검표", "점검표"] },
]) {
  assert.throws(() => evaluateLevel(YEAR, SITES, members, [{ ...CHECK, ...patch }]), Error, JSON.stringify(patch));
}
console.log("안전관리 수준평가 본사 19개·현장 20개 배점과 증빙 기간·담당자 채점·현장 분리 검증 통과");
