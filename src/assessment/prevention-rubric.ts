// 법령 그래프의 고시·별표·서식에서 옮긴 배점과 출처다. 원문 연결은 test-prevention에서 대조한다.
// 웹에서도 같은 기준을 사용하도록 이 모듈은 파일을 읽지 않는다.
const FILE_URL = 'https://www.law.go.kr/LSW/flDownload.do?flSeq=';
const NOTICE_ID = '2100000228660';
export const PREVENTION_BASIS = {
  iri: 'act:건설업체의산업재해예방활동실적평가기준',
  title: '건설업체의 산업재해예방활동 실적 평가기준',
  notice: '고용노동부고시 제2023-45호',
  effectiveFrom: '2024-01-01',
  noticeId: NOTICE_ID,
  url: 'https://www.law.go.kr/admRulInfoP.do?admRulSeq=' + NOTICE_ID,
  guidance: 'https://portal.kosha.or.kr/business-apply-search/biz-support/safety-metrics/info',
  tables: [
    annex('별표1', '건설업체의 산업재해예방활동 실적 배점기준', 132907785, 132907789),
    annex('별표2', '건설업체의 산업재해예방활동 실적 평가기준', 132907791, 132907801),
  ],
};

export const FORM_SOURCES = [
  annex('서식1', '사업주 안전·보건활동 현황', 132907757, 132907765),
  annex('서식2', '전담 안전관리자 현황 목록', 132907767, 132907771),
  annex('서식3', '전담 보건관리자 현황 목록', 132907773, 132907777),
  annex('서식4', '본사 안전·보건 전담자 현황', 132907779, 132907783),
];

export const TOTAL_CAP = 100;
export const VISIT_MONTHS = 10;
export const CERTIFICATION = { maintained: 5, underReview: 3, applied: 0, other: 0 };
export const TRACKS = {
  required: { training: 10, visitRate: 3, hqStaff: 20 },
  exempt: { training: 15, visitRate: 3.5, hqStaff: 50 },
};

// 별표 2 제1호나목. 정규직 비율은 반올림 후 아래 구간 중 처음 해당하는 행에 적용한다.
const RATIO_TABLE = [
  { min: 70, safety: 25, health: 15, safetyOnly: 40 },
  { min: 60, safety: 20, health: 12.5, safetyOnly: 32.5 },
  { min: 50, safety: 15, health: 10, safetyOnly: 25 },
  { min: 40, safety: 10, health: 7.5, safetyOnly: 17.5 },
  { min: 0, safety: 5, health: 5, safetyOnly: 10 },
];

function annex(name: string, title: string, hwp: number, pdf: number) {
  return { iri: 'annex:실적평가-기준:' + name, title, hwpUrl: FILE_URL + hwp, pdfUrl: FILE_URL + pdf };
}

export function managerScore(role: 'safety' | 'health' | 'safetyOnly', regular: number, count: number) {
  const percent = count > 0 ? Math.round(regular * 100 / count) : null;
  const bracket = percent === null ? null : RATIO_TABLE.find(row => percent >= row.min);
  return { percent, points: bracket?.[role] ?? null, max: RATIO_TABLE[0][role] };
}

// 별표 2 제1호다목. 전담자 수와 조직은 별개로 채점하고 조직 점수는 상위 200위에만 적용한다.
export function headquartersScore(
  required: boolean, rank: number | undefined, count: number, qualified: number,
  organization: boolean, executive: boolean,
) {
  if (!required) return qualified ? 50 : count ? 20 : 0;
  if (!rank) return null;
  if (rank <= 20) {
    const high = Math.round((21 - rank) * 0.75 + 4);
    const low = Math.round((21 - rank) * 0.5 + 3);
    return (count >= high ? 15 : count >= low ? 10 : 0) + (organization && executive ? 5 : 0);
  }
  if (rank <= 200) {
    const staff = qualified < 2 ? 0 : count >= 4 ? 15 : count === 3 ? 10 : 0;
    return staff + (organization ? 5 : 0);
  }
  if (rank <= 1000) {
    const high = rank <= 500 ? 3 : 2;
    // 하위 배점은 각각 '2명이면', '1명이면'이다. 초과 인원에 유자격자가 없을 때 임의로 부여하지 않는다.
    if (count >= high) return qualified > 0 ? 20 : null;
    return count === high - 1 ? 10 : 0;
  }
  return qualified ? 20 : count ? 10 : 0;
}
