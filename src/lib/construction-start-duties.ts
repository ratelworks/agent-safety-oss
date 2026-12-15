/**
 * 공사금액·규모 → 건설공사를 시작할 때의 안전 의무(선임·계획서·기술지도·산업안전보건관리비).
 *
 * 기준값은 표(ontology/construction-start-duties.json)에서만 읽는다. 줄마다 넷 가운데 하나를 낸다.
 *   due  — 대상이다(기한을 날짜로 셀 수 있으면 날짜와 함께)
 *   none — 대상이 아니다(까닭과 함께)
 *   need — 사실이 모자라 가릴 수 없다(어느 사실인지와 함께). 「대상 아님」 이 아니다
 *   ask  — 넣은 사실만으로는 정해지지 않아 사람이 확인해야 한다(확인할 조건과 함께)
 *
 * 받은 사실을 기준값과 견줄 뿐이다. 공사금액을 어떻게 셈하는지, 건축물의 용도·층수를
 * 어떻게 가르는지는 다루지 않는다 — 넣은 값 그대로 쓴다.
 */
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const TABLE_PATH = resolve(__dirname, "..", "ontology", "construction-start-duties.json");
const DAY_MS = 86_400_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EOK = 100_000_000;
const MAN = 10_000;

export const START_DUTY_KEYS = ["safetyChief", "safetyManager", "hazardPlan", "safetyPlan", "techGuidance", "safetyCostBudget"] as const;
export const HAZARD_FACILITY_CODES = ["culture_assembly", "sales", "transport", "religious", "general_hospital", "tourist_lodging", "underground_mall", "cold_storage"] as const;
export const SMALL_PLAN_BUILDING_CODES = ["apartment", "neighborhood", "factory", "warehouse"] as const;
export const FACILITY_USE_CODES = [...HAZARD_FACILITY_CODES, ...SMALL_PLAN_BUILDING_CODES, "other"] as const;
export const SPECIAL_STRUCTURE_CODES = ["bridge", "tunnel", "dam"] as const;
export const PLAN_MACHINE_CODES = ["boring10", "pile_driver", "tower_crane"] as const;

export type StartDutyKey = (typeof START_DUTY_KEYS)[number];
export type StartDutyVerdict = "due" | "none" | "need" | "ask";
export type FacilityUse = (typeof FACILITY_USE_CODES)[number];
export type SpecialStructure = (typeof SPECIAL_STRUCTURE_CODES)[number];
export type PlanMachine = (typeof PLAN_MACHINE_CODES)[number];
export type StartFact =
  | "position"
  | "amount"
  | "civil"
  | "startDate"
  | "endDate"
  | "buildingPermit"
  | "heightM"
  | "floorAreaM2"
  | "floors"
  | "excavationDepthM"
  | "facilityUse"
  | "specialStructures"
  | "bridgeSpanM"
  | "industrialComplex";

/** 모르는 사실은 주지 않는다 — 짐작한 값을 넣으면 「대상 아님」 이 잘못 나올 수 있다 */
export interface ConstructionStartInput {
  /** prime: 발주자에게서 직접 도급받음 · sub: 하도급(관계수급인) */
  position?: "prime" | "sub";
  /** 공사금액(원) */
  amount?: number;
  /** 토목공사업에 속하는 공사인지 — 120억원·150억원 기준을 가를 때만 쓴다 */
  civil?: boolean;
  /** 착공일 YYYY-MM-DD */
  startDate?: string;
  /** 준공 예정일 YYYY-MM-DD */
  endDate?: string;
  /** 건축법 제11조의 건축허가 대상 공사인지 */
  buildingPermit?: boolean;
  /** 건축물·인공구조물의 지상높이(m). 없으면 0 */
  heightM?: number;
  /** 연면적(㎡). 건축물이 없으면 0 */
  floorAreaM2?: number;
  /** 건축물의 층수. 건축물이 없으면 0 */
  floors?: number;
  /** 굴착 깊이(m). 굴착이 없으면 0 */
  excavationDepthM?: number;
  /** 시설·건축물의 용도 */
  facilityUse?: FacilityUse;
  /** 공사에 들어 있는 다리·터널·댐. 없으면 빈 배열 */
  specialStructures?: SpecialStructure[];
  /** 다리의 최대 지간길이(m) */
  bridgeSpanM?: number;
  /** 산업단지 안의 공장 건축인지 */
  industrialComplex?: boolean;
  /** 1종·2종 시설물의 건설공사인지(유지관리 공사 제외) */
  facilityClass12?: boolean;
  /** 폭발물을 쓰고 20m 안에 시설물이 있거나 100m 안에 사육하는 가축이 있는지 */
  blastingNearby?: boolean;
  /** 10층 이상 건축물의 리모델링·해체공사 또는 수직증축형 리모델링인지 */
  remodelOrDemolition10?: boolean;
  /** 쓰는 건설기계 가운데 천공기(높이 10m 이상)·항타 및 항발기·타워크레인. 없으면 빈 배열 */
  planMachines?: PlanMachine[];
  /** 구조적 안전성을 확인받아야 하는 가설구조물을 쓰는지 */
  listedTemporaryStructures?: boolean;
  /** 육지와 연결되지 않은 섬 지역(제주특별자치도 제외)의 공사인지 */
  island?: boolean;
  /** 안전관리자 자격을 가진 사람을 선임해 그 업무만 전담하게 하는 공사인지 */
  dedicatedSafetyManager?: boolean;
}

export interface StartDutyBasis {
  /** 표의 근거 열쇠 */
  source: string;
  label: string;
  /** 이 저장소에 원문 노드가 있으면 그 주소 */
  iri?: string;
  /** 원문 노드가 없는 근거의 확인한 시행본 */
  asOf?: string;
}

export interface StartDuty {
  key: StartDutyKey;
  verdict: StartDutyVerdict;
  title: string;
  /** due 이고 착공일을 받았을 때: 늦어도 이날까지(YYYY-MM-DD) */
  dueDate?: string;
  /** 기한·제출처를 조문대로 풀어 쓴 말 */
  dueNote?: string;
  /** need 일 때: 넣으면 가릴 수 있는 사실 */
  missing: StartFact[];
  /** ask 일 때: 사람이 확인할 조건 */
  open: string[];
  reasons: string[];
  basis: StartDutyBasis[];
  /** 안전관리자: 가장 적은 인원 */
  minCount?: number;
  /** 안전관리자: 그 업무만 전담해야 하는지. 사실이 모자라 못 가리면 없다 */
  dedicated?: boolean;
  /** 안전관리계획: full(안전관리계획) · small(소규모안전관리계획) */
  plan?: "full" | "small";
}

interface TableValue {
  value: number;
  source: string;
  quote: string;
}

export interface ConstructionStartDutyTable {
  version: string;
  updatedAt: string;
  purpose: string;
  sources: Record<string, { iri?: string; label: string; asOf?: string }>;
  values: Record<string, TableValue>;
  managerCounts: Array<{ from: number; below?: number; min: number; quote: string; countQuote: string; note?: string }>;
  hazardFacilities: Array<{ code: string; label: string; quote: string }>;
  planMachines: Array<{ code: string; label: string; quote: string }>;
  smallPlanBuildings: Array<{ code: string; label: string; areaM2: number; industrialComplexAreaM2?: number; quote: string }>;
}

const TITLES: Record<StartDutyKey, string> = {
  safetyChief: "안전보건관리책임자 선임",
  safetyManager: "안전관리자 선임",
  hazardPlan: "유해위험방지계획서 제출",
  safetyPlan: "안전관리계획 수립·제출",
  techGuidance: "건설재해예방 기술지도",
  safetyCostBudget: "산업안전보건관리비 실행예산 별도 편성·사용명세서",
};

let cache: ConstructionStartDutyTable | null = null;

export async function loadConstructionStartDutyTable(): Promise<ConstructionStartDutyTable> {
  if (cache) return cache;
  cache = JSON.parse(await readFile(TABLE_PATH, "utf-8")) as ConstructionStartDutyTable;
  return cache;
}

// ── 작은 도구 ───────────────────────────────────────────────────────
/** 금액을 읽는 말로: 12000000000 → 「120억원」 */
export function amountLabel(amount: number): string {
  const eok = Math.floor(amount / EOK);
  const man = Math.floor((amount % EOK) / MAN);
  const parts = [eok > 0 ? `${eok.toLocaleString("ko-KR")}억` : "", man > 0 ? `${man.toLocaleString("ko-KR")}만` : ""].filter(Boolean);
  return parts.length > 0 && amount % MAN === 0 ? `${parts.join(" ")}원` : `${amount.toLocaleString("ko-KR")}원`;
}

function parseDate(text: string, name: string): number {
  if (!DATE_PATTERN.test(text)) throw new RangeError(`${name} 은 YYYY-MM-DD 꼴이어야 한다: ${text}`);
  const time = Date.parse(`${text}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== text) throw new RangeError(`${name} 이 달력에 없는 날이다: ${text}`);
  return time;
}

const isoDate = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** 착공 전날 */
function dayBefore(startDate: string): string {
  return isoDate(parseDate(startDate, "startDate") - DAY_MS);
}

/**
 * 착공일부터 1개월이 차는 날. 다음 달의 같은 날 전날이고, 다음 달에 그날이 없으면 그 달의 말일이다
 * (기간을 월로 정한 때의 셈 — 민법 제160조). 착공일을 첫날로 넣어 센다. 첫날을 빼고 세는 셈보다
 * 하루 일찍 1개월이 차므로, 준공 예정일이 이날보다 앞서면 어느 셈으로도 1개월에 못 미친다.
 */
function oneMonthEnd(startDate: string): string {
  const start = new Date(parseDate(startDate, "startDate"));
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();
  const day = start.getUTCDate();
  const lastDayNextMonth = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  if (day > lastDayNextMonth) return isoDate(Date.UTC(year, month + 1, lastDayNextMonth));
  return isoDate(Date.UTC(year, month + 1, day) - DAY_MS);
}

function checkNumber(value: number | undefined, name: string): void {
  if (value === undefined) return;
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} 은 0 이상의 수여야 한다: ${value}`);
}

const unique = <T>(items: T[]): T[] => [...new Set(items)];

// ── 판정 ────────────────────────────────────────────────────────────
/** 공사를 시작할 때의 안전 의무를 줄마다 가린다(표 순서대로) */
export function judgeConstructionStartDuties(table: ConstructionStartDutyTable, input: ConstructionStartInput): StartDuty[] {
  checkNumber(input.amount, "amount");
  checkNumber(input.heightM, "heightM");
  checkNumber(input.floorAreaM2, "floorAreaM2");
  checkNumber(input.floors, "floors");
  checkNumber(input.excavationDepthM, "excavationDepthM");
  checkNumber(input.bridgeSpanM, "bridgeSpanM");
  if (input.startDate !== undefined) parseDate(input.startDate, "startDate");
  if (input.endDate !== undefined) parseDate(input.endDate, "endDate");
  if (input.startDate !== undefined && input.endDate !== undefined && input.endDate < input.startDate) {
    throw new RangeError(`endDate 가 startDate 보다 앞선다: ${input.startDate} ~ ${input.endDate}`);
  }

  const v = (key: string): number => {
    const found = table.values[key];
    if (!found) throw new Error(`기준값 표에 ${key} 가 없다`);
    return found.value;
  };
  const basis = (...sources: string[]): StartDutyBasis[] =>
    sources.map((source) => {
      const found = table.sources[source];
      if (!found) throw new Error(`기준값 표에 근거 ${source} 가 없다`);
      return { source, label: found.label, ...(found.iri ? { iri: found.iri } : {}), ...(found.asOf ? { asOf: found.asOf } : {}) };
    });
  const line = (key: StartDutyKey, verdict: StartDutyVerdict, rest: Partial<StartDuty> & { basis: StartDutyBasis[] }): StartDuty => ({
    key,
    verdict,
    title: TITLES[key],
    missing: [],
    open: [],
    reasons: [],
    ...rest,
  });
  const beforeStart = input.startDate !== undefined ? { dueDate: dayBefore(input.startDate) } : {};

  const hazard = judgeHazardPlan();
  return [judgeSafetyChief(), judgeSafetyManager(), hazard, judgeSafetyPlan(), judgeTechGuidance(hazard), judgeSafetyCostBudget()];

  // 안전보건관리책임자 — 시행령 별표 2 제33호
  function judgeSafetyChief(): StartDuty {
    const sources = basis("decreeAnnex2", "decree14");
    if (input.amount === undefined) return line("safetyChief", "need", { missing: ["amount"], basis: sources });
    const min = v("safetyChief.minAmount");
    if (input.amount < min) {
      return line("safetyChief", "none", { reasons: [`공사금액 ${amountLabel(input.amount)} — 건설업은 공사금액 ${amountLabel(min)} 이상일 때 안전보건관리책임자를 둔다.`], basis: sources });
    }
    const reasons = [`공사금액 ${amountLabel(input.amount)} — 건설업 공사금액 ${amountLabel(min)} 이상이다.`];
    const overall = input.position !== "sub" && input.amount >= v("safetyOverall.minAmount");
    if (overall) {
      reasons.push(
        `${input.position === "prime" ? "" : "도급인이면, "}관계수급인 근로자가 이 현장에서 일할 때 이 사람을 안전보건총괄책임자로 지정한다(관계수급인의 공사금액을 포함한 총공사금액 ${amountLabel(v("safetyOverall.minAmount"))} 이상인 건설업).`,
      );
    }
    return line("safetyChief", "due", {
      dueNote: "선임했을 때 선임 사실과 업무 수행내용을 증명할 수 있는 서류를 갖추어 둔다. 선임 기한을 날짜로 정한 조문은 없다 — 사업장을 운영하는 동안 두어야 하는 자리다.",
      reasons,
      basis: overall ? [...sources, ...basis("act62", "decree52")] : sources,
    });
  }

  // 안전관리자 — 시행령 별표 3 제49호 · 제16조
  function judgeSafetyManager(): StartDuty {
    const sources = basis("decreeAnnex3", "decree16");
    if (input.amount === undefined) return line("safetyManager", "need", { missing: ["amount"], basis: sources });
    const min = v("safetyManager.minAmount");
    const minSub = v("safetyManager.minAmountSub");
    if (input.amount < min) {
      return line("safetyManager", "none", { reasons: [`공사금액 ${amountLabel(input.amount)} — 건설업은 공사금액 ${amountLabel(min)}(관계수급인은 ${amountLabel(minSub)}) 이상일 때 안전관리자를 둔다.`], basis: sources });
    }
    if (input.amount < minSub && input.position === undefined) {
      return line("safetyManager", "need", {
        missing: ["position"],
        reasons: [`공사금액 ${amountLabel(input.amount)} — 발주자에게서 직접 도급받았으면 대상이고 관계수급인(하도급)이면 ${amountLabel(minSub)} 이상부터 대상이다.`],
        basis: sources,
      });
    }
    if (input.amount < minSub && input.position === "sub") {
      return line("safetyManager", "none", { reasons: [`공사금액 ${amountLabel(input.amount)} — 관계수급인은 공사금액 ${amountLabel(minSub)} 이상일 때 안전관리자를 둔다.`], basis: sources });
    }

    const row = table.managerCounts.find((r) => input.amount! >= r.from && (r.below === undefined || input.amount! < r.below));
    const reasons = [`공사금액 ${amountLabel(input.amount)} — ${input.position === "sub" ? `관계수급인 공사금액 ${amountLabel(minSub)}` : `공사금액 ${amountLabel(min)}`} 이상이다.`];
    if (row?.note && (row.below === undefined || input.amount >= v("safetyManager.dedicatedFrom"))) reasons.push(row.note);

    const dedicatedFrom = v("safetyManager.dedicatedFrom");
    const dedicatedFromCivil = v("safetyManager.dedicatedFromCivil");
    let dedicated: boolean | undefined;
    if (input.amount < dedicatedFrom) dedicated = false;
    else if (input.amount >= dedicatedFromCivil) dedicated = true;
    else if (input.civil !== undefined) dedicated = !input.civil;
    if (dedicated === true) reasons.push(`공사금액 ${amountLabel(dedicatedFrom)}(토목공사업은 ${amountLabel(dedicatedFromCivil)}) 이상 — 안전관리자가 그 업무만 전담해야 한다.`);
    if (dedicated === undefined) {
      reasons.push(`공사금액이 ${amountLabel(dedicatedFrom)} 이상 ${amountLabel(dedicatedFromCivil)} 미만이다 — 토목공사업에 속하는 공사인지(civil)에 따라 전담 여부가 갈린다.`);
    }
    if (input.position === "sub") {
      reasons.push("도급인이 관계수급인 근로자의 안전관리를 전담하는 안전관리자를 선임했으면 관계수급인은 선임하지 않을 수 있다.");
    }
    return line("safetyManager", "due", {
      dueNote: `선임한 날부터 ${v("safetyManager.filingDays")}일 이내에 선임 사실을 증명할 수 있는 서류를 고용노동부장관에게 제출한다. 자격은 별표 3·별표 4 를 따른다.`,
      reasons,
      basis: sources,
      ...(row ? { minCount: row.min } : {}),
      ...(dedicated !== undefined ? { dedicated } : {}),
    });
  }

  // 유해위험방지계획서 — 시행령 제42조제3항 · 시행규칙 제42조제3항
  function judgeHazardPlan(): StartDuty {
    const sources = basis("act42", "decree42", "rule42");
    const hits: string[] = [];
    const missing: StartFact[] = [];
    const listedArea = v("hazardPlan.listedAreaM2");

    if (input.heightM === undefined) missing.push("heightM");
    else if (input.heightM >= v("hazardPlan.heightM")) hits.push(`지상높이 ${v("hazardPlan.heightM")}미터 이상인 건축물 또는 인공구조물(제1호가목)`);

    if (input.floorAreaM2 === undefined) missing.push("floorAreaM2");
    else if (input.floorAreaM2 >= v("hazardPlan.floorAreaM2")) hits.push(`연면적 ${v("hazardPlan.floorAreaM2").toLocaleString("ko-KR")}제곱미터 이상인 건축물(제1호나목)`);

    if (input.floorAreaM2 === undefined || input.floorAreaM2 >= listedArea) {
      const listed = table.hazardFacilities.find((f) => f.code === input.facilityUse);
      if (input.facilityUse === undefined) missing.push("facilityUse");
      else if (listed && input.floorAreaM2 !== undefined) hits.push(`연면적 ${listedArea.toLocaleString("ko-KR")}제곱미터 이상인 ${listed.label}(제1호다목·제2호)`);
    }

    if (input.specialStructures === undefined) missing.push("specialStructures");
    else {
      if (input.specialStructures.includes("bridge")) {
        if (input.bridgeSpanM === undefined) missing.push("bridgeSpanM");
        else if (input.bridgeSpanM >= v("hazardPlan.bridgeSpanM")) hits.push(`최대 지간길이 ${v("hazardPlan.bridgeSpanM")}미터 이상인 다리(제3호)`);
      }
      if (input.specialStructures.includes("tunnel")) hits.push("터널(제4호)");
      if (input.specialStructures.includes("dam")) hits.push("다목적댐·발전용댐, 저수용량 2천만톤 이상의 용수 전용 댐·지방상수도 전용 댐(제5호)");
    }

    if (input.excavationDepthM === undefined) missing.push("excavationDepthM");
    else if (input.excavationDepthM >= v("hazardPlan.excavationDepthM")) hits.push(`깊이 ${v("hazardPlan.excavationDepthM")}미터 이상인 굴착공사(제6호)`);

    if (hits.length === 0 && missing.length > 0) {
      return line("hazardPlan", "need", { missing: unique(missing), reasons: ["넣은 사실 가운데 대상 기준에 닿는 것은 없지만, 남은 사실을 모르면 대상이 아니라고 할 수 없다."], basis: sources });
    }
    if (hits.length === 0) {
      return line("hazardPlan", "none", { reasons: ["높이·연면적·시설 용도·다리·터널·댐·굴착 깊이 가운데 대상 기준에 닿는 것이 없다."], basis: sources });
    }
    const reasons = hits.map((h) => `대상: ${h}`);
    if (input.position === undefined) {
      return line("hazardPlan", "need", { missing: ["position"], reasons: [...reasons, "발주자에게서 직접 도급받은 공사인지 하도급인지 넣어야 누가 내는지 가릴 수 있다."], basis: sources });
    }
    if (input.position === "sub") {
      return line("hazardPlan", "ask", {
        open: ["하도급 공사다 — 이 공사의 유해위험방지계획서를 누가 작성해 내는지 원수급인과 확인한다."],
        reasons,
        basis: sources,
      });
    }
    return line("hazardPlan", "due", {
      ...beforeStart,
      dueNote:
        "해당 공사의 착공 전날까지 한국산업안전보건공단에 2부를 낸다. 여기서 착공은 계획서 작성 대상 시설물·구조물의 공사를 시작하는 것이다 — 대지 정리·가설사무소 설치 같은 공사 준비기간은 착공으로 보지 않는다. 안전관리계획을 세워야 하는 공사면 두 계획서를 통합해 작성할 수 있다.",
      reasons,
      basis: sources,
    });
  }

  // 안전관리계획·소규모안전관리계획 — 건설기술 진흥법 제62조·제62조의2
  function judgeSafetyPlan(): StartDuty {
    const fullSources = basis("cta62", "ctaDecree98");
    const hits: string[] = [];
    const missing: StartFact[] = [];
    const open: string[] = [];
    const hints: string[] = [];

    if (input.floors === undefined) missing.push("floors");
    else if (input.floors >= v("safetyPlan.floorsFrom") && input.floors < v("safetyPlan.floorsBelow")) {
      hits.push(`${v("safetyPlan.floorsFrom")}층 이상 ${v("safetyPlan.floorsBelow")}층 미만인 건축물(제98조제1항제4호)`);
    }
    if (input.excavationDepthM === undefined) missing.push("excavationDepthM");
    else if (input.excavationDepthM >= v("safetyPlan.excavationDepthM")) hits.push(`지하 ${v("safetyPlan.excavationDepthM")}미터 이상 굴착(제2호)`);

    if (input.facilityClass12 === true) hits.push("1종·2종 시설물의 건설공사(제1호)");
    else if (input.facilityClass12 === undefined) {
      open.push("「시설물의 안전 및 유지관리에 관한 특별법」 의 1종·2종 시설물 건설공사인지(유지관리 공사 제외) — 제1호");
      const tall = input.floors !== undefined && input.floors >= v("safetyPlan.class2Floors");
      const wide = input.floorAreaM2 !== undefined && input.floorAreaM2 >= v("safetyPlan.class2AreaM2");
      if (tall || wide) hints.push(`${v("safetyPlan.class2Floors")}층 이상 또는 연면적 ${v("safetyPlan.class2AreaM2").toLocaleString("ko-KR")}제곱미터 이상의 건축물은 시설물안전법 제7조가 2종시설물로 꼽는다 — 1종·2종 시설물인지부터 확인한다.`);
    }
    if (input.blastingNearby === true) hits.push("폭발물을 쓰고 20미터 안에 시설물이 있거나 100미터 안에 사육하는 가축이 있는 공사(제3호)");
    else if (input.blastingNearby === undefined) open.push("폭발물을 쓰고, 20미터 안에 시설물이 있거나 100미터 안에 사육하는 가축이 있어 영향을 받을 것이 예상되는지 — 제3호");
    if (input.remodelOrDemolition10 === true) hits.push("10층 이상 건축물의 리모델링·해체공사 또는 수직증축형 리모델링(제4호의2)");
    else if (input.remodelOrDemolition10 === undefined) open.push("10층 이상 건축물의 리모델링·해체공사이거나 수직증축형 리모델링인지 — 제4호의2");
    if (input.planMachines !== undefined && input.planMachines.length > 0) {
      const names = table.planMachines.filter((m) => (input.planMachines as string[]).includes(m.code)).map((m) => m.label);
      hits.push(`${names.join("·")}을(를) 쓰는 공사(제5호)`);
    } else if (input.planMachines === undefined) open.push(`${table.planMachines.map((m) => m.label).join("·")}을(를) 쓰는지 — 제5호`);
    if (input.listedTemporaryStructures === true) hits.push("구조적 안전성을 확인받아야 하는 가설구조물을 쓰는 공사(제5호의2)");
    else if (input.listedTemporaryStructures === undefined) {
      open.push("높이 31미터 이상 비계, 브라켓 비계, 작업발판 일체형 거푸집, 높이 5미터 이상 거푸집·동바리, 터널 지보공, 높이 2미터 이상 흙막이 지보공, 동력으로 움직이는 가설구조물 같은 시행령 제101조의2제1항의 가설구조물을 쓰는지 — 제5호의2");
    }

    const subAsk = (reasons: string[], sources: StartDutyBasis[]): StartDuty =>
      line("safetyPlan", "ask", { open: ["하도급 공사다 — 이 공사의 안전관리계획을 누가 세워 내는지 원수급인과 확인한다."], reasons, basis: sources });
    const needPosition = (reasons: string[], sources: StartDutyBasis[]): StartDuty =>
      line("safetyPlan", "need", { missing: ["position"], reasons: [...reasons, "발주자에게서 직접 도급받은 공사인지 하도급인지 넣어야 누가 내는지 가릴 수 있다."], basis: sources });

    if (hits.length > 0) {
      const reasons = hits.map((h) => `대상: ${h}`);
      if (input.position === undefined) return needPosition(reasons, fullSources);
      if (input.position === "sub") return subAsk(reasons, fullSources);
      return line("safetyPlan", "due", {
        ...beforeStart,
        plan: "full",
        dueNote: `착공 전에 발주자(발주청이 아닌 발주자의 공사는 인·허가기관의 장)에게 내 승인을 받는다. 내기 전에 공사감독자 또는 건설사업관리기술인의 검토·확인을 받는다. 검토 결과는 제출받은 날부터 ${v("safetyPlan.reviewDays")}일 이내에 통보되므로 그만큼 앞서 낸다. 유해위험방지계획서를 내야 하는 공사면 두 계획서를 통합해 작성할 수 있다.`,
        reasons,
        basis: fullSources,
      });
    }
    if (missing.length > 0) {
      return line("safetyPlan", "need", { missing: unique(missing), reasons: ["넣은 사실 가운데 대상 기준에 닿는 것은 없지만, 남은 사실을 모르면 대상이 아니라고 할 수 없다."], basis: fullSources });
    }

    const small = judgeSmallPlan();
    if (open.length > 0) {
      const reasons = ["층수·굴착 깊이로는 안전관리계획 대상이 아니다. 아래 조건 가운데 하나라도 해당하면 대상이다.", ...hints];
      if (small.verdict === "due") reasons.push("아래 조건에 모두 해당하지 않으면 소규모안전관리계획 대상이다.");
      if (small.verdict === "need") reasons.push("아래 조건에 모두 해당하지 않으면 소규모안전관리계획 대상인지 가려야 한다 — 그때는 건축물의 용도·연면적이 더 필요하다.");
      return line("safetyPlan", "ask", { open, reasons, basis: small.verdict === "due" ? [...fullSources, ...small.basis] : fullSources });
    }
    if (small.verdict === "due" && input.position === undefined) return needPosition(small.reasons, small.basis);
    if (small.verdict === "due" && input.position === "sub") return subAsk(small.reasons, small.basis);
    return small;
  }

  // 소규모안전관리계획 — 시행령 제101조의5제1항. 안전관리계획 대상이 아닐 때만 본다
  function judgeSmallPlan(): StartDuty {
    const sources = basis("cta62of2", "ctaDecree101of5");
    const fullNo = "안전관리계획 대상이 아니다(발주자나 인·허가기관의 장이 안전관리가 특히 필요하다고 인정해 알려 온 공사는 따로 대상이 된다 — 제98조제1항제6호).";
    const from = v("smallPlan.floorsFrom");
    const below = v("smallPlan.floorsBelow");
    const floors = input.floors as number;
    if (floors < from || floors >= below) {
      return line("safetyPlan", "none", { reasons: [fullNo, `${from}층 이상 ${below}층 미만인 건축물이 아니라 소규모안전관리계획 대상도 아니다.`], basis: [...basis("cta62", "ctaDecree98"), ...sources] });
    }
    const missing: StartFact[] = [];
    if (input.facilityUse === undefined) missing.push("facilityUse");
    if (input.floorAreaM2 === undefined) missing.push("floorAreaM2");
    if (missing.length > 0) {
      return line("safetyPlan", "need", { missing, reasons: [fullNo, `${from}층 이상 ${below}층 미만인 건축물이다 — 용도와 연면적에 따라 소규모안전관리계획 대상이 갈린다.`], basis: sources });
    }
    const area = input.floorAreaM2 as number;
    const areaText = `${area.toLocaleString("ko-KR")}제곱미터`;
    const none = (why: string): StartDuty => line("safetyPlan", "none", { reasons: [fullNo, why], basis: [...basis("cta62", "ctaDecree98"), ...sources] });
    const due = (why: string): StartDuty =>
      line("safetyPlan", "due", {
        ...beforeStart,
        plan: "small",
        title: "소규모안전관리계획 수립·제출",
        dueNote: `착공하기 전에 세워 발주자(발주청이 아닌 발주자의 공사는 인·허가기관의 장)에게 내 승인을 받는다. 검토 결과는 제출받은 날부터 ${v("smallPlan.reviewDays")}일 이내에 통보되므로 그만큼 앞서 낸다.`,
        reasons: [fullNo, `대상: ${why}`],
        basis: sources,
      });

    if (input.facilityUse === "cold_storage") {
      const warehouse = table.smallPlanBuildings.find((b) => b.code === "warehouse");
      if (warehouse && area >= warehouse.areaM2) {
        return line("safetyPlan", "ask", {
          open: [`냉동·냉장 창고시설이 시행령 제101조의5제1항제4호의 창고(연면적 ${warehouse.areaM2.toLocaleString("ko-KR")}제곱미터 이상)에 드는지 확인한다.`],
          reasons: [fullNo],
          basis: sources,
        });
      }
      return none(`연면적 ${areaText} — 창고는 연면적 ${warehouse?.areaM2.toLocaleString("ko-KR")}제곱미터 이상일 때 소규모안전관리계획 대상이다.`);
    }
    const building = table.smallPlanBuildings.find((b) => b.code === input.facilityUse);
    if (!building) return none("공동주택·제1종 및 제2종 근린생활시설·공장·창고가 아니라 소규모안전관리계획 대상도 아니다.");
    if (area < building.areaM2) return none(`연면적 ${areaText} — ${building.label}은(는) 연면적 ${building.areaM2.toLocaleString("ko-KR")}제곱미터 이상일 때 소규모안전관리계획 대상이다.`);
    if (building.industrialComplexAreaM2 !== undefined && area < building.industrialComplexAreaM2) {
      if (input.industrialComplex === undefined) {
        return line("safetyPlan", "need", {
          missing: ["industrialComplex"],
          reasons: [fullNo, `연면적 ${areaText}인 ${building.label}이다 — 산업단지 안의 공장 건축이면 ${building.industrialComplexAreaM2.toLocaleString("ko-KR")}제곱미터 이상부터 대상이다.`],
          basis: sources,
        });
      }
      if (input.industrialComplex) return none(`연면적 ${areaText} — 산업단지 안의 공장 건축은 연면적 ${building.industrialComplexAreaM2.toLocaleString("ko-KR")}제곱미터 이상일 때 소규모안전관리계획 대상이다.`);
    }
    return due(`${from}층 이상 ${below}층 미만이고 연면적 ${building.areaM2.toLocaleString("ko-KR")}제곱미터 이상인 ${building.label}(제101조의5제1항)`);
  }

  // 기술지도 — 법 제73조 · 시행령 제59조
  function judgeTechGuidance(hazardPlan: StartDuty): StartDuty {
    const sources = basis("act73", "decree59");
    if (input.position === "sub") {
      return line("techGuidance", "none", {
        reasons: ["기술지도계약은 건설공사발주자(또는 직접 시공을 주도해 총괄·관리하는 자)가 맺고, 지도를 받아 조치하는 쪽은 건설공사도급인이다 — 하도급 계약 단위로는 따로 생기지 않는다."],
        basis: sources,
      });
    }
    const result = asPrime();
    if (input.position === undefined && result.verdict !== "none") {
      return line("techGuidance", "need", { missing: unique<StartFact>(["position", ...result.missing]), reasons: [...result.reasons, "하도급 공사면 따로 생기지 않는다 — 발주자에게서 직접 도급받은 공사인지 넣는다."], basis: sources });
    }
    return result;

    function asPrime(): StartDuty {
      if (input.amount === undefined) return line("techGuidance", "need", { missing: ["amount"], basis: sources });
      const min = v("techGuidance.minAmount");
      const below = v("techGuidance.belowAmount");
      const belowCivil = v("techGuidance.belowAmountCivil");
      if (input.amount >= below && input.amount < belowCivil && input.civil === undefined) {
        return line("techGuidance", "need", { missing: ["civil"], reasons: [`공사금액이 ${amountLabel(below)} 이상 ${amountLabel(belowCivil)} 미만이다 — 토목공사업에 속하는 공사인지에 따라 갈린다.`], basis: sources });
      }
      const cap = input.civil === true ? belowCivil : below;
      if (input.amount >= cap) {
        return line("techGuidance", "none", {
          reasons: [
            `공사금액 ${amountLabel(input.amount)} — 금액 기준(${amountLabel(min)} 이상 ${amountLabel(below)}(토목공사업 ${amountLabel(belowCivil)}) 미만) 밖이다.`,
            "이 규모는 안전관리자를 선임해 그 업무만 전담하게 해야 하는 공사다(시행령 제16조제2항). 그렇게 선임한 공사는 건축허가 대상이어도 제외된다(제59조제1항제3호).",
          ],
          basis: [...sources, ...basis("decree16")],
        });
      }
      if (input.amount < min) {
        if (input.buildingPermit === undefined) {
          return line("techGuidance", "need", { missing: ["buildingPermit"], reasons: [`공사금액 ${amountLabel(input.amount)} — ${amountLabel(min)} 미만이지만 건축허가 대상 공사면 금액과 관계없이 대상이다.`], basis: sources });
        }
        if (!input.buildingPermit) return line("techGuidance", "none", { reasons: [`공사금액 ${amountLabel(input.amount)} — ${amountLabel(min)} 미만이고 건축허가 대상 공사도 아니다.`], basis: sources });
      }
      const scope = input.amount >= min ? `공사금액 ${amountLabel(input.amount)} — ${amountLabel(min)} 이상 ${amountLabel(cap)} 미만이다.` : "건축법 제11조의 건축허가 대상 공사다.";

      if (hazardPlan.verdict === "need") {
        return line("techGuidance", "need", { missing: hazardPlan.missing, reasons: [scope, "유해위험방지계획서를 내야 하는 공사면 제외된다(제59조제1항제4호) — 그쪽 사실이 모자라 가릴 수 없다."], basis: sources });
      }
      if (hazardPlan.verdict !== "none") return line("techGuidance", "none", { reasons: [scope, "유해위험방지계획서를 내야 하는 공사라 제외된다(제59조제1항제4호)."], basis: sources });

      const missing: StartFact[] = [];
      if (input.startDate === undefined) missing.push("startDate");
      if (input.endDate === undefined) missing.push("endDate");
      if (missing.length > 0) return line("techGuidance", "need", { missing, reasons: [scope, "공사기간이 1개월 미만이면 제외된다(제59조제1항제1호) — 착공일과 준공 예정일이 있어야 가릴 수 있다."], basis: sources });
      if ((input.endDate as string) < oneMonthEnd(input.startDate as string)) {
        return line("techGuidance", "none", { reasons: [scope, `공사기간 ${input.startDate} ~ ${input.endDate} — 1개월 미만이라 제외된다(제59조제1항제1호).`], basis: [...sources, ...basis("civil160")] });
      }
      if (input.island === true) return line("techGuidance", "none", { reasons: [scope, "육지와 연결되지 않은 섬 지역(제주특별자치도 제외)의 공사라 제외된다(제59조제1항제2호)."], basis: sources });
      if (input.dedicatedSafetyManager === true) return line("techGuidance", "none", { reasons: [scope, "안전관리자 자격을 가진 사람을 선임해 그 업무만 전담하게 하는 공사라 제외된다(제59조제1항제3호)."], basis: sources });

      const reasons = [scope];
      if (input.island === undefined || input.dedicatedSafetyManager === undefined) {
        reasons.push("섬 지역(제주특별자치도 제외)의 공사이거나 안전관리자 자격자를 전담으로 선임한 공사면 제외된다 — 해당하면 그 사실을 넣는다.");
      }
      return line("techGuidance", "due", {
        ...beforeStart,
        dueNote: "기술지도계약은 건설공사발주자(또는 직접 시공을 주도해 총괄·관리하는 자)가 해당 건설공사 착공일의 전날까지 맺는다 — 발주자에게서 처음 도급받은 수급인이 맺는 계약이 아니다. 건설공사도급인은 지도에 따라 적절한 조치를 해야 한다.",
        reasons,
        basis: sources,
      });
    }
  }

  // 산업안전보건관리비 — 법 제72조 · 고시 제3조·제10조 · 시행규칙 제89조제2항
  function judgeSafetyCostBudget(): StartDuty {
    const sources = basis("act72", "costNotice3", "costNotice10", "rule89");
    if (input.position === "sub") {
      return line("safetyCostBudget", "none", {
        reasons: ["실행예산 별도 편성과 사용명세서 작성은 도급인(발주자에게서 처음 도급받은 수급인)과 자기공사자의 일이다. 도급인은 계상된 관리비의 범위에서 관계수급인에게 지급해 쓰게 할 수 있다."],
        basis: [...sources, ...basis("costNotice4", "costNotice7")],
      });
    }
    if (input.amount === undefined) return line("safetyCostBudget", "need", { missing: ["amount"], basis: sources });
    const applyFrom = v("safetyCost.applyFrom");
    const budgetFrom = v("safetyCost.budgetFrom");
    if (input.amount < applyFrom) return line("safetyCostBudget", "none", { reasons: [`공사금액 ${amountLabel(input.amount)} — 산업안전보건관리비 기준은 총공사금액 ${amountLabel(applyFrom)} 이상인 공사에 적용한다.`], basis: sources });
    if (input.amount < budgetFrom) {
      return line("safetyCostBudget", "none", {
        reasons: [`공사금액 ${amountLabel(input.amount)} — 산업안전보건관리비 기준은 적용되지만(${amountLabel(applyFrom)} 이상), 실행예산 별도 편성과 사용명세서는 공사금액 ${amountLabel(budgetFrom)} 이상부터다.`],
        basis: sources,
      });
    }
    if (input.position === undefined) {
      return line("safetyCostBudget", "need", { missing: ["position"], reasons: [`공사금액 ${amountLabel(input.amount)} — ${amountLabel(budgetFrom)} 이상이다. 도급인(발주자에게서 처음 도급받은 수급인)의 일이라 하도급인지 넣어야 가릴 수 있다.`], basis: sources });
    }
    return line("safetyCostBudget", "due", {
      dueNote: `공사실행예산을 작성할 때 산업안전보건관리비 실행예산을 계상된 총액 이상으로 따로 편성하고, 사용내역서를 작성해 공사현장에 갖추어 둔다. 사용명세서는 매월 작성하고 건설공사 종료 후 ${v("safetyCost.retentionYears")}년 동안 보존한다.`,
      reasons: [`공사금액 ${amountLabel(input.amount)} — ${amountLabel(budgetFrom)} 이상인 도급인이다.`],
      basis: sources,
    });
  }
}

/** 표를 읽어 가린다 */
export async function findConstructionStartDuties(input: ConstructionStartInput): Promise<StartDuty[]> {
  return judgeConstructionStartDuties(await loadConstructionStartDutyTable(), input);
}
