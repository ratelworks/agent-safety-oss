/**
 * 발주처 → 발주처에 따라 달라지는 건설공사 안전 의무.
 *
 * 같은 금액·규모의 공사라도 누가 발주했는지에 따라 할 일이 다르다. 네 층으로 본다.
 *   법령   — 발주청이 발주한 공사인지(건설기술 진흥법 제2조제6호)에 따라 갈리는 것
 *   계약   — 국가계약 예규(공사계약일반조건)가 계약 내용으로 들어오는지
 *   지침   — 공공기관의 안전관리에 관한 지침이 발주기관에 지운 것(계약 조건으로 내려온다)
 *   발주처 — 발주기관이 계약특수조건·자체 기준으로 더 정한 것
 *
 * 기준값은 표(ontology/orderer-duties.json)에서만 읽는다. 판정 넷(due·none·need·ask)의 뜻은
 * 착공 전 의무(construction-start-duties)와 같다. 발주기관 기준은 예고 없이 바뀌므로
 * 표에는 확인한 판을 적고, 결과를 쓰는 쪽은 계약문서에 첨부된 판을 확인해야 한다.
 */
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  amountLabel,
  judgeConstructionStartDuties,
  loadConstructionStartDutyTable,
  type ConstructionStartInput,
  type StartDuty,
  type StartDutyBasis,
  type StartDutyVerdict,
  type StartFact,
} from "./construction-start-duties.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const TABLE_PATH = resolve(__dirname, "..", "ontology", "orderer-duties.json");
const DAY_MS = 86_400_000;
const SUB_OPEN = "하도급 공사다 — 발주처에 내거나 승인받는 것은 발주처와 계약한 원수급인을 거친다. 원수급인이 하도급 계약과 현장 규칙으로 무엇을 요구하는지 확인한다.";
const CONTRACT_COPY_NOTE = "발주기관 기준은 바뀔 수 있다 — 계약문서에 첨부된 판을 확인한다.";

export const ORDERER_KINDS = ["private", "national", "local", "public_corp", "local_public_corp"] as const;
export const ORDERER_CODES = ["krc", "kwater", "lh", "mnd"] as const;

export type OrdererKind = (typeof ORDERER_KINDS)[number];
export type OrdererCode = (typeof ORDERER_CODES)[number];
export type OrdererFact = StartFact | "ordererKind";
export type OrdererDutyGroup = "law" | "contract" | "orderer";

/** 착공 전 의무와 같은 사실에 발주처를 더한다. 모르는 사실은 주지 않는다 */
export interface OrdererInput extends ConstructionStartInput {
  /** 발주처의 종류 — 발주청인지와 계약 법령 계열을 가른다 */
  ordererKind?: OrdererKind;
  /** 표에 있는 발주처. 주면 종류는 표에서 정한다 */
  orderer?: OrdererCode;
}

export interface OrdererDuty {
  key: string;
  group: OrdererDutyGroup;
  verdict: StartDutyVerdict;
  title: string;
  /** due 이고 착공일을 받았을 때: 늦어도 이날까지(YYYY-MM-DD) */
  dueDate?: string;
  /** 무엇을 언제 어디에 하는지 */
  dueNote?: string;
  /** need 일 때: 넣으면 가릴 수 있는 사실 */
  missing: OrdererFact[];
  /** ask 일 때: 사람이 확인할 조건 */
  open: string[];
  reasons: string[];
  basis: StartDutyBasis[];
}

interface TableValue {
  value: number;
  source: string;
  quote: string;
}

export interface OrdererDutyTable {
  version: string;
  updatedAt: string;
  purpose: string;
  sources: Record<string, { iri?: string; label: string; asOf?: string }>;
  kinds: Record<OrdererKind, { label: string; orderingAgency: boolean; quote?: string }>;
  orderers: Record<OrdererCode, { label: string; kind: OrdererKind; generalConditions?: { source: string; quote: string } }>;
  values: Record<string, TableValue>;
  sundayExceptions: Array<{ label: string; quote: string }>;
  rows: Record<string, { title: string; group: OrdererDutyGroup; orderer?: OrdererCode; sources: string[]; quotes: Array<{ source: string; quote: string }> }>;
}

export interface OrdererDutyResult {
  /** 판정에 쓴 발주처 종류. 모르면 없다 */
  kind?: OrdererKind;
  kindLabel?: string;
  ordererLabel?: string;
  /** 발주청이 발주한 공사인지. 종류를 모르면 없다 */
  orderingAgency?: boolean;
  duties: OrdererDuty[];
}

let cache: OrdererDutyTable | null = null;

export async function loadOrdererDutyTable(): Promise<OrdererDutyTable> {
  if (cache) return cache;
  cache = JSON.parse(await readFile(TABLE_PATH, "utf-8")) as OrdererDutyTable;
  return cache;
}

// ── 판정 ────────────────────────────────────────────────────────────
/**
 * 발주처에 따라 달라지는 줄을 가린다.
 * startDuties 는 같은 사실로 가린 착공 전 의무 — 안전관리계획 대상인지를 거기서 읽는다.
 */
export function judgeOrdererDuties(table: OrdererDutyTable, input: OrdererInput, startDuties: StartDuty[]): OrdererDutyResult {
  const orderer = input.orderer !== undefined ? table.orderers[input.orderer] : undefined;
  if (input.orderer !== undefined && !orderer) throw new RangeError(`표에 없는 발주처다: ${input.orderer}`);
  if (orderer && input.ordererKind !== undefined && input.ordererKind !== orderer.kind) {
    throw new RangeError(`${orderer.label}의 종류는 ${orderer.kind}(${table.kinds[orderer.kind].label})다 — ordererKind 를 빼거나 맞춘다: ${input.ordererKind}`);
  }
  const kind = orderer?.kind ?? input.ordererKind;
  const kindInfo = kind !== undefined ? table.kinds[kind] : undefined;
  const agency = kindInfo?.orderingAgency;
  const sub = input.position === "sub";
  const safetyPlan = startDuties.find((d) => d.key === "safetyPlan");
  if (!safetyPlan) throw new Error("착공 전 의무에 안전관리계획 줄이 없다");

  const v = (key: string): number => {
    const found = table.values[key];
    if (!found) throw new Error(`발주처 표에 기준값 ${key} 가 없다`);
    return found.value;
  };
  const basisOf = (...sources: string[]): StartDutyBasis[] =>
    sources.map((source) => {
      const found = table.sources[source];
      if (!found) throw new Error(`발주처 표에 근거 ${source} 가 없다`);
      return { source, label: found.label, ...(found.iri ? { iri: found.iri } : {}), ...(found.asOf ? { asOf: found.asOf } : {}) };
    });
  const line = (key: string, verdict: StartDutyVerdict, rest: Partial<OrdererDuty> = {}): OrdererDuty => {
    const row = table.rows[key];
    if (!row) throw new Error(`발주처 표에 줄 ${key} 가 없다`);
    return { key, group: row.group, verdict, title: row.title, missing: [], open: [], reasons: [], basis: basisOf(...row.sources), ...rest };
  };
  const subAsk = (key: string, reasons: string[]): OrdererDuty => line(key, "ask", { open: [SUB_OPEN], reasons });
  /** 조사는 괄호 앞 「발주청」 에 맞춘다 */
  const agencyName = orderer ? `발주청(${orderer.label})` : kindInfo ? `발주청(${kindInfo.label})` : "발주청";

  const duties: OrdererDuty[] = [];
  if (kind === undefined) {
    duties.push(
      line("ordererKind", "need", {
        missing: ["ordererKind"],
        reasons: ["발주처가 국가기관·지방자치단체·공기업·준정부기관·지방공사·지방공단이면 발주청이다 — 일요일 공사 제한, 안전관리계획을 승인받는 곳, 계약 조건이 민간 발주 공사와 다르다."],
      }),
    );
  }
  duties.push(judgeAccidentReport());
  if (agency !== undefined) {
    duties.push(judgeSundayWork(agency), judgePlanApproval(agency), judgeGeneralConditions());
    if (kind === "public_corp" && !orderer) duties.push(judgePublicInstitutionTerms());
  }
  if (input.orderer === "krc") duties.push(krcSitePlan(), workPermit("krc"), krcHolidayWork(), krcPairWork(), krcNewWorker(), krcFiveTasks());
  if (input.orderer === "kwater") duties.push(workPermit("kwater"), kwaterCostReport(), kwaterConfinedPair(), kwaterLevelCheck());
  if (input.orderer === "lh") duties.push(lhStartDocs(), lhDailyRisk(), lhGuideline());
  if (input.orderer === "mnd") duties.push(mndPledge(), mndPlanLead(), mndPhoto());

  return {
    ...(kind !== undefined && kindInfo ? { kind, kindLabel: kindInfo.label, orderingAgency: kindInfo.orderingAgency } : {}),
    ...(orderer ? { ordererLabel: orderer.label } : {}),
    duties,
  };

  // ── 법령 ──────────────────────────────────────────────────────────
  // 건설사고 통보 — 법 제67조제1항 · 시행령 제105조제1항. 발주자를 뺀 건설공사 참여자 모두
  function judgeAccidentReport(): OrdererDuty {
    const to = agency === undefined ? "발주청(발주청이 발주한 공사일 때)과 인·허가기관의 장" : agency ? `${agencyName}과 인·허가기관의 장` : "인·허가기관의 장";
    const reasons = [
      `건설사고는 건설공사를 하다가 사망 또는 ${v("accident.leaveDays")}일 이상의 휴업이 필요한 부상이 생기거나 ${amountLabel(v("accident.damageWon"))} 이상의 재산피해가 난 사고다.`,
      "발주자를 뺀 건설공사 참여자 모두의 일이다 — 하도급 공사도 같다.",
    ];
    if (input.orderer === "krc") reasons.push("한국농어촌공사 지침은 건설공사 안전관리 종합정보망(www.csi.go.kr)으로 신고하라고 적는다(건설공사 안전관리지침 제22조제3항).");
    return line("accidentReport", "due", {
      dueNote: `건설사고를 알게 되면 지체 없이(사고 발생을 안 뒤 ${v("accident.reportHours")}시간 이내) ${to}에게 사고발생 일시·장소, 경위, 조치사항, 향후 조치계획을 전화·팩스 등으로 알린다. 고용노동부에 내는 산업재해 보고와는 따로다.`,
      reasons,
      ...(input.orderer === "krc" ? { basis: [...basisOf(...table.rows.accidentReport.sources), ...basisOf("krcGuideline")] } : {}),
    });
  }

  // 일요일 공사 제한 — 법 제65조의2 · 시행령 제103조의2. 발주청이 발주한 공사만
  function judgeSundayWork(isAgency: boolean): OrdererDuty {
    if (!isAgency) return line("sundayWork", "none", { reasons: ["발주청이 발주하는 건설공사에만 적용된다 — 민간 발주 공사는 대상이 아니다."] });
    return line("sundayWork", "due", {
      dueNote: `일요일에는 공사를 하지 않는다. 다음 가운데 하나에 해당하고 ${agencyName}이 미리 승인한 때만 할 수 있다 — ${table.sundayExceptions.map((e, i) => `${i + 1}) ${e.label}`).join(" ")}. 재해가 났거나 날 것으로 예상돼 긴급 공사가 필요하면 먼저 시행하고 사후 승인을 받을 수 있다.`,
      reasons: [`${kindInfo?.label ?? "발주청"}이 발주한 공사다 — 건설사업자가 지키는 제한이라 하도급 공사도 같다.`],
    });
  }

  // 안전관리계획을 승인받는 곳 · 안전점검 수행기관 지정 — 법 제62조제1항·제4항, 제62조의2제1항, 시행령 제100조의2
  function judgePlanApproval(isAgency: boolean): OrdererDuty {
    const small = safetyPlan!.plan === "small";
    const basis = small ? basisOf("cta62of2") : basisOf("cta62", "ctaDecree100of2");
    if (safetyPlan!.verdict === "none") return line("planApproval", "none", { reasons: ["법령이 정한 안전관리계획·소규모안전관리계획 대상이 아니다."], basis });
    if (safetyPlan!.verdict === "need") {
      return line("planApproval", "need", { missing: safetyPlan!.missing, reasons: ["안전관리계획 대상인지부터 가려야 한다."], basis });
    }
    if (safetyPlan!.verdict === "ask") {
      return line("planApproval", "ask", { open: safetyPlan!.open, reasons: ["안전관리계획 대상인지가 정해지면 내는 곳이 정해진다."], basis });
    }
    const planName = small ? "소규모안전관리계획" : "안전관리계획";
    const where = isAgency
      ? `${planName}은 착공 전에 ${agencyName}에 내 승인을 받는다.`
      : small
        ? `${planName}은 착공 전에 인·허가기관의 장에게 내 승인을 받는다(발주청이 아닌 발주자의 공사).`
        : `${planName}은 착공 전에 발주자에게 내고, 발주자가 그 사본을 인·허가기관의 장에게 내 승인을 받는다(발주청이 아닌 발주자의 공사).`;
    const agencyPick = small
      ? ""
      : isAgency
        ? ` 정기안전점검 같은 안전점검을 하려면 ${agencyName}에 안전점검 수행기관 지정을 요청한다 — 발주청이 관리하는 명부에서 지정해 알려 준다.`
        : " 정기안전점검 같은 안전점검을 하려면 인·허가기관의 장에게 안전점검 수행기관 지정을 요청한다.";
    return line("planApproval", "due", {
      ...(safetyPlan!.dueDate ? { dueDate: safetyPlan!.dueDate } : {}),
      dueNote: `${where}${agencyPick}`,
      reasons: [isAgency ? `${kindInfo?.label ?? "발주청"}이 발주한 공사다.` : "민간 발주 공사다."],
      basis,
    });
  }

  // ── 계약 ──────────────────────────────────────────────────────────
  // 공사계약일반조건 제17조·제47조의2 — 국가기관은 그대로, 공기업·준정부기관은 계약사무규칙 제2조제5항으로 준용
  function judgeGeneralConditions(): OrdererDuty {
    if (kind === "private") {
      return line("generalConditions", "none", { reasons: ["국가계약 예규는 국가기관과 공기업·준정부기관의 계약에 쓰인다 — 민간 발주 공사는 도급계약서가 정한 대로다."] });
    }
    if (kind === "local" || kind === "local_public_corp") {
      return line("generalConditions", "ask", {
        open: ["지방자치단체·지방공기업의 계약은 지방계약 법령과 그 예규를 따른다 — 이 표에 싣지 않았다. 계약문서의 일반조건에서 착공신고서에 넣을 서류와 작업중지 요청 절차를 확인한다."],
      });
    }
    const confirmed = kind === "national" || orderer?.generalConditions !== undefined;
    if (!confirmed) {
      return line("generalConditions", "ask", {
        open: ["계약문서에 (계약예규) 공사계약일반조건이 들어 있는지 — 공기업·준정부기관의 계약은 국가계약 법령을 준용하지만 기관이 승인받아 따로 정한 기준을 쓸 수 있다."],
        reasons: ["들어 있으면: 착공신고서에 안전·환경 및 품질관리계획서를 넣고, 안전상 긴급한 위험이 있으면 발주기관에 작업 중지를 서면으로 요청할 수 있다."],
      });
    }
    const why =
      kind === "national"
        ? "국가기관이 발주한 공사다 — 국가계약 법령과 계약예규가 그대로 적용된다."
        : `${orderer!.label}의 공사계약특수조건이 계약예규 공사계약일반조건을 따른다고 적는다.`;
    const basis = orderer?.generalConditions ? [...basisOf(...table.rows.generalConditions.sources), ...basisOf(orderer.generalConditions.source)] : undefined;
    if (sub) return { ...subAsk("generalConditions", [why]), ...(basis ? { basis } : {}) };
    return line("generalConditions", "due", {
      dueNote: `착공할 때 내는 착공신고서에 안전·환경 및 품질관리계획서를 넣는다(공사기간 ${v("generalConditions.exemptDays")}일 미만 등은 발주기관이 착공신고서를 내지 않게 할 수 있다). 현장 여건에 안전상 긴급한 위험이 있다고 판단되면 발주기관에 작업 중지를 서면으로 요청할 수 있고, 그렇게 정지된 기간은 공사기간이 연장된다.`,
      reasons: [why],
      ...(basis ? { basis } : {}),
    });
  }

  // 공공기관의 안전관리에 관한 지침 — 의무는 발주기관에 있고 시공사에는 계약 조건으로 내려온다
  function judgePublicInstitutionTerms(): OrdererDuty {
    return line("publicInstitutionTerms", "ask", {
      open: [
        "수급인(하수급인 포함)의 위험성평가 결과를 발주기관이 점검하고 보완을 요구하는 조건",
        "근로자가 발주자·원청에 직접 작업중지를 요청하는 제도와 그 기록",
        `2인 1조로 해야 하는 위험 작업과 근속 ${v("pubInst.tenureMonths")}개월 미만 근로자의 단독작업 제한 기준`,
        "폭염·한파 때 작업을 중지하고 쉬게 하는 조건",
      ],
      reasons: ["「공공기관의 안전관리에 관한 지침」 이 공공기관에 운영하라고 정한 것들이다. 시공사에는 계약 조건과 발주기관 기준으로 내려오므로 계약문서에서 확인한다. 표에 있는 발주처(orderer)를 넣으면 그 기관의 기준으로 가린다."],
    });
  }

  // ── 발주처: 한국농어촌공사 ────────────────────────────────────────
  // 시공 안전 계획 — 건설공사 안전관리지침 제6조제2항·제7조·제8조
  function krcSitePlan(): OrdererDuty {
    const key = "krc.sitePlan";
    const min = v("krc.sitePlan.minAmount");
    if (sub) return subAsk(key, [`총공사비 ${amountLabel(min)} 이상이고 안전관리계획 대상이 아닌 공사는 수급인이 착공 전에 시공 안전 계획을 낸다.`]);
    if (input.amount === undefined) return line(key, "need", { missing: ["amount"], reasons: [`총공사비 ${amountLabel(min)} 미만이면 세우지 않을 수 있다.`] });
    if (input.amount < min) {
      return line(key, "none", { reasons: [`공사금액 ${amountLabel(input.amount)} — 총공사비 ${amountLabel(min)} 미만의 건설공사는 시공 안전 계획을 세우지 않을 수 있다(넣은 공사금액을 총공사비로 보고 견줬다).`] });
    }
    const over = `공사금액 ${amountLabel(input.amount)} — 총공사비 ${amountLabel(min)} 이상이다(넣은 공사금액을 총공사비로 보고 견줬다).`;
    if (safetyPlan!.verdict === "due" && safetyPlan!.plan === "full") {
      return line(key, "ask", {
        open: ["안전관리계획이 전 공정을 포함하는지 — 포함하지 않으면 시공 안전 계획도 세운다."],
        reasons: [over, "안전관리계획 수립 대상 공사는 시공 안전 계획을 세우지 않을 수 있다."],
      });
    }
    if (safetyPlan!.verdict === "need" || safetyPlan!.verdict === "ask") {
      return line(key, "ask", {
        open: ["안전관리계획 수립 대상 공사인지 — 대상이고 그 계획이 전 공정을 포함하면 시공 안전 계획을 세우지 않을 수 있다. 대상이 아니면 세운다."],
        reasons: [over],
      });
    }
    return line(key, "due", {
      ...(safetyPlan!.dueDate ? { dueDate: safetyPlan!.dueDate } : input.startDate ? { dueDate: dayBefore(input.startDate) } : {}),
      dueNote: `착공 전에 시공 안전 계획을 별지 제1호서식으로 감독원에게 낸다(건설공사의 개요·안전관리 조직, 현장 특성 분석, 현장 운영계획). 검토 결과가 「조건부 적정」·「부적정」 이면 통지받은 날부터 ${v("krc.sitePlan.resubmitDays")}일 이내에 고쳐 다시 낸다.`,
      reasons: [over, "건설기술 진흥법 시행령 제98조제1항의 안전관리계획 수립 대상이 아니다."],
    });
  }

  // 위험 공정 작업 허가 — 한국농어촌공사 지침 제13조 · 한국수자원공사 전문시방서 KWCS 10 10 25 (1.21)
  function workPermit(code: "krc" | "kwater"): OrdererDuty {
    const key = `${code}.workPermit`;
    const height = v(`${code}.permit.heightM`);
    const depth = v(`${code}.permit.excavationM`);
    const to = code === "krc" ? "감독원" : "공사감독자 또는 건설사업관리기술인";
    const what = `${height}m 이상의 고소작업, ${depth}m 이상의 굴착, 가설공사 같은 위험 공정은 작업하기 전에 작업계획(서)을 ${to}에게 내 승인을 받는다. 승인받은 작업과 같은 조건으로 되풀이하는 작업은 줄일 수 있다.`;
    if (sub) return subAsk(key, [what]);
    if (input.excavationDepthM !== undefined && input.excavationDepthM >= depth) {
      return line(key, "due", { dueNote: what, reasons: [`굴착 깊이 ${input.excavationDepthM}m — ${depth}m 이상의 굴착이 있다.`, CONTRACT_COPY_NOTE] });
    }
    return line(key, "ask", { open: [`${height}m 이상의 고소작업, ${depth}m 이상의 굴착, 가설공사 같은 위험 공정이 있는지 — 있으면 그 작업 전에 승인을 받는다.`], reasons: [what, CONTRACT_COPY_NOTE] });
  }

  // 휴일 작업 등록 — 지침 제17조
  function krcHolidayWork(): OrdererDuty {
    const key = "krc.holidayWork";
    const from = v("krc.holiday.residentFromAmount");
    const count = v("krc.holiday.residentCount");
    const resident =
      input.amount === undefined
        ? `원도급사 직원이 현장에 상주한다(총공사비 ${amountLabel(from)} 이상이면 ${count}명 이상).`
        : input.amount >= from
          ? `원도급사 직원이 ${count}명 이상 현장에 상주한다(공사금액 ${amountLabel(input.amount)} — 총공사비 ${amountLabel(from)} 이상).`
          : `원도급사 직원이 현장에 상주한다(총공사비 ${amountLabel(from)} 이상이면 ${count}명 이상 — 공사금액 ${amountLabel(input.amount)}).`;
    const what = `휴일(공휴일·토요일·근로자의 날·한국농어촌공사 창립기념일 등)에 작업하려면 작업 ${v("krc.holiday.noticeDays")}일 전까지 감독원에게 휴일 작업 등록서(별지 제3호서식)를 내거나 누구나(NUGU NA) 시스템에 등록한다. 작업 전에 수시 위험성평가를 하고, 2인 1조로 일하며(신규채용자끼리만 짝짓지 않는다), ${resident} 작업을 시작할 때와 마칠 때 감독원에게 알린다.`;
    if (sub) return subAsk(key, [what]);
    return line(key, "due", {
      dueNote: what,
      reasons: ["한국농어촌공사가 시행하는 건설공사에 적용된다. 등록 없이 휴일 작업을 하면 벌점을 받을 수 있다.", ...(agency ? ["일요일 작업은 위 「일요일 공사 제한」 의 사전 승인도 필요하다."] : []), CONTRACT_COPY_NOTE],
    });
  }

  // 2인 1조·단독작업 제한 — 지침 제16조
  function krcPairWork(): OrdererDuty {
    return line("krc.pairWork", "due", {
      dueNote: `폭파 작업, ${v("krc.pair.heightM")}m 이상 고소작업, 밀폐공간 작업(용수관로 용접 등), 취수탑 공사, 가물막이 공사, ${v("krc.pair.excavationM")}m 이상 굴착 공사, 그 밖에 감독원이 위험하다고 본 공사는 혼자 일하지 않고 2인 1조로 한다. 근속 ${v("krc.pair.tenureMonths")}개월 미만 근로자는 단독작업을 제한한다.`,
      reasons: ["현장에서 일하는 사람 모두에게 걸리는 작업 규칙이다 — 하도급 공사도 같다.", CONTRACT_COPY_NOTE],
    });
  }

  // 신규채용자 안전관리 — 지침 제18조
  function krcNewWorker(): OrdererDuty {
    const what = "새로 채용한 건설 일용근로자는 보호구를 따로 만들어 관리하고, 혈압·발열·음주 등을 재고 현장 여건을 설명한 뒤 투입한다. 건설업 기초안전보건교육 이수증을 확인하고 사본을 감독원에게 낸다. 2인 1조로 일하게 하고(신규채용자끼리만 짝짓지 않는다) 고위험·복합 공종의 위험작업에서 뺀다.";
    if (sub) return subAsk("krc.newWorker", [what]);
    return line("krc.newWorker", "due", { dueNote: what, reasons: [CONTRACT_COPY_NOTE] });
  }

  // 안전관리 5대 핵심과제 — 공사계약특수조건 제19조의4·제19조의5
  function krcFiveTasks(): OrdererDuty {
    const what = "계약을 맺을 때 안전관리 5대 핵심과제(작업 전 TBM, 신규 근로자 안전교육·현장 둘러보기, 건설기계 작업 시 접근금지·신호수 배치, 개인보호구 지급·착용 등) 이행계획서를 입찰공고에 첨부된 서식으로 낸다. 이행 여부를 확인할 서류·사진을 현장사무소에 갖추어 두고 매월 말일까지 서면으로 한국농어촌공사나 건설사업관리기술인에게 낸다.";
    if (sub) return subAsk("krc.fiveTasks", [what]);
    return line("krc.fiveTasks", "due", { dueNote: what, reasons: ["이행하지 않으면 시정명령·공사중지명령을 받을 수 있다.", CONTRACT_COPY_NOTE] });
  }

  // ── 발주처: 한국수자원공사 ────────────────────────────────────────
  // 산업안전보건관리비 집행내역 제출 — KWCS 10 10 25 (1.10)
  function kwaterCostReport(): OrdererDuty {
    const what = "산업안전보건관리비 집행내역서와 사용내역서를 분기별 또는 월별로 한국수자원공사에 낸다.";
    if (sub) return subAsk("kwater.costReport", [what]);
    return line("kwater.costReport", "due", { dueNote: what, reasons: ["법령은 사용명세서를 매월 작성해 갖추어 두라고만 한다 — 발주기관에 내는 주기는 전문시방서가 정했다.", CONTRACT_COPY_NOTE] });
  }

  // 밀폐공간 2인 1조 — 안전보건관리규정 별표 5
  function kwaterConfinedPair(): OrdererDuty {
    return line("kwater.confinedPair", "due", {
      dueNote: "밀폐공간에 드나드는 작업은 반드시 2인 1조로 한다. 밀폐공간·중량물(크레인) 작업의 감시인도 2인 1조 인원에 넣어 센다.",
      reasons: ["규정의 위험작업 구분은 도급사업과 건설공사에도 따른다고 적혀 있다 — 하도급 공사도 같다.", CONTRACT_COPY_NOTE],
    });
  }

  // 착공 전 안전보건 수준평가 — 안전보건관리규정 제73조제2항
  function kwaterLevelCheck(): OrdererDuty {
    return line("kwater.levelCheck", "ask", {
      open: ["입찰·계약 서류에 수급인 안전보건 수준평가가 들어 있는지 — 들어 있으면 계약 전에 안전보건관리계획서 등을 낸다."],
      reasons: ["한국수자원공사 규정은 도급 계약을 맺기 전에 수급인의 안전보건관리계획서 등을 받아 수준평가를 하고 적합할 때만 착공하게 한다. 건설공사 발주에 어떻게 적용하는지는 규정만으로 정해지지 않는다."],
    });
  }

  // ── 발주처: 한국토지주택공사 ──────────────────────────────────────
  // 조달청이 계약하는 공공주택 공사의 특수조건 — 그 밖의 공사는 그 공사의 특수조건을 본다
  function lhScopeOpen(): string {
    return "조달청이 계약한 공공주택 공사인지 — 이 줄은 조달청 공공주택 공사계약특수조건에서 왔다. 다른 공사면 그 공사의 계약특수조건을 확인한다.";
  }
  function lhStartDocs(): OrdererDuty {
    const what = `착공신고서에 건설기술자 배치계획서(현장대리인·품질관리자·안전관리자 등)를 붙여 한국토지주택공사의 승인을 받는다. (총괄)안전관리계획서는 착공 전에 내고, 그 밖의 공사계획서류는 착공 후 ${v("lh.planDocsDays")}일 이내에 낸다(공정표·품질·환경 관련 서류 등 일부는 ${v("lh.planDocsLateDays")}일 이내).`;
    if (sub) return subAsk("lh.startDocs", [what]);
    return line("lh.startDocs", "ask", { open: [lhScopeOpen()], reasons: [what] });
  }
  function lhDailyRisk(): OrdererDuty {
    return line("lh.dailyRisk", "ask", {
      open: [lhScopeOpen()],
      reasons: ["위험성평가표로 근로자에게 그날 하는 작업의 위험요인을 알리고 그 안전대책을 교육한다. 한국토지주택공사는 위험성평가 수행 상태를 점검해 부실하면 보완을 요구할 수 있다."],
    });
  }
  function lhGuideline(): OrdererDuty {
    return line("lh.guideline", "ask", {
      open: ["공사감독자에게 현행 「안전관리지침」 을 받아 작업허가 대상 작업, 안전관리자 배치 기준, 휴일 작업 절차를 확인한다."],
      reasons: ["특수조건이 안전관리의 세부 사항을 한국토지주택공사 「안전관리지침」 에 맡긴다. 그 지침의 본문은 공개된 곳에서 확인하지 못해 이 표에 싣지 않았다."],
    });
  }

  // ── 발주처: 국방부·각 군 ──────────────────────────────────────────
  function mndPledge(): OrdererDuty {
    const what = "계약을 맺을 때 「안전·보건 확보 조치 이행 확약서」(계약업무처리훈령 별지 제23호)를 낸다. 세부 항목은 사업에 따라 더하거나 뺄 수 있다.";
    if (sub) return subAsk("mnd.pledge", [what]);
    return line("mnd.pledge", "ask", {
      open: ["군이 그 시설·장비·장소를 실질적으로 지배·운영·관리하는 책임이 있는 계약인지 — 그런 계약이면 입찰공고에 안전·보건 확보 조치사항이 공고되고 확약서를 낸다."],
      reasons: [what],
    });
  }
  function mndPlanLead(): OrdererDuty {
    const what = `국군재정관리단 공사계약특수조건은 착공 ${v("mnd.planLeadDays")}일 전까지 공사감독관에게 안전관리계획을 내라고 하고, 건설기술 진흥법 시행령 제98조제1항제1호부터 제5호의2까지에 해당하지 않는 모든 건설공사도 소규모안전관리계획을 내라고 한다 — 법령의 대상보다 넓다.`;
    if (sub) return subAsk("mnd.planLead", [what]);
    return line("mnd.planLead", "ask", {
      open: ["국군재정관리단이 계약한 공사인지, 계약특수조건에 이 조항이 있는지 — 다른 계약기관이면 그 특수조건의 안전관리계획 조항을 확인한다."],
      reasons: [what],
    });
  }
  function mndPhoto(): OrdererDuty {
    return line("mnd.photo", "ask", {
      open: ["현장이 군사기지 및 군사시설 보호구역 안인지, 안전서류에 붙일 사진·영상에 군사기지·군사시설이 찍히는지 — 그렇다면 찍기 전에 사용부대에 촬영 승인 범위를 확인한다."],
      reasons: ["보호구역 안에서는 군사기지·군사시설을 촬영·묘사·녹취·측량할 수 없다. 공공사업을 위해 미리 관할부대장 등의 승인을 받은 경우만 예외다."],
    });
  }
}

/** 착공 전날 */
function dayBefore(startDate: string): string {
  return new Date(Date.parse(`${startDate}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

/** 표를 읽어 착공 전 의무와 발주처 줄을 함께 가린다 */
export async function findOrdererDuties(input: OrdererInput): Promise<{ startDuties: StartDuty[]; orderer: OrdererDutyResult }> {
  const [startTable, ordererTable] = await Promise.all([loadConstructionStartDutyTable(), loadOrdererDutyTable()]);
  const startDuties = judgeConstructionStartDuties(startTable, input);
  return { startDuties, orderer: judgeOrdererDuties(ordererTable, input, startDuties) };
}
