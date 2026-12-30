import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assessSafetyEvidence, LEVEL_ITEMS, REQUIREMENTS, DOCUMENTS } from '../../src/assessment/assessment.js';
import { assessSafetyEvidenceTool } from '../../src/tools/assess-safety-evidence.js';

const year = 2026;
const photo='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const file=createHash('sha256').update(Buffer.from(photo,'base64')).digest('hex');
const uploads=[{name:'간담회.png',base64:photo}];
const fields=Object.fromEntries(DOCUMENTS.visit!.fields.map(k=>[k,'이행']));
const visit = {
  id: 'v', kind: 'visit', date: '2026-03-12', siteId: 'S1', title: '대표이사 방문', detail: '합동 안전점검',
  verified: true, refs: ['사진1'], fields, attachments:[{role:'간담회 사진',sha256:file},{role:'이행 자료',sha256:file}], visit: { attendees: '대표이사와 소장', meeting: '안전 간담회',
    checks: '이행 확인', hazards: '개구부', support: '덮개 지원', photoRef: file },
};
const data = {
  year, uploads, siteIds: ['S1'], profile: { eligible: true, safetyRequired: false, rosterComplete: true },
  evidence: [visit], reviews: [{ item: 'HQ-A1.2', points: 3, note: '활동 기록 대조', evidenceIds: ['v'] }],
};
const report = assessSafetyEvidence(data);
assert.deepEqual(report.sharedIds, ['v']);
assert.equal(report.level.hq.total, 3);
assert.equal(report.level.weightedScore, null);
assert.equal(report.prevention.total, 3.5);
assert.equal(report.prevention.forms.length, 4);
assert.deepEqual((await assessSafetyEvidenceTool.handler(data)).structuredContent, report);
assert.throws(() => assessSafetyEvidence({ ...data, evidence: [visit, visit] }));
assert.throws(() => assessSafetyEvidence({ ...data, evidence: [{ ...visit, verified: false }] }));
assert.throws(() => assessSafetyEvidence({ ...data, evidence: [{ ...visit, visit:{...visit.visit,photoRef:'다른 사진'} }] }));
const outside = assessSafetyEvidence({ ...data, reviews: [], levelPeriod: { from: '2025-01-01', to: '2025-12-31' } });
assert.deepEqual(outside.sharedIds, []);
assert.equal(outside.prevention.total, 3.5);
assert.throws(()=>assessSafetyEvidence({...data,uploads:[]}));
assert.throws(()=>assessSafetyEvidence({...data,reviews:[{...data.reviews[0],points:6}]}),/세부 증빙/);
assert.equal(assessSafetyEvidence({...data,reviews:[],uploads:[]}).prevention.total,0);
const full = assessSafetyEvidence({
  year, uploads, siteIds: ['S1','S2'], evidence:REQUIREMENTS.map(r=>{
    const hq=r.kind==='hqStaff';
    const columns=DOCUMENTS[r.kind]?.fields??r.fields;
    return {id:r.id,document:r.id,kind:r.kind,title:r.title,detail:'검토',date:'2026-12-31',
      siteId:r.code.startsWith('SITE-') || r.kind==='visit'?'S1':undefined,
      staff:hq?{personId:'p',regular:true,dedicated:true,qualified:true,executive:false,overQuota:false,overSixMonths:true}:undefined,
      visit:r.kind==='visit'?visit.visit:undefined, certification:r.kind==='certification'?'maintained':undefined,
      fields:Object.fromEntries(columns.map(k=>[k,k==='근무일수'?'320':['생년월일','부서 발령일'].includes(k)?'2020-01-01':'이행'])),
      verified:true,approved:true,attachments:[...r.roles,'결재본','건설기술인 경력증명서'].map(role=>({role,sha256:file})),
    };
  }),
  reviews: LEVEL_ITEMS.flatMap(i => (i.scope === 'HQ' ? [undefined] : ['S1','S2']).map(siteId => ({
    item: i.code, siteId, points: siteId === 'S2' ? 0 : i.max, note: '근거 대조', evidenceIds: siteId === 'S2' ? [] : REQUIREMENTS.filter(r=>r.code===i.code).map(r=>r.id),
  }))),
});
assert.equal(full.level.weightedScore, 65);
assert.equal(assessSafetyEvidence({year}).level.weightedScore, null);
console.log('공통 증빙·도구 반환·기간 분리·현장 평균 가중치 통과');
