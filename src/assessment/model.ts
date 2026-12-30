import { z } from 'zod';

// 회사 하나, 실적연도 하나가 집계 단위다. 원본은 아래 목록에 한 번만 두고 각 평가표에는 ID만 연결한다.
export const yearSchema = z.number().int().min(2000).max(2099).describe('실적이 발생한 해. 접수 연도와 구분');
export const keySchema = z.string().trim().min(1).max(120).regex(/^[^\s/\\]+$/u);
const reference = z.string().trim().min(1).max(350);
const narrative = z.string().trim().min(1).max(1600);
const unique = (ids: string[]) => new Set(ids).size === ids.length;
const itemCode = z.string().regex(/^(HQ|SITE)-[A-D]\d+\.\d+$/u);
const visit = z.strictObject({
  attendees: narrative.describe('대표이사와 참석자'), meeting: narrative.describe('간담회 내용'),
  checks: narrative.describe('TBM·재발방지·아차사고 신고·비상조치 이행 확인'),
  hazards: narrative.describe('위험요인 점검'), support: narrative.describe('대표이사 지원 대책'),
  photoRef: reference.describe('refs 안의 대표이사 참여 사진 참조'),
});
const staff = z.strictObject({
  personId: keySchema.describe('사람별 고정 식별자. 실제 주민등록번호를 사용하지 않음'),
  regular: z.boolean(), dedicated: z.boolean(), qualified: z.boolean(), executive: z.boolean(),
  overQuota: z.boolean().describe('법정 선임 인원 초과분'),
  overSixMonths: z.boolean().describe('해당 연도 중 선임 또는 본사 전담 근무기간 6개월 초과 확인'),
});
export const evidenceSchema = z.strictObject({
  id: keySchema.describe('원본 증빙 식별자. 수정할 때도 유지'),
  date: z.iso.date().describe('활동일 또는 해당 연도 명부·연말 인증의 기준일'),
  siteId: keySchema.optional().describe('현장 증빙에만 지정'),
  kind: z.enum(['visit','training','safetyManager','healthManager','hqStaff','organization','certification','risk','inspection','other']),
  title: z.string().trim().min(1).max(160), detail: narrative,
  refs: z.array(reference).max(30).refine(unique, '한 자료를 두 번 첨부했습니다.').default([]),
  verified: z.boolean().default(false).describe('담당자가 원본과 실적을 대조했는지 여부. 공식 평가 결과와 구분'),
  levelItems: z.array(itemCode).max(39).refine(unique, '같은 항목에 중복 연결했습니다.').default([]),
  visit: visit.optional(), staff: staff.optional(),
  certification: z.enum(['maintained','underReview','applied','other']).optional().describe('12월 31일 기준 KOSHA-MS 상태'),
}).superRefine((e, ctx) => {
  const problem = (message: string) => ctx.addIssue({ code: 'custom', message });
  const personnel = ['safetyManager','healthManager','hqStaff'].includes(e.kind);
  if (['visit','safetyManager','healthManager'].includes(e.kind) && !e.siteId) problem('해당 현장을 지정하세요.');
  if (['hqStaff','organization','certification','training'].includes(e.kind) && e.siteId) problem('회사 단위 실적에는 현장을 지정하지 않습니다.');
  if (e.verified && !e.refs.length) problem('확인한 증빙은 원본 자료의 참조가 필요합니다.');
  if (e.visit && e.kind !== 'visit') problem('방문 기록에만 간담회 내용을 기입합니다.');
  if (e.staff && !personnel) problem('명부 항목에만 인력 정보를 기입합니다.');
  if (e.certification && e.kind !== 'certification') problem('인증 항목에만 인증 상태를 기입합니다.');
  if (e.visit && !e.refs.includes(e.visit.photoRef)) problem('간담회 사진을 원본 자료에 연결하세요.');
  if (e.verified && e.kind === 'visit' && !e.visit) problem('대표이사 현장활동의 간담회와 점검 기록이 필요합니다.');
  if (e.verified && personnel && !e.staff) problem('인정 여부를 확인할 인력 정보가 필요합니다.');
});
export const profileSchema = z.strictObject({
  eligible: z.boolean().optional().describe('전년도 시공능력평가를 받은 신청 가능 종합건설업체'),
  safetyRequired: z.boolean().optional().describe('전담 안전관리자 선임의무 현장 보유'),
  healthRequired: z.boolean().optional().describe('보건관리자 선임의무 현장 보유'),
  rank: z.number().int().positive().optional().describe('토목건축공사업 시공능력평가 순위. 상위 천 위 밖은 1001'),
  rosterComplete: z.boolean().optional().describe('현장 및 본사 평가 대상 인력과 누락 여부 확인 완료'),
});
export const reviewSchema = z.strictObject({
  item: itemCode, siteId: keySchema.optional(), points: z.number().nonnegative(),
  evidenceIds: z.array(keySchema).max(100).refine(unique, '한 근거를 중복 인용했습니다.'),
  note: narrative.describe('자체 채점 이유'),
});
export const periodSchema = z.strictObject({ from: z.iso.date(), to: z.iso.date() })
  .refine(p => p.from <= p.to, '자료 기간의 시작일과 종료일을 확인하세요.');
export const assessmentSchema = z.strictObject({
  levelPeriod: periodSchema.optional().describe('국토부 평가자료 대상 기간. 미지정 시 실적연도 안의 자료만 후보로 표시'),
  year: yearSchema, siteIds: z.array(keySchema).max(500).refine(unique, '현장 중복').default([]),
  profile: profileSchema.default({}), evidence: z.array(evidenceSchema).max(3000).default([]),
  reviews: z.array(reviewSchema).max(10000).default([]),
});
export type Evidence = z.output<typeof evidenceSchema>;
export type Profile = z.output<typeof profileSchema>;
export type Review = z.output<typeof reviewSchema>;
export type Assessment = z.output<typeof assessmentSchema>;
