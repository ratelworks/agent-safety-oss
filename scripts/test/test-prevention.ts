import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluatePrevention } from '../../src/assessment/prevention.js';
import {
  FORM_SOURCES, PREVENTION_BASIS, headquartersScore, managerScore, TRACKS, VISIT_MONTHS,
} from '../../src/assessment/prevention-rubric.js';
import { assessmentSchema, type Evidence, type Profile } from '../../src/assessment/model.js';

const YEAR = 2026;
const BASE: Profile = { eligible: true, safetyRequired: true, healthRequired: false, rank: 1001, rosterComplete: true };
const EXEMPT: Profile = { eligible: true, safetyRequired: false, rosterComplete: true };
const ROOT = new URL('../../src/ontology/graph/nodes/', import.meta.url);
const activity = (kind: Evidence['kind'], id: string, date = '2026-12-31'): Evidence => ({
  kind, id, date, verified: true, title: '실적', detail: '원본 확인', refs: ['원본-' + id], levelItems: [],
});
const visit = (month: number, siteId = '동쪽', id = '방문-' + month): Evidence => ({
  ...activity('visit', id, `2026-${String(month).padStart(2, '0')}-01`), siteId,
  visit: {
    attendees: '대표이사, 소장', meeting: '추락 예방', checks: '이행 확인', hazards: '개구부',
    support: '덮개 구입', photoRef: '원본-' + id,
  },
});
const person = (
  kind: 'safetyManager' | 'healthManager' | 'hqStaff', id: string, flags: Partial<NonNullable<Evidence['staff']>> = {},
): Evidence => ({
  ...activity(kind, id), ...(kind === 'hqStaff' ? {} : { siteId: '서쪽' }),
  staff: {
    personId: id, qualified: true, regular: true, executive: false, overQuota: false,
    overSixMonths: true, dedicated: true, ...flags,
  },
});
const cert = (certification: NonNullable<Evidence['certification']>): Evidence => ({
  ...activity('certification', certification), certification,
});
const training = activity('training', '교육');
const months = Array.from({ length: 12 }, (_, i) => visit(i + 1));
const safety = person('safetyManager', '안전');
const health = person('healthManager', '보건');
const hq = person('hqStaff', '본사');
const check = (profile: Profile, rows: Evidence[]) => evaluatePrevention(YEAR, profile, rows);
const points = (profile: Profile, rows: Evidence[], code: string) =>
  check(profile, rows).items.find(i => i.code === code)?.points;
const read = (name: string) => JSON.parse(readFileSync(new URL(name + '.jsonld', ROOT), 'utf8'));

// 노드의 개정·서식 교체가 있으면 기준판과 연결 주소를 함께 갱신한다.
const act = read('acts/' + PREVENTION_BASIS.iri.split(':')[1]);
assert.equal(act['@id'], PREVENTION_BASIS.iri);
assert.equal(act.legislationIdentifier, PREVENTION_BASIS.title);
assert.equal(act.legislationDate, PREVENTION_BASIS.effectiveFrom);
assert.equal(act._meta.행정규칙일련번호, PREVENTION_BASIS.noticeId);
assert.equal(act._meta.발령번호, PREVENTION_BASIS.notice);
for (const source of [...PREVENTION_BASIS.tables, ...FORM_SOURCES]) {
  const node = read('annexes/' + source.iri.split(':').slice(1).join('-'));
  assert.equal(node['@id'], source.iri);
  assert.ok(act.hasAnnex.includes(source.iri));
  assert.equal(node.verificationStatus, 'verified');
  assert.equal(node.partOf, act['@id']);
  assert.equal(node._meta.admRulId, PREVENTION_BASIS.noticeId);
  assert.ok(node.title.endsWith(source.title));
  assert.equal(node._meta.pdfDownloadUrl, source.pdfUrl);
  assert.equal(node._meta.hwpDownloadUrl, source.hwpUrl);
}
const table = read('annexes/실적평가-기준-별표2').description as string;
for (const track of Object.values(TRACKS)) {
  assert.ok(table.includes(`회당 ${track.visitRate}점, 월 최대 1회 인정`));
  assert.ok(table.includes(`평가기간 내 ${VISIT_MONTHS}회 이상 참여 시 만점`));
}

// 같은 달 타 현장, 전년도, 미검증 자료, 사진 누락, 10개월 상한. 방문 순서는 입력 순서와 무관하다.
const yearRows = [
  ...months, { ...visit(1, '서쪽', '다른방문'), date: '2026-01-02' },
  { ...visit(2, '서쪽', '전년도'), date: '2025-02-01' }, training, activity('training', '재이수'),
  safety, hq, cert('maintained'),
];
assert.equal(assessmentSchema.safeParse({ year: YEAR, evidence: yearRows }).success, true);
const full = check(BASE, yearRows);
assert.equal(full.status, 'estimated');
assert.equal(full.total, 100);
assert.equal(full.rawTotal, 105);
assert.equal(full.evaluationYear, 2027);
assert.equal(full.submissionDeadline, '2027-02-28');
assert.equal(evaluatePrevention(2027, BASE, []).submissionDeadline, '2028-02-29');
assert.equal(full.forms[0].count, 10);
assert.deepEqual(full.forms[0].evidenceIds, months.slice(0, 10).map(row => row.id));
assert.deepEqual(full.forms[0], check(BASE, [...yearRows].reverse()).forms[0]);
assert.deepEqual(full.forms.map(f => f.applicable), [true, true, false, true]);
assert.ok(full.forms.every(f => f.draft && f.header.signature === null));
assert.equal(full.excluded.length, 4);
assert.equal(points(BASE, [visit(1), visit(1, '서쪽', '추가')], 'visit'), 3);
assert.equal(points(EXEMPT, [visit(1), visit(2), visit(3)], 'visit'), 10.5);
assert.equal(points(BASE, [visit(1), visit(1)], 'visit'), 0);
assert.equal(points(BASE, [
  { ...visit(1), verified: false }, { ...visit(2), visit: undefined }, { ...visit(3), refs: ['사진누락'] },
], 'visit'), 0);
assert.equal(points(BASE, [{ ...training, refs: [] }], 'training'), 0);
assert.equal(points(BASE, [training, activity('training', '추가')], 'training'), 10);
assert.equal(points(EXEMPT, [training], 'training'), 15);

// 비율 반올림, 모든 배점 경계, 초과 선임 중 정규직만 포함, 선임 6개월 이하 제외.
for (const [n, a, b, c] of [[39, 5, 5, 10], [40, 10, 7.5, 17.5], [50, 15, 10, 25], [60, 20, 12.5, 32.5], [70, 25, 15, 40]]) {
  assert.equal(managerScore('safety', n, 100).points, a);
  assert.equal(managerScore('health', n, 100).points, b);
  assert.equal(managerScore('safetyOnly', n, 100).points, c);
}
assert.equal(managerScore('safetyOnly', 139, 200).points, 40);
assert.equal(managerScore('safetyOnly', 694, 1000).points, 32.5);
const mixed = check({ ...BASE, healthRequired: true }, [
  safety, { ...safety, siteId: '다른현장', id: '이동' }, health,
  person('safetyManager', '초과정규', { overQuota: true }),
  person('safetyManager', '기간제', { regular: false }),
  person('safetyManager', '초과기간제', { overQuota: true, regular: false }),
  person('safetyManager', '단기', { overSixMonths: false }),
  person('safetyManager', '겸직', { dedicated: false }),
]);
assert.equal(mixed.total, 35);
assert.equal(mixed.forms[1].count, 3);
assert.equal(mixed.forms[1].regularCount, 2);
assert.equal(mixed.forms[1].evidenceIds.length, 4);
assert.equal(mixed.forms[2].count, 1);
assert.equal(mixed.excluded.length, 3);
assert.equal(points(BASE, [], 'safetyManager'), null);
assert.equal(points(BASE, [safety, { ...person('safetyManager', '미검증'), verified: false }], 'safetyManager'), null);
assert.equal(points({ ...BASE, rosterComplete: false }, [safety], 'safetyManager'), null);
assert.equal(points({ ...BASE, healthRequired: undefined }, [safety], 'managers'), null);
assert.equal(points(BASE, [safety, person('safetyManager', '다른기록', { personId: '안전', regular: false })], 'safetyManager'), null);
assert.equal(check(BASE, [safety, person('hqStaff', '중복', { personId: '안전' })]).total, 0);
const shortTerm = person('safetyManager', '잠시선임', { personId: '본사', overSixMonths: false });
assert.equal(check(BASE, [safety, hq, shortTerm]).total, 60);
assert.equal(check(BASE, [shortTerm, hq, safety]).total, 60);

// 본사 순위 경계와 반올림. 전담 조직과 전담 임원은 별도로 확인한다.
for (const [rank, n, q, expected] of [
  [1, 19, 0, 20], [1, 18, 0, 15], [1, 12, 0, 5], [20, 5, 0, 20], [20, 4, 0, 15],
  [21, 4, 2, 20], [200, 3, 2, 15], [200, 4, 1, 5], [201, 3, 1, 20], [500, 2, 0, 10],
  [501, 2, 1, 20], [1000, 1, 1, 10], [1001, 1, 1, 20], [1001, 1, 0, 10],
]) {
  assert.equal(headquartersScore(true, rank, n, q, true, true), expected);
}
assert.equal(headquartersScore(true, 500, 3, 0, false, false), null);
assert.equal(points({ ...BASE, rank: undefined }, [hq], 'hqStaff'), null);
const org = activity('organization', '조직도');
assert.equal(points({ ...BASE, rank: 20 }, [hq, org, person('hqStaff', '임원', { executive: true })], 'hqStaff'), 5);
assert.equal(points({ ...BASE, rank: 20 }, [hq, org, person('hqStaff', '일반')], 'hqStaff'), 0);
assert.equal(points({ ...BASE, rank: 21 }, [hq, org], 'hqStaff'), 0);
assert.equal(points({ ...BASE, rank: 21 }, [hq, org, person('hqStaff', '일반')], 'hqStaff'), 5);
assert.equal(points(EXEMPT, [person('hqStaff', '직원', { qualified: false })], 'hqStaff'), 20);
assert.equal(points(EXEMPT, [person('hqStaff', '단기', { overSixMonths: false }), person('hqStaff', '기간제', { regular: false })], 'hqStaff'), 0);
assert.equal(check(EXEMPT, yearRows).rawTotal, 105);
assert.deepEqual(check(EXEMPT, yearRows).forms.map(f => f.applicable), [true, false, false, true]);
assert.equal(points(EXEMPT, [safety], 'safetyManager'), undefined);

// 연말 인증, 고시 시행 전과 자격 미확인 때의 오산정 방지.
assert.equal(points(BASE, [cert('underReview')], 'certification'), 3);
assert.equal(points(BASE, [cert('applied')], 'certification'), 0);
assert.equal(points(BASE, [{ ...cert('maintained'), date: '2026-12-30' }], 'certification'), 0);
assert.equal(points(BASE, [cert('maintained'), cert('underReview')], 'certification'), null);
assert.equal(check({}, yearRows).status, 'unknown');
assert.equal(check({ ...BASE, eligible: false }, yearRows).status, 'ineligible');
assert.equal(check({ ...BASE, eligible: false }, yearRows).total, 0);
assert.equal(evaluatePrevention(2023, BASE, [{ ...training, date: '2023-10-15' }]).status, 'unsupported');
assert.deepEqual(evaluatePrevention(2023, BASE, []).forms, []);
assert.equal(check({ ...BASE, rosterComplete: false }, yearRows).status, 'partial');
assert.equal(check({ ...BASE, rosterComplete: false }, yearRows).total, 45);
console.log('산업재해예방활동 실적평가 배점·명부·연도·증빙·별지 대조 통과');
