import type { Evidence, Profile } from './model.js';
import {
  CERTIFICATION, FORM_SOURCES, PREVENTION_BASIS, TOTAL_CAP, TRACKS, VISIT_MONTHS,
  headquartersScore, managerScore,
} from './prevention-rubric.js';

const STAFF_TYPES = ['safetyManager', 'healthManager', 'hqStaff'] as const;
const CHECK_VISIT = ['attendees', 'meeting', 'checks', 'hazards', 'support', 'photoRef'] as const;
const STAFF_ATTACHMENTS = ['선임보고서 사본', '근로계약서'];
const FORM_ATTACHMENTS = [
  ['현장별 결과보고서', '사업주 간담회 사진', '현장 안전·보건활동 이행 확인 자료'],
  STAFF_ATTACHMENTS, STAFF_ATTACHMENTS,
  ['본사 조직도 및 업무분장표', '해당 자격증 사본', '건설기술인 경력증명서'],
];
type StaffKind = typeof STAFF_TYPES[number];
type Person = { staff: NonNullable<Evidence['staff']>; kind: StaffKind; records: Evidence[] };
type Score = {
  code: string; label: string; max: number; points: number | null;
  evidenceIds: string[]; basis: string; detail: string;
};
type Exclusion = { evidenceId: string; reason: string };

function ids(rows: Evidence[]) {
  return rows.map(row => row.id);
}

// 제8조·제9조. 인력의 해당 연도 선임·근무 기간은 검증된 개인별 합산 사실을 사용한다.
// 현장 이동으로 명부가 여러 줄이어도 사람별로 한 번만 계산한다.
function roster(rows: Evidence[], incomplete: Set<StaffKind>, excluded: Exclusion[]) {
  const people = new Map<string, Person>();
  const assigned = new Map<string, StaffKind>();
  const conflicts = new Set<string>();
  const result: Record<StaffKind, Person[]> = { safetyManager: [], healthManager: [], hqStaff: [] };
  for (const e of rows) {
    if (!STAFF_TYPES.some(kind => e.kind === kind)) continue;
    const kind = e.kind as StaffKind;
    const s = e.staff;
    if (!s?.personId || (kind !== 'hqStaff' && !e.siteId)) {
      incomplete.add(kind);
      excluded.push({ evidenceId: e.id, reason: '인력 정보 또는 선임 현장 미확인' });
      continue;
    }
    // 서로 다른 두 전담 직무에서 동시에 연 6개월을 초과했다면 기간 확인 전까지 둘 다 보류한다.
    if (s.dedicated && s.overSixMonths) {
      const role = assigned.get(s.personId);
      if (role && role !== kind) {
        conflicts.add(role + ':' + s.personId);
        conflicts.add(kind + ':' + s.personId);
      }
      assigned.set(s.personId, kind);
    }
    const key = kind + ':' + s.personId;
    const previous = people.get(key);
    if (!previous) {
      people.set(key, { kind, staff: s, records: [e] });
      continue;
    }
    const prev = previous.staff;
    if (s.dedicated !== prev.dedicated || s.regular !== prev.regular
      || s.overSixMonths !== prev.overSixMonths || (kind === 'hqStaff'
        ? s.qualified !== prev.qualified || s.executive !== prev.executive
        : s.overQuota !== prev.overQuota && !s.regular)) {
      conflicts.add(key);
    }
    previous.records.push(e);
  }
  for (const [key, person] of people) {
    const { staff: s, kind } = person;
    if (conflicts.has(key)) incomplete.add(kind);
    const reason = conflicts.has(key) ? '같은 사람의 연간 명부에 상충하는 내용이 있습니다.'
      : !s.dedicated ? '전담 아님'
      : !s.overSixMonths ? '평가기간 중 6개월 초과 요건 미충족'
      : kind === 'hqStaff' && !s.regular ? '본사 정규직 아님'
      : kind !== 'hqStaff' && s.overQuota && !s.regular ? '의무 인원 초과 비정규직' : null;
    if (reason) {
      for (const e of person.records) excluded.push({ evidenceId: e.id, reason });
    } else {
      result[kind].push(person);
    }
  }
  return result;
}

function formsFor(
  year: number, profile: Profile, visits: Evidence[], people: ReturnType<typeof roster>,
  org: Evidence[], incomplete: Set<StaffKind>,
) {
  const active = profile.eligible ?? null;
  const applies = (required?: boolean) => required === false || active === false ? false
    : required === true ? active : null;
  const field = applies(profile.safetyRequired);
  const health = field === false || profile.healthRequired === false ? false
    : field === true ? applies(profile.healthRequired) : null;
  const applicability = [active, field, health, active];
  const h=profile.header ?? {};
  const header = {
    company:h['사업장명']??null, corporateNumber:h['법인등록번호']??null, businessNumber:h['사업자등록번호']??null, representative:h['대표자']??null,
    insuranceNumber:h['사업장관리번호']??null, address:h['주소']??null, rank: profile.rank && profile.rank <= 1000 ? profile.rank : null,
    author:h['작성자 소속과 성명']??null, phone:h['작성자 전화번호']??null, signedOn:h['작성일']??null, signature: null,
  };
  const site = (e:Evidence)=>({ siteName:e.fields?.['현장명']??null, siteInsuranceNumber:e.fields?.['사업개시번호']??null, contractAmountWithVat:e.fields?.['공사금액(VAT 포함)']??null });
  const yn=(e:Evidence,k:string)=>e.fields?.[k]?e.fields[k]==='이행':null;
  const visitsRows = visits.map((e, i) => ({
    sequence: i + 1, evidenceIds: [e.id], ...site(e), siteId: e.siteId, date: e.date,
    time:e.fields?.['방문 시각']??null, address:e.fields?.['소재지']??null, summary: e.title, ...e.visit,
    tbmImplemented:yn(e,'작업 전 안전회의'), recurrencePreventionImplemented:yn(e,'재발방지대책'), nearMissReportingImplemented:yn(e,'아차사고 신고제도'),
    emergencyPlanImplemented:yn(e,'비상조치계획'), inspectionAttendees:e.fields?.['점검 참석자']??null,
  }));
  return FORM_SOURCES.map((source, i) => {
    const kind = STAFF_TYPES[i - 1];
    const applicable = applicability[i];
    const members = applicable === false ? [] : people[kind] ?? [];
    const rows = applicable === false ? [] : i === 0 ? visitsRows : members.map(({ staff, records }, n) => {
      const f=records[0].fields ?? {};
      const base = {
        sequence: n + 1, evidenceIds: ids(records), personId: staff.personId,
        name:f['성명']??null, regular: staff.regular, workingDays: f['근무일수']??null,
      };
      if (kind === 'hqStaff') return {
        ...base, birthDate:f['생년월일']??null, position:f['직급']??null, departmentStart:f['부서 발령일']??null,
        qualified: staff.qualified, qualification:f['자격명']??null, executive: staff.executive,
      };
      return {
        ...base, gender:f['성별']??null,
        appointments: records.map(e => ({
          ...site(e), siteId: e.siteId, evidenceId: e.id, appointedOn:e.fields?.['선임일']??null, endedOn:e.fields?.['종료일']??null, workingDays:e.fields?.['근무일수']??null,
        })),
      };
    });
    const organizationIds = kind === 'hqStaff' && applicable !== false ? ids(org) : [];
    return {
      ...source, number: i + 1, year, draft: true, applicable, header: { ...header },
      attachments: [...FORM_ATTACHMENTS[i]], rows, count: rows.length,
      evidenceIds: [...rows.flatMap(row => row.evidenceIds), ...organizationIds],
      ...(i === 0 ? {} : {
        rosterConfirmed: profile.rosterComplete === true && !incomplete.has(kind),
        regularCount: members.filter(p => p.staff.regular).length,
      }),
      ...(kind === 'hqStaff' ? {
        qualifiedCount: members.filter(p => p.staff.qualified).length,
        organization: organizationIds.length && members.length >= 2 ? true : null, departmentName:org[0]?.fields?.['부서명']??null,
      } : {}),
    };
  });
}

/** 회사 한 곳의 한 해 실적만 집계한다. total은 확인된 항목의 자체 추정치이며 공단 확정점수가 아니다. */
export function evaluatePrevention(year: number, profile: Profile, evidence: Evidence[]) {
  const items: Score[] = [];
  const issues: string[] = [];
  const excluded: Exclusion[] = [];
  const incomplete = new Set<StaffKind>();
  const required = profile.safetyRequired;
  const rule = required === undefined ? null : required ? TRACKS.required : TRACKS.exempt;
  const supported = year >= Number(PREVENTION_BASIS.effectiveFrom.slice(0, 4));
  const eligible = profile.eligible;
  const canScore = supported && eligible === true && rule !== null;
  if (!supported) issues.push('해당 실적연도는 동봉 고시 시행 전입니다. 당시 기준을 확인하세요.');
  if (eligible === false) issues.push('신청 대상이 아닌 것으로 입력됐습니다.');
  if (eligible === undefined) issues.push('해당 실적연도에 시공능력평가를 받은 종합건설업체인지 확인하세요.');
  if (!rule) issues.push('전담 안전관리자 선임 의무 현장을 보유했는지 확인하세요.');

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const e of evidence) {
    if (seen.has(e.id)) duplicates.add(e.id);
    seen.add(e.id);
  }
  const checked = evidence.filter(e => {
    if (['risk', 'inspection', 'other'].includes(e.kind)) return false;
    const reason = !e.date.startsWith(year + '-') ? '실적연도 외'
      : duplicates.has(e.id) ? '증빙 식별자 중복'
      : !e.verified || !e.refs.some(ref => ref.trim()) ? '원본 참조 또는 담당자 검증 누락'
      : e.kind === 'visit' && (!e.siteId || !e.visit || !e.refs.includes(e.visit.photoRef)
        || CHECK_VISIT.some(key => !e.visit?.[key]?.trim())) ? '현장·간담회·사진·이행확인·위험점검 또는 지원대책 누락'
      : e.kind === 'certification' && (e.date !== year + '-12-31' || !e.certification) ? '연말 인증 상태 미확인'
      : null;
    if (!reason) return true;
    excluded.push({ evidenceId: e.id, reason });
    if (reason !== '실적연도 외' && STAFF_TYPES.some(kind => kind === e.kind)) incomplete.add(e.kind as StaffKind);
    return false;
  }).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const entries = (kind: Evidence['kind']) => checked.filter(e => e.kind === kind);

  const training = entries('training');
  const months = new Set<string>();
  const visits = entries('visit').filter(e => {
    const month = e.date.slice(0, 7);
    if (months.has(month) || months.size >= VISIT_MONTHS) {
      excluded.push({ evidenceId: e.id, reason: months.has(month) ? '같은 달 중복 방문' : '연간 만점 횟수 초과' });
      return false;
    }
    months.add(month);
    return true;
  });
  const people = roster(checked, incomplete, excluded);
  const org = entries('organization');
  const confirmed = (kind: StaffKind) => profile.rosterComplete === true && !incomplete.has(kind);
  const add = (code: string, label: string, max: number, points: number | null, rows: Evidence[],
    basis: string, detail: string) => {
    items.push({ code, label, max, points: canScore ? points : null, evidenceIds: ids(rows), basis, detail });
  };
  if (rule) {
    const ownerBasis = '제7조, 별표 2 제1호가목';
    add('training', '사업주 안전·보건교육 이수', rule.training, training.length ? rule.training : 0,
      training, ownerBasis, '사업주 본인이 공단 지정 과정을 이수한 경우 연 1회 인정');
    add('visit', '사업주 현장 안전·보건활동 참여', rule.visitRate * VISIT_MONTHS, visits.length * rule.visitRate,
      visits, ownerBasis, `회사 전체 월 1회, 최대 ${VISIT_MONTHS}회 중 ${visits.length}회 × ${rule.visitRate}점`);
    if (!training.length) issues.push('공단의 실적평가 사업주교육 이수 내역을 확인하세요.');
    if (visits.length < VISIT_MONTHS) issues.push(`사업주 방문 증빙이 확인된 달은 ${visits.length}개월입니다. 별지 제1호 자료를 확인하세요.`);
    if (required) {
      const ratioBasis = '제8조, 별표 2 제1호나목';
      const manager = (kind: 'safetyManager' | 'healthManager', role: Parameters<typeof managerScore>[0]) => {
        const list = people[kind];
        const regular = list.filter(p => p.staff.regular).length;
        const { percent, points, max } = managerScore(role, regular, list.length);
        const label = kind === 'safetyManager' ? '전담 안전관리자' : '전담 보건관리자';
        const ok = confirmed(kind) && percent !== null;
        if (!ok) issues.push(label + ' 선임보고·근로계약서와 6개월 초과 대상자 전체 명부를 확인하세요.');
        add(kind, label + ' 정규직 비율', max, ok ? points : null, list.flatMap(p => p.records), ratioBasis,
          ok ? `정규직 ${regular}명 / 전담 ${list.length}명, 반올림 ${percent}%` : '전체 인원 미확인 또는 산정 대상 0명');
      };
      if (profile.healthRequired === undefined) {
        issues.push('보건관리자 선임 의무 현장 보유 여부에 따라 정규직 비율 배점이 달라집니다.');
        add('managers', '전담 안전·보건관리자 정규직 비율', 40, null, [], ratioBasis, '보건관리자 선임 의무 미확인');
      } else {
        manager('safetyManager', profile.healthRequired ? 'safety' : 'safetyOnly');
        if (profile.healthRequired) manager('healthManager', 'health');
      }
    }
    const hq = people.hqStaff;
    const qualified = hq.filter(p => p.staff.qualified).length;
    const organization = org.length > 0 && hq.length >= 2;
    const executive = hq.some(p => p.staff.executive);
    const hqPoints = confirmed('hqStaff')
      ? headquartersScore(!!required, profile.rank, hq.length, qualified, organization, executive) : null;
    if (!confirmed('hqStaff')) issues.push('본사 정규직 전담자 전체 명부와 재직 기간·자격을 확인하세요.');
    if (required && !profile.rank) issues.push('토목건축공사업 시공능력평가 순위를 확인하세요.');
    if (required && profile.rank && confirmed('hqStaff') && hqPoints === null) {
      issues.push('본사 인원이 하위 배점 인원보다 많고 유자격자가 없어 공단 확인이 필요합니다.');
    }
    if (required && profile.rank && profile.rank <= 200 && (!organization || (profile.rank <= 20 && !executive))) {
      issues.push('본사 전담 조직의 구성과 상위 20위 업체의 전담 임원 여부를 확인하세요.');
    }
    add('hqStaff', '본사 안전·보건 전담자', rule.hqStaff, hqPoints, [...hq.flatMap(p => p.records), ...org],
      '제3조·제9조, 별표 2 제1호다목, 별지 제4호', `정규직 전담자 ${hq.length}명, 유자격자 ${qualified}명`);
  } else {
    add('common', '공통 항목', TOTAL_CAP, null, [], '제6조, 별표 1', '선임 의무에 따른 평가표 미확정');
  }

  const cert = entries('certification');
  const conflicting = new Set(cert.map(e => e.certification)).size > 1;
  const state = cert[0]?.certification;
  if (conflicting) issues.push('12월 31일 기준 인증 상태가 서로 다릅니다.');
  add('certification', 'KOSHA-MS 인증 가점', CERTIFICATION.maintained, conflicting ? null : state ? CERTIFICATION[state] : 0,
    cert, '제10조, 별표 2 제2호가목', '12월 31일 기준 인증 유지 5점, 인증심사 진행 3점, 신청만 한 경우 0점');
  const rawTotal = items.reduce((sum, item) => sum + (item.points ?? 0), 0);
  const status = !supported ? 'unsupported' : eligible === false ? 'ineligible' : !canScore ? 'unknown'
    : items.some(item => item.points === null) ? 'partial' : 'estimated';
  return {
    year, evaluationYear: year + 1, status, basis: PREVENTION_BASIS,
    submissionDeadline: supported ? new Date(Date.UTC(year + 1, 2, 0)).toISOString().slice(0, 10) : null,
    rawTotal, total: Math.min(TOTAL_CAP, rawTotal), max: TOTAL_CAP, items, issues, excluded,
    forms: supported ? formsFor(year, profile, visits, people, org, incomplete) : [],
    notice: '확인된 실적만 합산한 자체 추정치입니다. 공단 공고와 원본 서식에 따라 빈칸·첨부·서명을 확인한 후 제출하세요.',
  };
}
