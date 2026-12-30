// 이 진입점은 저장·통신을 하지 않는다. 독립 실행과 호스트 모두 같은 판정과 자료 참조를 쓴다.
import { createHash } from 'node:crypto';
import { assessmentSchema } from './model.js';
import { evaluateLevel } from './level.js';
import { evaluatePrevention } from './prevention.js';
import { inspectEvidence, indexFiles, type FileIndex, HEADER, DOCUMENTS } from './documents.js';
export * from './model.js';
export { makeAssessmentBundle, bundleSchema } from './bundle.js';
export * from './documents.js';
export * from './requirements.js';
export { LEVEL_ITEMS } from './level.js';

const LEVEL_RULE = {
  source: 'https://www.law.go.kr/admRulInfoP.do?admRulSeq=2100000216960',
  rule: '건설공사 안전관리 업무수행 지침 제69조제1항제2호',
  hq: 30, sites: 70,
} as const;

export function assessSafetyEvidence(input: unknown, trusted?: FileIndex) {
  const { year, profile, siteIds, evidence, reviews, levelPeriod, uploads, signedForms } = assessmentSchema.parse(input);
  const files=trusted ?? indexFiles(uploads);
  const checks=evidence.map(e=>inspectEvidence(e,files,levelPeriod?.to ?? (year+'-12-31')));
  const prepared=evidence.map((e,i)=>({
    ...e, verified:e.verified && checks[i].ready, refs:[...new Set([...e.refs,...(e.attachments??[]).map(a=>a.sha256)])],
  }));
  const score = evaluateLevel(year, siteIds, prepared, reviews, levelPeriod, new Map(checks.map(c=>[c.id,c.levelDocument])));
  const sheets = [score.hq, ...score.sites];
  const complete = score.sites.length > 0 && sheets.every(sheet => sheet.scoredCount === sheet.items.length);
  // 미입력·평가 현장 미지정은 0점과 다르다. 중간 반올림 없이 전체 채점 후에만 합산한다.
  const weightedScore = complete
    ? (score.hq.total * LEVEL_RULE.hq + score.sites.reduce((n, s) => n + s.total, 0) / score.sites.length * LEVEL_RULE.sites) / 100
    : null;
  const prevention = evaluatePrevention(year, profile, prepared.map((e,i)=>({
    ...e,verified:evidence[i].verified && inspectEvidence(e,files,year+'-12-31').ready,
  })));
  const byId=new Map(evidence.map(e=>[e.id,e]));
  // 같은 파일을 활동 원본과 별지 서명본, 또는 여러 별지의 서명본으로 동시에 인정하지 않는다.
  const attachments=new Set(evidence.flatMap(e=>e.attachments?.map(a=>a.sha256)??[]));
  const forms=prevention.forms.map(form=>{
    const sources=form.evidenceIds.map(id=>byId.get(id));
    const sourceHash=createHash('sha256').update(JSON.stringify({year,profile,number:form.number,sources},(_k,v)=>
      v && typeof v==='object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');
    const signed=signedForms?.find(s=>s.number===form.number);
    const distinct=signed && signedForms?.every(s=>s===signed || (s.number!==signed.number && s.sha256!==signed.sha256));
    const signedId=distinct && signed.sourceHash===sourceHash && !attachments.has(signed.sha256)
      && files.has(signed.sha256) ? signed.sha256:null;
    const missing=form.applicable===false?[]:[
      ...HEADER.filter(k=>!profile.header?.[k]),
      ...(!signedId?[signed?'변경 후 서명본 재확인':'사업주 서명본']:[]),
      ...(form.applicable===null?['적용 여부']:[]),
      ...(!form.count?['확인된 실적']:[]),
      ...(form.number>1 && !form.rosterConfirmed?['명부 확인']:[]),
      ...(form.number===4 && !sources.some(e=>e?.kind==='organization')?['본사 조직도 및 업무분장표']:[]),
    ];
    return {...form,sourceHash,signedId,missing};
  });
  const levelRefs = new Set(sheets.flatMap(sheet => sheet.items.flatMap(item => item.verifiedEvidenceIds)));
  const preventionRefs = new Set(prevention.items.flatMap(item => item.evidenceIds));
  const sharedIds = evidence.filter(e => levelRefs.has(e.id) && preventionRefs.has(e.id)).map(e => e.id);
  return {
    year, profile, evidence, sharedIds, checks, headerFields:HEADER, documentFields:DOCUMENTS,
    level: { ...score, weightedScore, weighting: LEVEL_RULE, periodConfirmed: levelPeriod !== undefined },
    prevention:{...prevention,forms},
  };
}
