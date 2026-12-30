import assert from 'node:assert/strict';
import { assessSafetyEvidence, LEVEL_ITEMS } from '../../src/assessment/assessment.js';
import { assessSafetyEvidenceTool } from '../../src/tools/assess-safety-evidence.js';

const year = 2026;
const visit = {
  id: 'v', kind: 'visit', date: '2026-03-12', siteId: 'S1', title: '대표이사 방문', detail: '합동 안전점검',
  verified: true, refs: ['사진1'], visit: { attendees: '대표이사와 소장', meeting: '안전 간담회',
    checks: '이행 확인', hazards: '개구부', support: '덮개 지원', photoRef: '사진1' },
};
const data = {
  year, siteIds: ['S1'], profile: { eligible: true, safetyRequired: false, rosterComplete: true },
  evidence: [visit], reviews: [{ item: 'HQ-A1.2', points: 6, note: '활동 기록 대조', evidenceIds: ['v'] }],
};
const report = assessSafetyEvidence(data);
assert.deepEqual(report.sharedIds, ['v']);
assert.equal(report.level.hq.total, 6);
assert.equal(report.level.weightedScore, null);
assert.equal(report.prevention.total, 3.5);
assert.equal(report.prevention.forms.length, 4);
assert.deepEqual((await assessSafetyEvidenceTool.handler(data)).structuredContent, report);
assert.throws(() => assessSafetyEvidence({ ...data, evidence: [visit, visit] }));
assert.throws(() => assessSafetyEvidence({ ...data, evidence: [{ ...visit, verified: false }] }));
assert.throws(() => assessSafetyEvidence({ ...data, evidence: [{ ...visit, refs: ['다른 사진'] }] }));
const outside = assessSafetyEvidence({ ...data, reviews: [], levelPeriod: { from: '2025-01-01', to: '2025-12-31' } });
assert.deepEqual(outside.sharedIds, []);
assert.equal(outside.prevention.total, 3.5);
const full = assessSafetyEvidence({
  year, siteIds: ['S1','S2'], evidence: [{ ...visit, kind: 'other', visit: undefined, levelItems: LEVEL_ITEMS.map(i => i.code) }],
  reviews: LEVEL_ITEMS.flatMap(i => (i.scope === 'HQ' ? [undefined] : ['S1','S2']).map(siteId => ({
    item: i.code, siteId, points: siteId === 'S2' ? 0 : i.max, note: '근거 대조', evidenceIds: siteId === 'S2' ? [] : ['v'],
  }))),
});
assert.equal(full.level.weightedScore, 65);
assert.equal(assessSafetyEvidence({year}).level.weightedScore, null);
console.log('공통 증빙·도구 반환·기간 분리·현장 평균 가중치 통과');
