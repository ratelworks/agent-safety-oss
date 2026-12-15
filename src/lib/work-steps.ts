/**
 * work-steps.ts — 공종(ConstructionSubtask 노드)의 작업 단계와 단계별 근거 조회
 *
 * 공종 노드는 참조만 담는다(조문의 항·호·목, 별표, KOSHA Guide 조항, 관련 고시).
 * 읽을 내용은 여기서 조문 노드와 가이드 본문에서 꺼내 붙인다.
 */

import { getNode, listDocuments, listNodesByType, neighborsByEdge } from "./graph-nodes-loader.js";
import { loadSynonymGroups, matchedTerm } from "./synonyms.js";
import { getKoshaGuideBlocks, getKoshaGuideMd } from "./kosha-guides-loader.js";
import type { DclxBlock } from "./dclx.js";

// ── 상수 ────────────────────────────────────────────────────────────
const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮";
/** 호가 지정되지 않은 근거에서 항·조문 본문을 앞부분만 보여 줄 때의 최대 길이 (호·목 발췌는 자르지 않는다) */
const PARAGRAPH_MAX_CHARS = 220;
/** 한 단계·재해유형에 보여 줄 근거 수 상한 (자주 쓰이는 순으로 정렬돼 있다) */
const MAX_BASIS_PER_HAZARD = 6;
/** 공종 이름 매칭 점수 */
const SCORE_EXACT = 100;
const SCORE_CONTAINS = 60;
const SCORE_TOKEN = 20;
/** 매칭에 쓰지 않는 흔한 낱말 */
const GENERIC_TOKENS: ReadonlySet<string> = new Set(["작업", "공사", "시공", "설치", "해체", "조립"]);
/** 공종을 고를 때는 흔한 말이지만, 공종 안에서는 단계를 가르는 말 ("거푸집 해체" → 거푸집 동바리 해체 단계) */
const STEP_ACTION_TOKENS: ReadonlySet<string> = new Set(["시공", "설치", "해체", "조립"]);
/** 두 번째 공종을 찾을 때 작업명을 낱말로 나누는 구분자 */
const SECOND_WORK_WORD_SPLIT = /[\s.,()·]+/;
/** 공종 이름 뒤에 붙여 공종임을 밝히는 말 ("철골작업", "도장공사") */
const SECOND_WORK_SUFFIXES: readonly string[] = ["작업", "공사"];
/** 공종 이름 낱말 뒤에 붙어도 같은 낱말로 보는 조사·어미 ("도장을", "도장하는") */
const SECOND_WORK_ENDINGS: ReadonlySet<string> = new Set(["을", "를", "이", "가", "은", "는", "과", "와", "도", "하는", "하기", "하고", "할", "한", "중"]);
/** 공종 이름 낱말 바로 뒤에 오면 그 낱말이 작업을 가리킨다고 보는 동작어 ("콘크리트 타설", "도장 작업") */
const SECOND_WORK_ACTIONS: ReadonlySet<string> = new Set([...GENERIC_TOKENS, "타설", "보수", "교체", "제거", "작업중", "공사중"]);
/** 단계 이름을 낱말로 나누는 구분자 — "지브·카운터웨이트 조립"·"마스트 설치·상승(텔레스코핑)" */
/** 앞 낱말을 작업 대상이 아니라 자리로 만드는 말 — "철골 보 위에서 데크플레이트 설치" 의 보는 단계가 아니라 작업 자리 */
const PLACE_WORDS = new Set(["위", "위에서", "위의", "아래", "아래에서", "밑", "밑에서", "옆", "옆에서", "상부", "상부에서", "하부", "하부에서"]);
const STEP_WORD_SPLIT = /[\s·()\-+/,]+/;
/** 공종 하나에 보여 줄 관련 문서 수 상한 */
const MAX_RELATED_DOCUMENTS = 8;

const CONTROL_LEVEL_KO: Record<string, string> = {
  elimination: "제거",
  substitution: "대체",
  engineering: "공학적 대책",
  administrative: "관리적 대책",
  ppe: "보호구",
};

interface BasisRef {
  article?: string;
  paragraph?: number;
  /** 호 번호 (조문·별표 공통). 근거가 호 둘을 함께 들면 배열 */
  item?: number | number[];
  /** 목 (가·나·다…) */
  subitem?: string;
  annex?: string;
  guide?: string;
  /** 가이드 조항 번호("7.1.1") 또는 부록("부록 3") */
  section?: string;
  /** 조항 안의 세부 위치 — "(1)(가)", 부록의 "표 3", 점검표 항목 번호("14") */
  clause?: string;
  /** 위치를 정한 방식 — "text-match": 원천에 위치(항·조항)가 없거나 찾지 못해 대책 문장을 법령·가이드 원문에서 찾아 정함 */
  locatedBy?: string;
  controlLevel?: string;
}
interface StepHazard {
  hazardLabel: string;
  hazard?: string;
  basis: BasisRef[];
  /** 위험요인과 그 대책 */
  risks?: { statement: string; priority?: string; measures: { measure: string; controlLevel?: string; variant?: string; basis?: BasisRef }[] }[];
}
interface WorkStep {
  name: string;
  /** 원문 근거로 확인한 단계 대체 이름 — 그 단계의 부재·장비 부품·작업을 부르는 말 (근거는 노드 _meta.stepAltLabelEvidence) */
  altLabels: string[];
  hazards: StepHazard[];
}
interface Work {
  /** 공종 노드 IRI */
  iri: string;
  name: string;
  group: string;
  activity?: string;
  /** 원문 근거로 확인한 대체 이름 (노드 altLabel — 근거는 _meta.altLabelEvidence) */
  altLabels: string[];
  /** 관련 고시(법령 노드)와 그 조문 */
  references: string[];
  /** 연결 종류별로 그 연결을 정한 방식 (노드 _meta.linkBasis) */
  linkBasis: Record<string, string>;
  steps: WorkStep[];
}
interface SubtaskNode {
  "@id": string;
  title: string;
  altLabel?: string[];
  workGroup: string;
  broader?: string;
  references?: string[];
  _meta?: { linkBasis?: Record<string, string> };
  steps: { stepName: string; altLabel?: string[]; stepHazards: RawStepHazard[] }[];
}
/** 공종 노드에 적힌 그대로의 근거 참조 — 필드 이름이 문맥의 주소 접두어와 겹치지 않게 돼 있다 */
interface RawBasisRef {
  basisArticle?: string;
  basisAnnex?: string;
  basisGuide?: string;
  guideSection?: string;
  guideClause?: string;
  basisLocatedBy?: string;
  paragraph?: number;
  item?: number | number[];
  subitem?: string;
  controlLevel?: string;
}
interface RawStepHazard {
  hazardLabel: string;
  hasHazard?: string;
  basis?: RawBasisRef[];
  risks?: { statement: string; priority?: string; measures?: { measure: string; controlLevel?: string; variant?: string; basis?: RawBasisRef }[] }[];
}

function toBasisRef(b: RawBasisRef): BasisRef {
  const { basisArticle, basisAnnex, basisGuide, guideSection, guideClause, basisLocatedBy, ...rest } = b;
  return {
    ...rest,
    ...(basisArticle ? { article: basisArticle } : {}),
    ...(basisAnnex ? { annex: basisAnnex } : {}),
    ...(basisGuide ? { guide: basisGuide } : {}),
    ...(guideSection ? { section: guideSection } : {}),
    ...(guideClause ? { clause: guideClause } : {}),
    ...(basisLocatedBy ? { locatedBy: basisLocatedBy } : {}),
  };
}

function toStepHazard(h: RawStepHazard): StepHazard {
  return {
    hazardLabel: h.hazardLabel,
    ...(h.hasHazard ? { hazard: h.hasHazard } : {}),
    basis: (h.basis ?? []).map(toBasisRef),
    risks: (h.risks ?? []).map((r) => ({
      statement: r.statement,
      ...(r.priority ? { priority: r.priority } : {}),
      measures: (r.measures ?? []).map((m) => ({
        measure: m.measure,
        ...(m.controlLevel ? { controlLevel: m.controlLevel } : {}),
        ...(m.variant ? { variant: m.variant } : {}),
        ...(m.basis ? { basis: toBasisRef(m.basis) } : {}),
      })),
    })),
  };
}

export interface ResolvedBasis {
  kind: "law" | "kosha_guide";
  ref: string;
  title: string;
  /** 조문이면 해당 항 본문(발췌), 가이드면 해당 조항 제목 */
  text?: string;
  controlLevel?: string;
  legalWeight: "mandatory" | "recommended";
  /** "text-match" — 원천에 위치가 없거나 조항 표기로 찾지 못해, 대책 문장을 법령·가이드 원문에서 찾아 위치를 정했다 */
  locatedBy?: string;
  /** 가이드 근거면 그 조항·부록이 시작하는 원본 PDF 쪽 (공단 포털 원본 기준) */
  page?: number;
}
/**
 * 연결을 정한 방식 (노드 _meta.linkBasis)
 *   source    원천 자료에 그대로 있는 연결
 *   mapped    이름 대응표로 이은 연결
 *   editorial 내용을 읽고 정한 연결 — 현장 검토 전
 *   derived   다른 연결에서 끌어낸 연결 (예: 유해요인의 조문 ← 공종 대책의 근거)
 */
export const LINK_BASIS_LABEL: Record<string, string> = {
  source: "원천 자료에 있는 연결",
  mapped: "이름 대응표로 이은 연결",
  editorial: "내용을 읽고 정한 연결 (현장 검토 전)",
  derived: "다른 연결에서 끌어낸 연결",
};

export interface RelatedNotice {
  /** 고시 이름 */
  law: string;
  /** 이 공종과 고시를 이은 방식 — LINK_BASIS_LABEL 참조 */
  linkBasis?: string;
  /** 공종·단계 이름과 제목이 맞는 조문. 맞는 조문이 없으면 빈 배열(고시 전체를 살핀다) */
  articles: { ref: string; title: string }[];
  legalWeight: "recommended";
}
export interface RelatedDocument {
  docId: string;
  title: string;
  cycle?: string;
  /** 이 문서를 작성하는 때 (문서 노드에 적힌 조건) — 해당하는지는 현장에서 확인한다 */
  when?: string;
}
export interface ResolvedWorkSteps {
  /** 공종 노드 IRI */
  iri: string;
  group: string;
  work: string;
  activity?: string;
  /** 이 공사를 다루는 표준안전 작업지침(권고 기준) */
  relatedNotices?: RelatedNotice[];
  /** 연결된 작업과 관련된 문서 — 작성 조건(when)에 해당할 때만 필요하다 */
  relatedDocuments?: RelatedDocument[];
  /** 공종 이름이 아니라 동의어 사전의 낱말이나 원문 근거가 있는 대체 이름으로 찾았을 때 그 말 */
  matchedBySynonym?: string[];
  /** 단계 대체 이름(부재·장비 부품·작업을 부르는 말)으로 찾았을 때 그 단계 이름 */
  matchedStep?: string;
  /** 이름·대체 이름·단계 이름이 아니라 질문 낱말 일부가 이름에 든 것만으로 고른 공종 — 맞는지 확인이 필요하다 */
  weakMatch?: boolean;
  /** weakMatch 일 때 같은 점수로 맞은 다른 공종 — 있으면 하나로 정할 근거가 없다 */
  tiedWith?: string[];
  /** 연결 종류별로 그 연결을 정한 방식 (예: 상위 작업 = 내용을 읽고 정함) — 값의 뜻은 linkBasisLegend */
  linkBasis?: Record<string, string>;
  linkBasisLegend?: Record<string, string>;
  /** 이 공종 자료에서 이어지지 않은 것 — 없다고 확인된 것이 아니라 연결이 없는 것이다 */
  gaps?: string[];
  steps: {
    name: string;
    /** 이 단계를 부르는 다른 말(부재·장비 부품·작업) — 원문 근거가 있는 것 */
    altLabels?: string[];
    hazards: {
      hazardLabel: string;
      hazard?: string;
      /** 위험요인(어떤 상황에서 무슨 재해가 나는가)과 대책. priority 는 중요도 표시(★·★★) */
      risks: ResolvedRisk[];
      basis: ResolvedBasis[];
      omittedBasis?: number;
    }[];
  }[];
}
export interface ResolvedRisk {
  statement: string;
  priority?: string;
  measures: { measure: string; controlLevel?: string; variant?: string; basisRef?: string; basisLocatedBy?: string; basisPage?: number }[];
}

/** 공종 ↔ 고시(장·절·조문) 연결은 모두 내용을 읽고 정한 것이다 */
const NOTICE_LINK_BASIS = "editorial";

let worksCache: Work[] | null = null;

/** 그래프의 공종 노드를 읽는다 (한 번 읽고 재사용) */
async function loadWorks(): Promise<Work[]> {
  if (worksCache) return worksCache;
  const nodes = (await listNodesByType("ConstructionSubtask")) as unknown as SubtaskNode[];
  worksCache = nodes
    .map((n) => ({
      iri: n["@id"],
      name: n.title,
      group: n.workGroup,
      ...(n.broader ? { activity: n.broader } : {}),
      altLabels: n.altLabel ?? [],
      references: n.references ?? [],
      linkBasis: n._meta?.linkBasis ?? {},
      steps: (n.steps ?? []).map((st) => ({ name: st.stepName, altLabels: st.altLabel ?? [], hazards: (st.stepHazards ?? []).map(toStepHazard) })),
    }))
    .sort((a, b) => a.iri.localeCompare(b.iri));
  return worksCache;
}

function normalize(s: string): string {
  return s.replace(/[\s·()\-+/]/g, "").toLowerCase();
}

/** 영문 대체 이름은 낱말 단위로만 맞춘다 — "E/V"·"RCD" 같은 짧은 말이 다른 낱말 속에서 맞지 않게 */
function asciiTermIn(query: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*");
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}($|[^A-Za-z0-9])`, "i").test(query);
}

/**
 * 질문 낱말들이 공종 이름을 빈틈없이 덮는가 — "현장타설 콘크리트 말뚝" 의 "현장타설"·"말뚝" 이 "현장타설말뚝" 을 덮는다.
 * 이름이 질문에 통째로 들어 있지 않아도(사이에 다른 낱말) 이름 전체를 말한 것으로 본다.
 */
function tokensCoverName(name: string, tokens: string[]): boolean {
  if (name.length < 2) return false;
  const covered = new Array<boolean>(name.length).fill(false);
  for (const t of tokens) {
    const n = normalize(t);
    if (n.length < 2) continue;
    for (let i = name.indexOf(n); i >= 0; i = name.indexOf(n, i + 1)) covered.fill(true, i, i + n.length);
  }
  return covered.every(Boolean);
}

/** 대체 이름이 질문에 맞으면 점수, 아니면 0 — 이름과 같은 규칙(같으면 완전 일치, 들어 있으면 길이만큼 가산) */
function altLabelScore(query: string, q: string, alt: string): number {
  const a = normalize(alt);
  if (a.length < 2) return 0;
  if (a === q) return SCORE_EXACT;
  const contained = /^[\x00-\x7F]+$/.test(alt) ? asciiTermIn(query, alt) : q.includes(a);
  return contained ? SCORE_CONTAINS + a.length : 0;
}

/** 작업명으로 공종을 찾는다. 가장 잘 맞는 하나와, 같은 점수대의 다른 후보 이름을 돌려준다. */
export async function findWork(query: string): Promise<{ work: Work; others: string[]; matchedBy?: string[]; matchedStep?: string; weak?: boolean; tiedWith?: string[] } | null> {
  const q = normalize(query);
  if (!q) return null;
  const tokens = query.split(/[\s.,()·]+/).filter((t) => t.length >= 2 && !GENERIC_TOKENS.has(t));
  const scored: { work: Work; score: number; alt?: string; step?: string }[] = [];
  const works = await loadWorks();
  // 질문을 품은 단계 이름이 몇 공종에 있는가 — "해체"·"자재반입" 처럼 여러 공종의 단계에 들어 있는 말로는 공종을 정하지 않는다
  const worksWithStepContaining = works.filter((w) => w.steps.some((st) => normalize(st.name).includes(q))).length;
  for (const w of works) {
    const name = normalize(w.name);
    const bare = normalize(w.name.replace(/작업$|공사$/, ""));
    // 괄호 속 부연을 뺀 이름 — "벽체 거푸집(유로폼)" 은 "벽체 거푸집" 으로도 불린다
    const unparen = normalize(w.name.replace(/\(.*?\)/g, "").replace(/작업$|공사$/, ""));
    let score = 0;
    if (name === q || bare === q || unparen === q) score = SCORE_EXACT;
    else if (bare.length >= 2 && q.includes(bare)) score = SCORE_CONTAINS + bare.length;
    else if (unparen.length >= 2 && unparen !== bare && q.includes(unparen)) score = SCORE_CONTAINS + unparen.length;
    else if (q.length >= 2 && name.includes(q)) score = SCORE_CONTAINS;
    // 이름이 질문 낱말 여럿에 나뉘어 들어 있으면 이름 전체가 들어 있는 것과 같게 본다
    else if (tokensCoverName(bare, tokens)) score = SCORE_CONTAINS + bare.length;
    else score = tokens.filter((t) => name.includes(normalize(t))).length * SCORE_TOKEN;
    // 원문 근거가 있는 대체 이름이 이름보다 잘 맞으면 그 점수를 쓴다
    let alt: string | undefined;
    for (const a of w.altLabels) {
      const s = altLabelScore(query, q, a);
      if (s > score) {
        score = s;
        alt = a;
      }
    }
    // 단계 대체 이름("지브" → 타워크레인의 지브·카운터웨이트 조립 단계) — 공종과 함께 그 단계를 짚는다
    let step: string | undefined;
    for (const st of w.steps) {
      // 질문이 단계 이름 그대로면("이동식 전기기계기구" → 가설전기작업의 이동식 전기 기계기구 단계) 그 공종·단계
      if (normalize(st.name) === q && worksWithStepContaining === 1 && SCORE_EXACT - 1 > score) {
        score = SCORE_EXACT - 1;
        alt = undefined;
        step = st.name;
      }
      for (const a of st.altLabels) {
        const s = altLabelScore(query, q, a);
        if (s > score) {
          score = s;
          alt = a;
          step = st.name;
        }
      }
    }
    if (score >= SCORE_TOKEN) scored.push({ work: w, score, ...(alt ? { alt } : {}), ...(step ? { step } : {}) });
  }
  if (scored.length === 0) return findWorkBySynonym(query);
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  // 이름·대체 이름·단계 이름이 아니라 질문 낱말 몇 개가 이름에 든 것만으로 고른 공종 — 근거가 약하다
  const weak = top.score < SCORE_CONTAINS && !top.alt && !top.step;
  const tiedWith = scored.slice(1).filter((x) => x.score === top.score).map((x) => x.work.name);
  return {
    work: top.work,
    others: scored.slice(1, 6).map((x) => x.work.name),
    ...(top.alt ? { matchedBy: [top.alt] } : {}),
    ...(top.step ? { matchedStep: top.step } : {}),
    ...(weak ? { weak: true } : {}),
    ...(tiedWith.length > 0 ? { tiedWith } : {}),
  };
}

/**
 * 공종 이름으로 못 찾았을 때 동의어 사전으로 찾는다.
 * 사전의 묶음이 공종을 가리키면("항타기" → 기초파일작업) 그 공종을 돌려주고, 어떤 낱말로 찾았는지 matchedBy 에 적는다.
 * 사전에 없는 말은 추측하지 않는다.
 */
async function findWorkBySynonym(query: string): Promise<{ work: Work; others: string[]; matchedBy: string[] } | null> {
  const works = await loadWorks();
  const hits = new Map<string, string[]>();
  for (const group of await loadSynonymGroups()) {
    const term = matchedTerm(query, group);
    if (!term) continue;
    for (const iri of group.expandsTo) {
      if (!iri.startsWith("subtask:")) continue;
      hits.set(iri, [...(hits.get(iri) ?? []), term]);
    }
  }
  // 여러 묶음이 가리킨 공종부터, 같으면 묶음에 먼저 적힌 공종부터
  const order = [...hits.keys()];
  const ranked = works
    .filter((w) => hits.has(w.iri))
    .sort((a, b) => (hits.get(b.iri)?.length ?? 0) - (hits.get(a.iri)?.length ?? 0) || order.indexOf(a.iri) - order.indexOf(b.iri));
  if (ranked.length === 0) return null;
  return { work: ranked[0], others: ranked.slice(1, 6).map((w) => w.name), matchedBy: hits.get(ranked[0].iri) ?? [] };
}

/** 본문 구간에서 "N. …" 호(그리고 "가. …" 목)만 꺼낸다. 찾지 못하면 undefined. */
function extractItem(scope: string, item: number, subitem?: string): string | undefined {
  const start = scope.search(new RegExp(`^\\s*${item}\\.\\s`, "m"));
  if (start < 0) return undefined;
  // 앞 공백을 걷어 낸 뒤 다음 호를 찾는다 — 걷지 않으면 들여쓴 현재 호가 "다음 호"로 잡힌다
  let text = scope.slice(start).trimStart();
  const next = text.slice(1).search(new RegExp(`^\\s*${item + 1}\\.\\s`, "m"));
  if (next >= 0) text = text.slice(0, next + 1);
  if (subitem) {
    const subStart = text.search(new RegExp(`^\\s*${subitem}\\.\\s`, "m"));
    if (subStart >= 0) {
      let sub = text.slice(subStart).trimStart();
      const subNext = sub.slice(1).search(/^\s*[가-하]\.\s/m);
      if (subNext >= 0) sub = sub.slice(0, subNext + 1);
      // 목만 떼면 무엇에 대한 항목인지 알 수 없다 — 호의 머리 문장("다음 각 목의 … 사용해서는 아니 된다")을 앞에 붙인다
      // 머리 문장 = 첫 목이 시작하기 전까지 (앞선 다른 목은 넣지 않는다)
      const firstSub = text.search(/^\s*[가-하]\.\s/m);
      const lead = text.slice(0, firstSub >= 0 ? firstSub : subStart).trim();
      // 머리 문장은 줄이지 않는다 — 단서("다만, …")와 예외가 머리 문장에 들어 있다
      text = lead ? `${lead} — ${sub.trim()}` : sub;
    }
  }
  return text;
}

/** 조문 본문에서 n번째 항 구간(자르지 않은 원문)을 돌려준다. */
function paragraphScope(description: string, paragraph?: number): string {
  const body = description.replace(/\*\*[^*]*\*\*/g, "").trim();
  if (paragraph && paragraph <= CIRCLED.length) {
    const start = body.indexOf(CIRCLED[paragraph - 1]);
    if (start >= 0) {
      const rest = body.slice(start);
      const nextIdx = paragraph < CIRCLED.length ? rest.indexOf(CIRCLED[paragraph], 1) : -1;
      return nextIdx > 0 ? rest.slice(0, nextIdx) : rest;
    }
  }
  return body;
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PARAGRAPH_MAX_CHARS ? `${flat.slice(0, PARAGRAPH_MAX_CHARS)}…` : flat;
}

/** 부록 표기 줄 — "<부록 3>"·"〈부록 3〉"(또는 "※ 본 서식은 … <부록 3>") */
function appendixMarker(n: string): RegExp {
  return new RegExp(`^(?:[-\\s※]*본 서식은.*)?\\s*[<〈]부록\\s*${n}[>〉]\\s*$`);
}

/** 조항 번호로 시작하는 제목 — "5. 1 일반사항"·"5.5선단슈"처럼 번호 사이 공백·제목과의 붙음을 허용 */
function sectionPattern(section: string): RegExp {
  const pattern = section.split(".").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\.\\s*");
  return new RegExp(`^\\s*(?:#+\\s*)?${pattern}\\.?(?!\\s*\\.?\\s*\\d)\\s*([^\\s\\d][^\\n]{0,60})`);
}

/** 목차 줄("5.1 조립 강주 작업순서 ·····") */
const TOC_LINE = /···|‥|…|\.{4,}/;

/**
 * 가이드 원본(.dclx)의 제목·문단 요소에서 조항·부록이 시작하는 자리를 찾는다 — 제목 글과 원본 쪽 번호.
 * 표 안 글(목차 표 등)은 요소에 들지 않는다.
 */
function locateSection(blocks: DclxBlock[], section: string): { text: string; page?: number } | undefined {
  const app = section.match(/^부록\s*(\d+)$/);
  if (app) {
    const marker = appendixMarker(app[1]);
    const at = blocks.findIndex((b) => b.text.split("\n").some((l) => marker.test(l.trim())));
    if (at < 0) return undefined;
    const title = blocks.slice(at + 1).map((b) => b.text.split("\n")[0].trim()).find((l) => l && !l.startsWith("<"));
    return title ? { text: `${section} ${title.slice(0, 60)}`, page: blocks[at].page } : undefined;
  }
  // 제목 요소를 먼저 찾는다 — 본문 앞의 참고문헌 목록("5) Safety working …", "5. 가설공사 표준시방서(…, 2006)")이
  // 같은 번호로 시작해도 조항 제목으로 잡지 않게. 제목 요소에 없을 때만 문단·목록에서 찾는다.
  const rx = sectionPattern(section);
  for (const pass of [(b: DclxBlock) => b.type === "heading", (b: DclxBlock) => b.type !== "heading"]) {
    for (const b of blocks.filter(pass)) {
      for (const line of b.text.split("\n")) {
        if (TOC_LINE.test(line)) continue;
        const m = line.match(rx);
        if (m) return { text: `${section} ${m[1].trim()}`, page: b.page };
      }
    }
  }
  return undefined;
}

/** 세부 위치 표기 — 숫자만이면 점검표 항목 번호 */
function clauseLabel(clause: string): string {
  return /^\d+$/.test(clause) ? `${clause}번 항목` : clause;
}

async function resolveBasis(b: BasisRef): Promise<ResolvedBasis | null> {
  const controlLevel = b.controlLevel ? CONTROL_LEVEL_KO[b.controlLevel] : undefined;
  if (b.article) {
    const node = (await getNode(b.article)) as { title?: string; description?: string; penalizedBy?: string | string[] } | undefined;
    if (!node) return null;
    const num = b.article.split(":").pop() ?? "";
    const m = num.match(/^(\d+)(?:의(\d+))?$/);
    const articleLabel = m ? `제${m[1]}조${m[2] ? `의${m[2]}` : ""}` : num;
    const scope = paragraphScope(node.description ?? "", b.paragraph);
    // 호·목이 지정돼 있으면 그 부분만, 아니면 항(또는 조문 앞부분)을 보여 준다. 호를 둘 이상 들면 각각을 잇는다
    const items = b.item === undefined ? [] : Array.isArray(b.item) ? b.item : [b.item];
    const itemParts = items.map((i) => extractItem(scope, i, items.length === 1 ? b.subitem : undefined)).filter((t): t is string => Boolean(t));
    const itemText = itemParts.length ? itemParts.join(" / ") : undefined;
    const detail = `${b.paragraph ? ` 제${b.paragraph}항` : ""}${items.length ? ` ${items.map((i) => `제${i}호`).join("·")}` : ""}${b.subitem ? ` ${b.subitem}목` : ""}`;
    return {
      kind: "law",
      ref: `산업안전보건기준에 관한 규칙 ${articleLabel}${detail}`,
      title: node.title ?? "",
      // 호·목으로 좁힌 발췌는 자르지 않는다 (법령 문장을 길이로 자르면 조건·예외가 빠진다).
      // 호가 지정되지 않아 항·조문 전체를 보여 줄 때만 앞부분으로 줄이고, 줄였다는 표시(…)를 남긴다.
      text: itemText ? itemText.replace(/\s+/g, " ").trim() : clip(scope),
      controlLevel,
      legalWeight: "mandatory",
      ...(b.locatedBy ? { locatedBy: b.locatedBy } : {}),
    };
  }
  if (b.annex) {
    const node = (await getNode(b.annex)) as { title?: string } | undefined;
    if (!node) return null;
    const label = b.annex.split(":").pop() ?? "";
    return {
      kind: "law",
      ref: `산업안전보건기준에 관한 규칙 ${label.replace(/^별표(\d+)/, "별표 $1").replace(/-(\d+)호$/, " 제$1호")}${b.item ? ` 제${b.item}호` : ""}`,
      // 별표 노드 제목이 "별표 4 제10호 — 건물 등의 해체작업" 꼴이면 번호 부분은 ref 에 이미 있다
      title: (node.title ?? "").replace(/^별표\s*\d+(?:\s*제\d+호)?\s*[—-]\s*/, ""),
      controlLevel,
      legalWeight: "mandatory",
    };
  }
  if (b.guide) {
    const guideNo = b.guide.split("/").pop() ?? "";
    const md = await getKoshaGuideMd(guideNo);
    if (!md) return null;
    // 조항·부록 위치는 원본(.dclx)의 제목·문단 요소에서 찾는다 — 제목 글과 원본 쪽 번호
    const blocks = b.section ? await getKoshaGuideBlocks(guideNo) : null;
    const located = b.section && blocks ? locateSection(blocks, b.section) : undefined;
    return {
      kind: "kosha_guide",
      ref: `KOSHA Guide ${guideNo}${b.section ? ` ${b.section}` : ""}${b.clause ? ` ${clauseLabel(b.clause)}` : ""}`,
      title: md.title,
      text: located?.text,
      ...(located?.page ? { page: located.page } : {}),
      ...(b.locatedBy ? { locatedBy: b.locatedBy } : {}),
      controlLevel,
      legalWeight: "recommended",
    };
  }
  return null;
}

/**
 * 공종과 관련된 고시(표준안전 작업지침)와 그 조문을 고시별로 묶는다.
 *   - 공종 노드의 references (고시 법령 노드, 제목이 공종 이름과 맞는 조문)
 *   - 이 공종을 다룬다고 연결된 고시의 장·절(appliesTo) 에 속한 조문
 */
async function findRelatedNotices(work: Work): Promise<RelatedNotice[]> {
  const byAct = new Map<string, RelatedNotice>();
  const seen = new Set<string>();
  const articleIris: string[] = work.references.filter((iri) => iri.startsWith("art:"));
  for (const iri of work.references) {
    if (!iri.startsWith("act:")) continue;
    const act = (await getNode(iri)) as { legislationIdentifier?: string } | undefined;
    if (act) byAct.set(iri, { law: act.legislationIdentifier ?? iri, articles: [], legalWeight: "recommended", linkBasis: NOTICE_LINK_BASIS });
  }
  for (const chapterIri of await neighborsByEdge(work.iri, "appliesTo", "in")) {
    if (!chapterIri.startsWith("chapter:")) continue;
    const chapter = (await getNode(chapterIri)) as unknown as { hasArticle?: string[] } | undefined;
    articleIris.push(...(chapter?.hasArticle ?? []));
  }
  for (const iri of articleIris) {
    if (seen.has(iri)) continue;
    seen.add(iri);
    const node = (await getNode(iri)) as
      | { title?: string; partOf?: string; legislationIdentifier?: string; articleNumber?: string }
      | undefined;
    if (!node?.partOf) continue;
    let notice = byAct.get(node.partOf);
    if (!notice) {
      notice = { law: node.legislationIdentifier ?? node.partOf, articles: [], legalWeight: "recommended", linkBasis: NOTICE_LINK_BASIS };
      byAct.set(node.partOf, notice);
    }
    const num = node.articleNumber ?? "";
    notice.articles.push({
      ref: `${node.legislationIdentifier ?? notice.law} 제${num.replace("의", "조의")}${num.includes("의") ? "" : "조"}`,
      title: node.title ?? "",
    });
  }
  // 조문 번호 순
  const articleNo = (ref: string): number => Number(ref.match(/제(\d+)조/)?.[1] ?? 0);
  for (const n of byAct.values()) n.articles.sort((a, b) => articleNo(a.ref) - articleNo(b.ref));
  return [...byAct.values()];
}

/** 연결된 작업과 관련된 문서(가이드 제외). 작성 조건을 함께 돌려준다 — 조건 확인 없이 의무로 단정하지 않는다 */
async function findRelatedDocuments(activity: string | undefined): Promise<RelatedDocument[]> {
  if (!activity) return [];
  const docs = await listDocuments();
  const out: RelatedDocument[] = [];
  for (const d of docs) {
    const node = d as unknown as { "@id": string; docId?: string; title?: string; cycle?: string; trigger?: string; appliesToActivities?: string[] };
    if (node["@id"].startsWith("doc:kosha_guide")) continue;
    if (!(node.appliesToActivities ?? []).includes(activity)) continue;
    out.push({
      docId: node.docId ?? node["@id"],
      title: node.title ?? "",
      ...(node.cycle ? { cycle: node.cycle } : {}),
      ...(node.trigger ? { when: node.trigger } : {}),
    });
    if (out.length >= MAX_RELATED_DOCUMENTS) break;
  }
  return out;
}

/**
 * 이 공종 자료에서 이어지지 않은 것을 글로 적는다.
 * 빈 곳을 조용히 넘기면 "해당 없음"으로 읽히므로, 연결이 없다는 사실을 그대로 알린다.
 */
function collectGaps(work: Work, steps: ResolvedWorkSteps["steps"], notices: RelatedNotice[]): string[] {
  const gaps: string[] = [];
  if (!work.activity) {
    gaps.push("상위 작업과 이어지지 않았다 — 작업별 문서·유해요인 자료는 이 공종에 붙지 않는다.");
  }
  const unlinked = new Map<string, number>();
  let measures = 0;
  let noBasis = 0;
  for (const st of steps) {
    for (const h of st.hazards) {
      if (!h.hazard) unlinked.set(h.hazardLabel, (unlinked.get(h.hazardLabel) ?? 0) + h.risks.length);
      for (const r of h.risks) {
        for (const m of r.measures) {
          measures += 1;
          if (!m.basisRef) noBasis += 1;
        }
      }
    }
  }
  if (unlinked.size > 0) {
    const labels = [...unlinked.entries()].map(([label, n]) => `${label}(위험요인 ${n}건)`).join(", ");
    gaps.push(`유해요인 분류와 이어지지 않은 재해유형: ${labels} — 유해요인으로 대책을 찾을 때 이 부분은 나오지 않는다.`);
  }
  if (noBasis > 0) {
    gaps.push(`감소대책 ${measures}건 중 ${noBasis}건은 근거 조문·지침이 붙어 있지 않다.`);
  }
  if (notices.length === 0) {
    gaps.push("이 공종과 이어진 표준안전 작업지침(고시)이 없다.");
  } else {
    const empty = notices.filter((n) => n.articles.length === 0);
    if (empty.length > 0) {
      gaps.push(`${empty.map((n) => n.law).join(", ")}: 고시는 이어졌으나 이 공종을 다루는 조문은 짚지 못했다 — 고시 전체를 살펴야 한다.`);
    }
  }
  return gaps;
}

/** 작업명에 맞는 공종의 단계별 재해유형과 근거를 읽을 수 있는 형태로 돌려준다. */
export async function getWorkSteps(
  query: string,
): Promise<{ result: ResolvedWorkSteps; otherCandidates: string[] } | null> {
  const found = await findWork(query);
  if (!found) return null;
  const steps: ResolvedWorkSteps["steps"] = [];
  for (const s of found.work.steps) {
    const hazards: ResolvedWorkSteps["steps"][number]["hazards"] = [];
    for (const h of s.hazards) {
      const resolved: ResolvedBasis[] = [];
      for (const b of h.basis.slice(0, MAX_BASIS_PER_HAZARD)) {
        const r = await resolveBasis(b);
        if (r) resolved.push(r);
      }
      const omitted = h.basis.length - Math.min(h.basis.length, MAX_BASIS_PER_HAZARD);
      const risks: ResolvedRisk[] = [];
      for (const r of h.risks ?? []) {
        const measures: ResolvedRisk["measures"] = [];
        for (const m of r.measures) {
          const rb = m.basis ? await resolveBasis(m.basis) : null;
          measures.push({
            measure: m.measure,
            ...(m.controlLevel ? { controlLevel: CONTROL_LEVEL_KO[m.controlLevel] ?? m.controlLevel } : {}),
            ...(m.variant ? { variant: m.variant } : {}),
            ...(rb ? { basisRef: rb.ref } : {}),
            ...(rb?.locatedBy ? { basisLocatedBy: rb.locatedBy } : {}),
            ...(rb?.page ? { basisPage: rb.page } : {}),
          });
        }
        risks.push({ statement: r.statement, ...(r.priority ? { priority: r.priority } : {}), measures });
      }
      hazards.push({
        hazardLabel: h.hazardLabel,
        ...(h.hazard ? { hazard: h.hazard } : {}),
        risks,
        basis: resolved,
        ...(omitted > 0 ? { omittedBasis: omitted } : {}),
      });
    }
    steps.push({ name: s.name, ...(s.altLabels.length > 0 ? { altLabels: s.altLabels } : {}), hazards });
  }
  const relatedNotices = await findRelatedNotices(found.work);
  const relatedDocuments = await findRelatedDocuments(found.work.activity);
  const gaps = collectGaps(found.work, steps, relatedNotices);
  return {
    result: {
      iri: found.work.iri,
      group: found.work.group,
      work: found.work.name,
      activity: found.work.activity,
      ...(found.matchedBy ? { matchedBySynonym: found.matchedBy } : {}),
      ...(found.matchedStep ? { matchedStep: found.matchedStep } : {}),
      ...(found.weak ? { weakMatch: true } : {}),
      ...(found.weak && found.tiedWith ? { tiedWith: found.tiedWith } : {}),
      ...(relatedNotices.length > 0 ? { relatedNotices } : {}),
      ...(relatedDocuments.length > 0 ? { relatedDocuments } : {}),
      ...(Object.keys(found.work.linkBasis).length > 0 ? { linkBasis: found.work.linkBasis, linkBasisLegend: LINK_BASIS_LABEL } : {}),
      ...(gaps.length > 0 ? { gaps } : {}),
      steps,
    },
    otherCandidates: found.others,
  };
}

export function stepWordsOf(stepName: string): string[] {
  return stepName.split(STEP_WORD_SPLIT).map(normalize).filter(Boolean);
}

/**
 * 단계 이름에 이 낱말이 낱말로 들어 있는가 — 낱말 속 일부("앵커볼트" 의 볼트)로는 맞지 않는다.
 * 단계 낱말의 앞부분이 맞거나(앵커 → 앵커볼트), 질문 낱말에 조사가 붙은 것("기둥을" → 기둥)은 맞는다.
 */
export function stepNameHasWord(stepName: string, word: string): boolean {
  const t = normalize(word);
  if (t.length < 2) return false;
  return stepWordsOf(stepName).some((w) => t === w || w.startsWith(t) || (w.length >= 2 && t.startsWith(w)));
}

/**
 * 질문이 가리키는 단계 이름들. 단계 대체 이름으로 공종을 찾았으면 그 단계, 아니면 질문에 단계 대체 이름이 들어 있거나
 * 공종 이름이 아닌 질문 낱말이 단계 이름에 들어 있는 단계("타워크레인 지브 조립" → 지브·카운터웨이트 조립).
 * 그런 말이 없으면 해체·설치·조립·시공으로 단계를 가른다("거푸집 해체" → 거푸집 동바리 해체).
 * 공종 이름 낱말 사이에 낀 말은 이름의 일부로 보고 단계를 고르는 데 쓰지 않는다.
 * 짚을 단계가 없으면 빈 배열 — 공종 전체를 본다.
 */
export function pickFocusSteps(query: string, ws: Pick<ResolvedWorkSteps, "work" | "matchedStep" | "steps">): string[] {
  const q = normalize(query);
  const workName = normalize(ws.work);
  const words = query.split(/[\s.,()·]+/).map(normalize);
  // 공종 이름 낱말 사이에 낀 말은 이름의 일부다 ("현장타설 콘크리트 말뚝" 의 "콘크리트" 는 단계가 아니라 말뚝 종류)
  const bareName = normalize(ws.work.replace(/작업$|공사$/, ""));
  // 공종 이름 속 말 — 이름에 든 낱말, 또는 이름에 조사가 붙은 낱말("타워크레인으로").
  // "작업"·"공사" 같은 흔한 말은 치지 않는다 — "철골 기둥을 세우는 작업" 의 끝 "작업" 이 가운데 낱말을 이름 속 말로 만들지 않게
  const isNameWord = (w: string) => w.length >= 2 && !GENERIC_TOKENS.has(w) && (workName.includes(w) || (bareName.length >= 2 && w.startsWith(bareName)));
  const inName = words.map((w, i) => (isNameWord(w) ? i : -1)).filter((i) => i >= 0);
  const [first, last] = [inName[0] ?? -1, inName.at(-1) ?? -1];
  const outsideName = (t: string, i: number) => !GENERIC_TOKENS.has(t) && !isNameWord(t) && !(i > first && i < last);
  // 바로 뒤에 "위에서"·"아래" 같은 말이 붙은 낱말은 작업 자리다 — 다른 단계가 걸리면 그 낱말로는 단계를 고르지 않는다
  const isPlace = (i: number) => PLACE_WORDS.has(words[i + 1] ?? "");
  const pick = (skipPlace: boolean): string[] => {
    const usable = (t: string, i: number) => outsideName(t, i) && !(skipPlace && isPlace(i));
    const tokens = words.filter((t, i) => t.length >= 2 && usable(t, i));
    // 한 글자 낱말("보 설치" 의 보)은 단계 이름의 낱말과 똑같을 때만 짚는다
    const singles = words.filter((t, i) => t.length === 1 && usable(t, i));
    return ws.steps
      .filter(
        (s) =>
          s.name === ws.matchedStep ||
          (s.altLabels ?? []).some((a) => normalize(a).length >= 2 && q.includes(normalize(a))) ||
          tokens.some((t) => stepNameHasWord(s.name, t)) ||
          singles.some((t) => stepWordsOf(s.name).includes(t)),
      )
      .map((s) => s.name);
  };
  const withoutPlace = pick(true);
  const picked = withoutPlace.length > 0 ? withoutPlace : pick(false);
  // 해체·설치·조립·시공 — 단계를 가르는 동작
  const actions = query
    .split(/[\s.,()·]+/)
    .map(normalize)
    .filter((t) => STEP_ACTION_TOKENS.has(t));
  const withAction = (names: string[]) => names.filter((n) => actions.some((t) => normalize(n).includes(t)));
  // 여러 단계에 든 말("거푸집 동바리 해체" 의 동바리)로 여러 단계가 걸리면 동작으로 좁힌다
  if (picked.length > 1 && withAction(picked).length > 0) return withAction(picked);
  if (picked.length > 0) return picked;
  // 더 구체적인 말이 없으면 동작으로 단계를 가른다 ("거푸집 해체" → 거푸집 동바리 해체)
  return withAction(ws.steps.map((s) => s.name));
}

/** 공종 이름이 질문에 온전히 들어 있는 자리 — 이름(뒤 "작업·공사" 를 뗀 것)·괄호를 뗀 이름·대체 이름 가운데 처음 맞는 것 */
function nameSpanIn(q: string, names: string[]): [number, number] | null {
  for (const n of names) {
    const k = normalize(n);
    if (k.length < 2) continue;
    const i = q.indexOf(k);
    if (i >= 0) return [i, i + k.length];
  }
  return null;
}

/**
 * 질문에 이름이 온전히 든 두 번째 공종 — "외부 강관비계 위에서 외벽 도장" 의 도장작업, "터파기 굴착 … 흙막이 지보공" 의 굴착작업.
 * 첫 공종이 맞은 자리와 겹치거나 첫 공종 이름 속에 든 이름("벽체 거푸집" 의 거푸집)은 두 번째 공종이 아니다. 없으면 null.
 */
export async function findSecondNamedWork(
  query: string,
  first: Pick<ResolvedWorkSteps, "work" | "matchedBySynonym"> & { steps?: { name: string }[] },
  candidates: string[],
): Promise<{ result: ResolvedWorkSteps; otherCandidates: string[] } | null> {
  const q = normalize(query);
  const bare = (n: string) => n.replace(/작업$|공사$/, "");
  const firstName = normalize(first.work);
  // 첫 공종이 맞은 자리 — 이름이 통째로 들어 있으면 그 자리, 낱말 사이에 나뉘어 들어 있으면("현장타설 콘크리트 말뚝") 첫 조각부터 끝 조각까지
  const pieces = query.split(/[\s.,()·]+/).map(normalize).filter((w) => w.length >= 2 && !GENERIC_TOKENS.has(w) && firstName.includes(w));
  const firstSpan =
    nameSpanIn(q, [bare(first.work), bare(first.work.replace(/\(.*?\)/g, "")), ...(first.matchedBySynonym ?? [])]) ??
    (pieces.length >= 2 ? ([q.indexOf(pieces[0]), q.lastIndexOf(pieces.at(-1)!) + pieces.at(-1)!.length] as [number, number]) : null);
  const qWords = query.split(SECOND_WORK_WORD_SPLIT).map(normalize).filter(Boolean);
  const firstStepNames = (first.steps ?? []).map((st) => normalize(st.name));
  for (const c of candidates) {
    const span = nameSpanIn(q, [bare(c), bare(c.replace(/\(.*?\)/g, ""))]);
    if (!span) continue;
    const name = normalize(bare(c.replace(/\(.*?\)/g, "")));
    if (firstName.includes(name)) continue;
    if (firstSpan && span[0] < firstSpan[1] && firstSpan[0] < span[1]) continue;
    // 첫 공종의 단계가 이미 그 작업을 담고 있으면("수직구작업" 의 수직구 굴착 단계) 두 번째 공종이 아니다
    if (firstStepNames.some((st) => st.includes(name))) continue;
    // 작업명의 낱말로 들어 있고(조사·"하는" 등이 붙어도), 그 낱말이 동작 앞이나 끝에 있어야 한다 —
    // "철근 다발 인양" 의 철근처럼 다른 작업의 대상물인 말은 공종이 아니다
    // "철골작업"·"철골작업과"처럼 이름에 "작업·공사"를 붙여 쓴 낱말 — 다른 작업의 대상물이 아니라 공종을 가리킨다
    const namedAsWork = (w: string): boolean => {
      if (!w.startsWith(name)) return false;
      const rest = w.slice(name.length);
      const suffix = SECOND_WORK_SUFFIXES.find((x) => rest.startsWith(x));
      return suffix !== undefined && (rest === suffix || SECOND_WORK_ENDINGS.has(rest.slice(suffix.length)));
    };
    const at = qWords.findIndex((w) => w === name || namedAsWork(w) || (w.startsWith(name) && SECOND_WORK_ENDINGS.has(w.slice(name.length))));
    if (at < 0) continue;
    const next = qWords[at + 1];
    const endsVerb = qWords[at] !== name && !qWords[at].endsWith("작업") && !qWords[at].endsWith("공사");
    // 공종으로 적은 낱말이면 뒤에 무엇이 와도("철골작업 및 타워크레인") 두 번째 공종이다
    if (!(next === undefined || endsVerb || namedAsWork(qWords[at]) || SECOND_WORK_ACTIONS.has(next))) continue;
    const second = await getWorkSteps(c);
    if (second && second.result.work === c && second.result.work !== first.work) return second;
  }
  return null;
}

/** 공종 전체 (대공종별) */
export async function listWorks(): Promise<{ group: string; works: { iri: string; name: string; activity?: string; steps: string[] }[] }[]> {
  const byGroup = new Map<string, { iri: string; name: string; activity?: string; steps: string[] }[]>();
  for (const w of await loadWorks()) {
    const list = byGroup.get(w.group) ?? [];
    list.push({ iri: w.iri, name: w.name, ...(w.activity ? { activity: w.activity } : {}), steps: w.steps.map((st) => st.name) });
    byGroup.set(w.group, list);
  }
  return [...byGroup.entries()].map(([group, works]) => ({ group, works }));
}
