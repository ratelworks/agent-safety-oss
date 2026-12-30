import type { ToolDefinition } from '../lib/types.js';
import { assessmentSchema, assessSafetyEvidence, makeAssessmentBundle, bundleSchema } from '../assessment/assessment.js';

export const assessSafetyEvidenceTool: ToolDefinition = {
  name: 'assess_safety_evidence',
  title: '공통 증빙으로 시공자 안전평가 두 종류 준비',
  description: '한 회사의 원본 증빙을 한 번 받아 국토부 시공자 본사·현장 수준평가 항목과 고용노동부 산업재해예방활동 실적평가에 연결합니다. year는 실적연도, siteIds는 수준평가 대상 현장입니다. 확인된 기록과 담당자 자체 채점을 사용하며 누락·공통 증빙·별지 작성 자료를 제공합니다. 공식 판정이나 제출은 하지 않습니다.',
  inputSchema: assessmentSchema.extend({bundle:bundleSchema.optional()}),
  annotations: { readOnlyHint: true, idempotentHint: true },
  handler(input) {
    const {bundle,...data}=input as Record<string,unknown>;
    const report = assessSafetyEvidence(data);
    const exported=bundle?makeAssessmentBundle(data,bundle):null;
    const { level, prevention } = report;
    const summary = [
      report.year + '년 실적 검토 · 공통 증빙 ' + report.sharedIds.length + '건',
      '국토부 본사 ' + level.hq.scoredCount + '개 채점, 대상 현장 ' + level.sites.length + '곳 · ' +
        (level.weightedScore === null ? '종합점수 미산정' : '자체 가중점수 ' + level.weightedScore + '점'),
      '고용노동부 산업재해예방활동 · ' + (['unknown','ineligible','unsupported'].includes(prevention.status)
        ? '산정 대상과 조건 확인 필요' : '확인된 항목 예상 ' + prevention.total + '점'),
      ...prevention.issues,
    ].join('\n');
    return { content: [{ type: 'text', text: summary }], structuredContent: exported ? {...report, bundle:{name:exported.name,base64:exported.bytes.toString('base64'),issues:exported.issues}} : report };
  },
};
