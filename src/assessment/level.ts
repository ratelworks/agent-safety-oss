import { REQUIREMENTS } from './requirements.js';
import { LEVEL_EDITION, LEVEL_ITEMS } from "./level-rubric.js";
import type { Evidence, Review } from "./model.js";

export { LEVEL_ITEMS };

type Criterion = (typeof LEVEL_ITEMS)[number];
type Entry = { criterion: Criterion; candidates: Map<string, boolean>; review?: Review };
const BY_CODE = new Map<string, Criterion>(LEVEL_ITEMS.map(item => [item.code, item]));
const SECTIONS = ["A", "B", "C", "D"] as const;

function createSheet(scope: Criterion["scope"]) {
  const entries = new Map<string, Entry>();
  for (const criterion of LEVEL_ITEMS) {
    if (criterion.scope === scope) entries.set(criterion.code, { criterion, candidates: new Map() });
  }
  return entries;
}

type Proofs = Map<string,string|undefined>;
function covered(entry:Entry, ids:string[], proofs:Proofs){
  return REQUIREMENTS.filter(r=>r.code===entry.criterion.code && ids.some(id=>entry.candidates.get(id) && proofs.get(id)===r.id));
}
function summarize(entries: Map<string, Entry>, proofs:Proofs) {
  const items = Array.from(entries.values(), ({ criterion, candidates, review }) => ({
    ...criterion,
    requirements: REQUIREMENTS.filter(r=>r.code===criterion.code).map(r=>({
      ...r, confirmedIds:[...candidates.keys()].filter(id=>candidates.get(id) && proofs.get(id)===r.id),
    })),
    evidenceIds: [...candidates.keys()],
    verifiedEvidenceIds: [...candidates.keys()].filter(id => candidates.get(id)),
    reviewedEvidenceIds: review ? [...review.evidenceIds] : [],
    points: review?.points ?? null,
    note: review?.note ?? null,
  }));
  const sections = SECTIONS.map(section => {
    const rows = items.filter(item => item.section === section);
    return {
      section, label: rows[0].sectionLabel,
      max: rows.reduce((sum, item) => sum + item.max, 0),
      total: rows.reduce((sum, item) => sum + (item.points ?? 0), 0),
    };
  });
  const pending = items.filter(item => item.points === null);
  return {
    items, sections,
    total: sections.reduce((sum, row) => sum + row.total, 0),
    max: sections.reduce((sum, row) => sum + row.max, 0),
    scoredCount: items.length - pending.length,
    missing: pending.filter(item => !item.evidenceIds.length).map(item => item.code),
    unscored: pending.filter(item => item.evidenceIds.length).map(item => item.code),
  };
}

// 실적 인정 기간, 실적연도와 해설서의 판본은 각각 구분한다.
export function evaluateLevel(
  year: number, siteIds: string[], evidence: Evidence[], reviews: Review[],
  period: { from: string; to: string } = { from: `${year}-01-01`, to: `${year}-12-31` },
  proofs?: Proofs,
) {
  if (period.from > period.to) throw new Error("수준평가 기간의 시작일이 종료일보다 늦습니다.");
  const hq = createSheet("HQ");
  const sites = new Map<string, Map<string, Entry>>();
  for (const siteId of siteIds) {
    if (!siteId.trim() || sites.has(siteId)) throw new Error(`비어 있거나 중복된 현장입니다. ${siteId}`);
    sites.set(siteId, createSheet("SITE"));
  }

  // 현장 원본은 본사의 지원 실적과 해당 현장 양쪽에서 참조할 수 있다.
  const excluded = new Set<string>();
  const seen = new Set<string>();
  for (const record of evidence) {
    if (seen.has(record.id)) throw new Error(`증빙 ID가 중복되었습니다. ${record.id}`);
    seen.add(record.id);
    const site = record.siteId === undefined ? undefined : sites.get(record.siteId);
    const outside = record.date < period.from || record.date > period.to;
    if (outside) excluded.add(record.id);
    const linked = new Set(record.levelItems);
    for (const item of LEVEL_ITEMS) {
      if (item.candidateKinds.includes(record.kind) && (item.scope === "HQ" || site)) linked.add(item.code);
    }
    const selected=REQUIREMENTS.find(r=>r.id===(proofs?.get(record.id) ?? record.document));
    if(selected) linked.add(selected.code);
    for (const code of linked) {
      const criterion = BY_CODE.get(code);
      if (!criterion) throw new Error(`알 수 없는 수준평가 항목입니다. ${code}`);
      if (criterion.scope === "SITE" && !record.siteId) {
        throw new Error(`${record.id}를 ${code}에 연결하려면 해당 현장이 필요합니다.`);
      }
      // 선택하지 않은 현장의 실적도 본사 항목에서는 근거로 검토할 수 있다.
      const entry = (criterion.scope === "HQ" ? hq : site)?.get(code);
      if (entry && !outside) entry.candidates.set(record.id, record.verified && (proofs ? selected?.code===code && !!proofs.get(record.id) : record.refs.length > 0));
    }
  }

  for (const review of reviews) {
    const { item, siteId, points, evidenceIds } = review;
    const entry = (siteId === undefined ? hq : sites.get(siteId))?.get(item);
    if (!entry) throw new Error(`평가 항목과 본사 또는 현장 지정이 맞지 않습니다. ${item}`);
    if (entry.review) throw new Error(`${item}의 자체 채점이 중복되었습니다.`);
    if (!Number.isFinite(points) || points < 0 || points > entry.criterion.max) {
      throw new Error(`${item}의 점수는 0점에서 ${entry.criterion.max}점 사이여야 합니다.`);
    }
    if (!review.note.trim()) throw new Error(`${item}의 자체 채점 이유를 입력하세요.`);
    if (new Set(evidenceIds).size !== evidenceIds.length) throw new Error(`${item}에서 같은 증빙을 중복 인용했습니다.`);
    if (points > 0 && !evidenceIds.length) throw new Error(`${item}의 점수에 확인된 증빙이 필요합니다.`);
    for (const id of evidenceIds) {
      if (excluded.has(id)) throw new Error(`${id}는 수준평가 기간 밖의 증빙입니다.`);
      if (!entry.candidates.has(id)) throw new Error(`${id}는 해당 본사 또는 현장의 ${item}에 연결된 증빙이 아닙니다.`);
      if (points > 0 && !entry.candidates.get(id)) throw new Error(`${id}는 원본 확인을 마치지 않은 증빙입니다.`);
    }
    if(proofs && points>covered(entry,evidenceIds,proofs).reduce((n,r)=>n+r.points,0)){
      throw new Error(item+'의 세부 증빙별 배점을 초과합니다.');
    }
    entry.review = review;
  }
  return {
    year, period: { from: period.from, to: period.to }, edition: LEVEL_EDITION,
    basis: "시공자 본사·현장 안전관리 수준평가 배점표에 따른 자기평가입니다. 담당자가 채점한 항목만 합산하며 공식 평가 점수는 별도로 확인해야 합니다.",
    hq: summarize(hq,proofs ?? new Map()),
    sites: Array.from(sites, ([siteId, entries]) => ({ siteId, ...summarize(entries,proofs ?? new Map()) })),
  };
}
