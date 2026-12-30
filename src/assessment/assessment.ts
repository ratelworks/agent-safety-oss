// 이 진입점은 저장·통신을 하지 않는다. 독립 실행과 호스트 모두 같은 판정과 자료 참조를 쓴다.
import { assessmentSchema } from './model.js';
import { evaluateLevel } from './level.js';
import { evaluatePrevention } from './prevention.js';
export * from './model.js';
export { LEVEL_ITEMS } from './level.js';

const LEVEL_RULE = {
  source: 'https://www.law.go.kr/admRulInfoP.do?admRulSeq=2100000216960',
  rule: '건설공사 안전관리 업무수행 지침 제69조제1항제2호',
  hq: 30, sites: 70,
} as const;

export function assessSafetyEvidence(input: unknown) {
  const { year, profile, siteIds, evidence, reviews, levelPeriod } = assessmentSchema.parse(input);
  const score = evaluateLevel(year, siteIds, evidence, reviews, levelPeriod);
  const sheets = [score.hq, ...score.sites];
  const complete = score.sites.length > 0 && sheets.every(sheet => sheet.scoredCount === sheet.items.length);
  // 미입력·평가 현장 미지정은 0점과 다르다. 중간 반올림 없이 전체 채점 후에만 합산한다.
  const weightedScore = complete
    ? (score.hq.total * LEVEL_RULE.hq + score.sites.reduce((n, s) => n + s.total, 0) / score.sites.length * LEVEL_RULE.sites) / 100
    : null;
  const prevention = evaluatePrevention(year, profile, evidence);
  const levelRefs = new Set(sheets.flatMap(sheet => sheet.items.flatMap(item => item.evidenceIds)));
  const preventionRefs = new Set(prevention.items.flatMap(item => item.evidenceIds));
  const sharedIds = evidence.filter(e => levelRefs.has(e.id) && preventionRefs.has(e.id)).map(e => e.id);
  return {
    year, profile, evidence, sharedIds,
    level: { ...score, weightedScore, weighting: LEVEL_RULE, periodConfirmed: levelPeriod !== undefined },
    prevention,
  };
}
