import { z } from "zod";
import type { ToolDefinition, McpToolResult } from "../lib/types.js";
import {
  loadConstructionStartDutyTable,
  FACILITY_USE_CODES,
  SPECIAL_STRUCTURE_CODES,
  PLAN_MACHINE_CODES,
  type StartDuty,
  type StartDutyVerdict,
  type StartFact,
} from "../lib/construction-start-duties.js";
import { findOrdererDuties, loadOrdererDutyTable, ORDERER_KINDS, ORDERER_CODES, type OrdererDuty, type OrdererFact } from "../lib/orderer-duties.js";
import { findUpcomingChangesFor, loadUpcomingLawChangeTable, type UpcomingChange } from "../lib/upcoming-law-changes.js";

// 파일 최상단 상수 — 공사금액·규모로 착공 전 안전 의무(선임·계획서·기술지도·관리비)를 가리고, 발주처에 따라 달라지는 것을 더한다
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_AMOUNT = 1_000_000_000_000_000;
const MAX_LENGTH_M = 10_000;
const MAX_AREA_M2 = 100_000_000;
const MAX_FLOORS = 300;
/** 근거 조문의 시행예정 개정 하나에서 보여 줄 줄 수와 줄 길이 — 넘으면 줄인 건수를 적는다 (전체는 structuredContent 에) */
const MAX_UPCOMING_LINES = 4;
const UPCOMING_LINE_CHARS = 220;
const VERDICT_LABEL: Record<StartDutyVerdict, string> = {
  due: "대상",
  none: "대상 아님",
  need: "사실 모자람",
  ask: "사람 확인",
};
const GROUP_LABEL: Record<OrdererDuty["group"], string> = { law: "법령", contract: "계약", orderer: "발주처 기준" };
const FACT_LABEL: Record<StartFact, string> = {
  position: "발주자에게서 직접 도급받았는지(position)",
  amount: "공사금액(amount)",
  civil: "토목공사업에 속하는 공사인지(civil)",
  startDate: "착공일(startDate)",
  endDate: "준공 예정일(endDate)",
  buildingPermit: "건축허가 대상 공사인지(buildingPermit)",
  heightM: "지상높이(heightM)",
  floorAreaM2: "연면적(floorAreaM2)",
  floors: "층수(floors)",
  excavationDepthM: "굴착 깊이(excavationDepthM)",
  facilityUse: "시설·건축물의 용도(facilityUse)",
  specialStructures: "다리·터널·댐이 들어 있는지(specialStructures)",
  bridgeSpanM: "다리의 최대 지간길이(bridgeSpanM)",
  industrialComplex: "산업단지 안의 공장 건축인지(industrialComplex)",
};
const ORDERER_FACT_LABEL: Record<OrdererFact, string> = { ...FACT_LABEL, ordererKind: "발주처 종류(ordererKind) 또는 발주처(orderer)" };

const inputSchema = z.object({
  position: z.enum(["prime", "sub"]).optional().describe("prime: 발주자에게서 직접 도급받은 공사 · sub: 하도급(관계수급인) 공사"),
  amount: z.number().int().min(0).max(MAX_AMOUNT).optional().describe("공사금액(원). 넣은 값 그대로 기준과 견준다 — 부가가치세·발주자가 준 재료를 어떻게 셈하는지는 이 도구가 정하지 않는다"),
  civil: z.boolean().optional().describe("토목공사업에 속하는 공사인지. 120억원·150억원 기준을 가를 때만 쓴다"),
  startDate: z.string().regex(DATE_PATTERN).optional().describe("착공일 YYYY-MM-DD. 넣으면 기한 날짜를 낸다"),
  endDate: z.string().regex(DATE_PATTERN).optional().describe("준공 예정일 YYYY-MM-DD. 공사기간 1개월 미만(기술지도 제외)을 가릴 때 쓴다"),
  buildingPermit: z.boolean().optional().describe("건축법 제11조의 건축허가 대상 공사인지"),
  heightM: z.number().min(0).max(MAX_LENGTH_M).optional().describe("건축물·인공구조물의 지상높이(m). 없으면 0"),
  floorAreaM2: z.number().min(0).max(MAX_AREA_M2).optional().describe("연면적(㎡). 건축물이 없으면 0"),
  floors: z.number().int().min(0).max(MAX_FLOORS).optional().describe("건축물의 층수. 건축물이 없으면 0"),
  excavationDepthM: z.number().min(0).max(MAX_LENGTH_M).optional().describe("굴착 깊이(m). 굴착이 없으면 0. 안전관리계획에서는 집수정·엘리베이터 피트·정화조 굴착 부분을 빼고 센다"),
  facilityUse: z
    .enum(FACILITY_USE_CODES)
    .optional()
    .describe(
      "시설·건축물의 용도. culture_assembly(문화 및 집회시설 — 전시장·동물원·식물원 제외) / sales(판매시설) / transport(운수시설 — 고속철도 역사·집배송시설 제외) / religious(종교시설) / general_hospital(종합병원) / tourist_lodging(관광숙박시설) / underground_mall(지하도상가) / cold_storage(냉동·냉장 창고시설) / apartment(공동주택) / neighborhood(제1종·제2종 근린생활시설) / factory(공장) / warehouse(창고) / other(그 밖)",
    ),
  specialStructures: z
    .array(z.enum(SPECIAL_STRUCTURE_CODES))
    .max(SPECIAL_STRUCTURE_CODES.length)
    .optional()
    .describe("공사에 들어 있는 것만 고른다. bridge(다리) / tunnel(터널) / dam(다목적댐·발전용댐, 저수용량 2천만톤 이상의 용수 전용 댐·지방상수도 전용 댐). 없으면 빈 배열"),
  bridgeSpanM: z.number().min(0).max(MAX_LENGTH_M).optional().describe("다리의 최대 지간길이(m) — 기둥과 기둥의 중심 사이 거리"),
  industrialComplex: z.boolean().optional().describe("산업단지 안의 공장 건축인지"),
  facilityClass12: z.boolean().optional().describe("「시설물의 안전 및 유지관리에 관한 특별법」 의 1종·2종 시설물 건설공사인지(유지관리 공사 제외). 모르면 주지 않는다"),
  blastingNearby: z.boolean().optional().describe("폭발물을 쓰고, 20m 안에 시설물이 있거나 100m 안에 사육하는 가축이 있어 영향을 받을 것이 예상되는지. 모르면 주지 않는다"),
  remodelOrDemolition10: z.boolean().optional().describe("10층 이상 건축물의 리모델링·해체공사이거나 수직증축형 리모델링인지. 모르면 주지 않는다"),
  planMachines: z
    .array(z.enum(PLAN_MACHINE_CODES))
    .max(PLAN_MACHINE_CODES.length)
    .optional()
    .describe("쓰는 건설기계 가운데 해당하는 것만. boring10(천공기 — 높이 10m 이상) / pile_driver(항타 및 항발기) / tower_crane(타워크레인). 없으면 빈 배열, 모르면 주지 않는다"),
  listedTemporaryStructures: z
    .boolean()
    .optional()
    .describe("구조적 안전성을 확인받아야 하는 가설구조물(높이 31m 이상 비계, 브라켓 비계, 작업발판 일체형 거푸집, 높이 5m 이상 거푸집·동바리, 터널 지보공, 높이 2m 이상 흙막이 지보공, 동력으로 움직이는 가설구조물 등)을 쓰는지. 모르면 주지 않는다"),
  island: z.boolean().optional().describe("육지와 연결되지 않은 섬 지역(제주특별자치도 제외)의 공사인지"),
  dedicatedSafetyManager: z.boolean().optional().describe("안전관리자 자격을 가진 사람을 선임해 그 업무만 전담하게 하는 공사인지"),
  ordererKind: z
    .enum(ORDERER_KINDS)
    .optional()
    .describe(
      "발주처의 종류. private(민간) / national(국가기관 — 군 포함) / local(지방자치단체) / public_corp(공기업·준정부기관) / local_public_corp(지방공사·지방공단). private 이 아니면 건설기술 진흥법의 발주청이다. 모르면 주지 않는다",
    ),
  orderer: z
    .enum(ORDERER_CODES)
    .optional()
    .describe("표에 있는 발주처. krc(한국농어촌공사) / kwater(한국수자원공사) / lh(한국토지주택공사) / mnd(국방부·각 군). 주면 발주처 종류는 표에서 정하고, 그 기관이 계약특수조건·자체 기준으로 더 정한 것을 함께 낸다"),
});

type Input = z.infer<typeof inputSchema>;

function detail(d: StartDuty): string {
  if (d.verdict === "need") return `넣을 사실: ${d.missing.map((f) => FACT_LABEL[f]).join(", ")}`;
  if (d.verdict === "ask") return d.open.join(" / ");
  if (d.verdict === "none") return d.reasons.join(" ");
  const parts = [d.dueDate ? `${d.dueDate} 까지` : "", d.minCount !== undefined ? `${d.minCount}명 이상` : "", d.dedicated === true ? "전담" : ""].filter(Boolean);
  return [parts.join(" · "), d.dueNote ?? ""].filter(Boolean).join(" — ");
}

/** 발주처 줄: 사람 확인은 확인할 조건과 그 내용을 함께 보인다 */
function ordererDetail(d: OrdererDuty): string {
  if (d.verdict === "need") return [`넣을 사실: ${d.missing.map((f) => ORDERER_FACT_LABEL[f]).join(", ")}`, ...d.reasons].join(" — ");
  if (d.verdict === "ask") return [`확인: ${d.open.join(" / ")}`, ...d.reasons].join(" — ");
  if (d.verdict === "none") return d.reasons.join(" ");
  return [[d.dueDate ? `${d.dueDate} 까지` : "", d.dueNote ?? ""].filter(Boolean).join(" — "), ...d.reasons].filter(Boolean).join(" ");
}

/** 근거 칸: 원문 노드가 없는 근거는 확인한 판을 붙인다 */
function basisCell(d: OrdererDuty): string {
  return d.basis.map((b) => `${b.label.split(" — ")[0]}${b.asOf ? ` [${b.asOf.split(" (")[0]}]` : ""}`).join(", ");
}

/** 판정의 근거 조문 가운데 시행예정 개정이 있는 것 */
export interface BasisUpcoming {
  iri: string;
  label: string;
  /** 이 조문을 근거로 든 줄 */
  duties: string[];
  changes: UpcomingChange[];
}

/** 줄들의 근거 조문·별표에 공포됐지만 아직 시행 전인 개정이 있는지 찾는다 */
export async function basisUpcomingChanges(rows: Array<Pick<StartDuty, "title" | "basis">>, today?: string): Promise<BasisUpcoming[]> {
  const byIri = new Map<string, BasisUpcoming>();
  for (const row of rows) {
    for (const b of row.basis) {
      if (!b.iri) continue;
      const iri = b.iri.split(":").slice(0, 3).join(":");
      const entry = byIri.get(iri) ?? { iri, label: b.label.split(" — ")[0].replace(/(제\d+조(?:의\d+)?).*$/, "$1"), duties: [], changes: [] };
      if (!entry.duties.includes(row.title)) entry.duties.push(row.title);
      byIri.set(iri, entry);
    }
  }
  const out: BasisUpcoming[] = [];
  for (const entry of byIri.values()) {
    entry.changes = await findUpcomingChangesFor(entry.iri, today);
    if (entry.changes.length > 0) out.push(entry);
  }
  return out;
}

/** 시행예정 개정과 공사 기간의 앞뒤 — 착공일에 이미 시행 중이면 위 판정이 개정 전 조문으로 가린 것임을 알린다 */
function timingNote(c: UpcomingChange, startDate?: string, endDate?: string): string {
  if (c.status === "passed") return " — 시행일이 지났다. 위 판정이 개정 전 조문으로 가린 것일 수 있으니 법제처 현행본을 확인한다";
  if (startDate && c.effectiveDate <= startDate) return ` — 착공일(${startDate})에는 이미 시행 중이다. 위 판정은 개정 전 조문으로 가린 것이다`;
  if (endDate && c.effectiveDate <= endDate) return ` — 준공 예정일(${endDate}) 전에 시행된다`;
  return "";
}

/** 근거 조문의 시행예정 개정 구역 — 없으면 빈 줄 묶음 */
export function basisUpcomingLines(found: BasisUpcoming[], checkedAt: string, startDate?: string, endDate?: string): string[] {
  if (found.length === 0) return [];
  const lines = [
    "",
    "## 근거 조문의 시행예정 개정",
    "",
    `> 위 판정은 지금 시행 중인 조문으로 가렸다. 아래 근거 조문은 공포됐지만 아직 시행 전인 개정이 있어, 시행일부터 대상·내용이 달라질 수 있다 (법제처 시행일 기준 본문, ${checkedAt} 확인). 전체 문구는 get_safety_law_article 로 그 조문을 조회한다.`,
    "",
  ];
  for (const entry of found) {
    for (const c of entry.changes) {
      lines.push(`- **${entry.label}** (${entry.duties.join(" · ")}) — ${c.effectiveDate} 시행, ${c.promulgation} · ${c.kind}${timingNote(c, startDate, endDate)}`);
      for (const l of c.added.slice(0, MAX_UPCOMING_LINES)) lines.push(`  - 새로 들어가는 줄: ${l.length > UPCOMING_LINE_CHARS ? `${l.slice(0, UPCOMING_LINE_CHARS)}…` : l}`);
      if (c.added.length > MAX_UPCOMING_LINES) lines.push(`  - … 외 ${c.added.length - MAX_UPCOMING_LINES}줄`);
      if (c.effectiveDates.length > 1 && c.effectiveClause) lines.push(`  - 규정마다 시행일이 다르다(${c.effectiveDates.join(" · ")}) — 부칙의 시행일 조: ${c.effectiveClause.replace(/\s+/g, " ")}`);
    }
  }
  return lines;
}

async function handler(rawInput: unknown): Promise<McpToolResult> {
  const input: Input = inputSchema.parse(rawInput ?? {});
  const [{ startDuties: duties, orderer }, table, ordererTable] = await Promise.all([findOrdererDuties(input), loadConstructionStartDutyTable(), loadOrdererDutyTable()]);
  const counts: Record<StartDutyVerdict, number> = { due: 0, none: 0, need: 0, ask: 0 };
  for (const d of duties) counts[d.verdict] += 1;
  const ordererCounts: Record<StartDutyVerdict, number> = { due: 0, none: 0, need: 0, ask: 0 };
  for (const d of orderer.duties) ordererCounts[d.verdict] += 1;
  // 판정의 근거 조문에 시행예정 개정이 있으면 함께 알린다 — 판정 자체는 지금 시행 중인 조문으로만 가린다
  const [upcomingBasis, upcomingTable] = await Promise.all([basisUpcomingChanges([...duties, ...orderer.duties]), loadUpcomingLawChangeTable()]);
  const who = orderer.kind === undefined ? "발주처 종류를 받지 못했다" : `${orderer.ordererLabel ?? orderer.kindLabel} — ${orderer.orderingAgency ? "발주청이 발주한 공사" : "발주청이 아닌 발주자의 공사"}`;

  const md = [
    "## 공사를 시작할 때의 안전 의무 (공사금액·규모 기준)",
    "",
    "| 할 일 | 판정 | 기한·까닭 | 근거 |",
    "| --- | --- | --- | --- |",
    ...duties.map((d) => `| ${d.title} | ${VERDICT_LABEL[d.verdict]} | ${detail(d).replace(/\|/g, "/")} | ${d.basis.map((b) => b.label.split(" — ")[0]).join(", ")} |`),
    "",
    `대상 ${counts.due} · 대상 아님 ${counts.none} · 사실 모자람 ${counts.need} · 사람 확인 ${counts.ask}`,
    "",
    "- 「사실 모자람」 은 대상이 아니라는 뜻이 아니다. 적힌 사실을 넣어 다시 부른다.",
    "- 받은 값을 기준값과 견줄 뿐이다. 공사금액의 셈법, 용도·층수의 구분, 지방자치단체 조례는 다루지 않는다.",
    "",
    `## 발주처에 따라 달라지는 것 (${who})`,
    "",
    "| 할 일 | 구분 | 판정 | 내용·까닭 | 근거 |",
    "| --- | --- | --- | --- | --- |",
    ...orderer.duties.map((d) => `| ${d.title} | ${GROUP_LABEL[d.group]} | ${VERDICT_LABEL[d.verdict]} | ${ordererDetail(d).replace(/\|/g, "/")} | ${basisCell(d)} |`),
    "",
    `대상 ${ordererCounts.due} · 대상 아님 ${ordererCounts.none} · 사실 모자람 ${ordererCounts.need} · 사람 확인 ${ordererCounts.ask}`,
    "",
    "- 발주처가 따로 정한 조건은 표에 있는 발주처(orderer)만 다룬다. 계약예규와 발주기관 기준은 근거 칸의 [ ] 안에 확인한 판을 적었다 — 예고 없이 바뀌므로 계약문서에 첨부된 판을 확인한다.",
    "- 발주기관 기준은 기준값과 조 번호만 실었다. 서식·세부 절차는 발주기관 자료에서 본다.",
    ...basisUpcomingLines(upcomingBasis, upcomingTable.checkedAt, input.startDate, input.endDate),
  ].join("\n");

  return {
    content: [{ type: "text", text: md }],
    structuredContent: {
      query: input,
      duties,
      counts,
      ...(upcomingBasis.length > 0 ? { upcomingBasisChanges: upcomingBasis } : {}),
      table: { version: table.version, updatedAt: table.updatedAt, sources: table.sources },
      orderer: {
        ...(orderer.kind !== undefined ? { kind: orderer.kind, kindLabel: orderer.kindLabel, orderingAgency: orderer.orderingAgency } : {}),
        ...(orderer.ordererLabel ? { label: orderer.ordererLabel } : {}),
        duties: orderer.duties,
        counts: ordererCounts,
        table: { version: ordererTable.version, updatedAt: ordererTable.updatedAt, sources: ordererTable.sources },
      },
    },
  };
}

export const findConstructionStartDutiesTool: ToolDefinition = {
  name: "find_construction_start_duties",
  title: "공사금액·규모·발주처로 착공 전 안전 의무 찾기",
  description:
    "건설공사를 시작할 때 공사금액·규모로 갈리는 안전 의무를 가린다 — 안전보건관리책임자(산안법 시행령 별표 2)·안전관리자(별표 3·제16조) 선임, 유해위험방지계획서(시행령 제42조제3항·시행규칙 제42조제3항), 안전관리계획·소규모안전관리계획(건설기술 진흥법 제62조·제62조의2), 기술지도(시행령 제59조), 산업안전보건관리비 실행예산·사용명세서(고시 제10조·시행규칙 제89조). 줄마다 due(대상 — 착공일을 주면 기한 날짜) / none(대상 아님 — 까닭) / need(사실이 모자람 — 어느 사실인지. 대상이 아니라는 뜻이 아니다) / ask(사람이 확인할 조건) 가운데 하나와 근거 조문을 낸다. 발주처 종류(ordererKind)나 표에 있는 발주처(orderer — 한국농어촌공사·한국수자원공사·한국토지주택공사·국방부·각 군)를 주면 발주처에 따라 달라지는 것을 따로 낸다 — 건설사고 통보, 발주청 공사의 일요일 공사 제한(건설기술 진흥법 제65조의2), 안전관리계획을 승인받는 곳, 공사계약일반조건의 착공신고서·작업중지 요청, 발주기관이 계약특수조건·자체 기준으로 더 정한 것. 모르는 사실은 주지 않는다. 문서를 만들지 않고 저장하지 않는다. 판정은 지금 시행 중인 조문으로만 가린다 — 판정의 근거 조문에 공포됐지만 아직 시행 전인 개정이 있으면 「근거 조문의 시행예정 개정」 구역에 시행일과 달라지는 줄을 따로 내고, 착공일·준공 예정일을 받았으면 그 앞뒤(착공일에 이미 시행 중인지)를 적는다.",
  inputSchema,
  annotations: { readOnlyHint: true, idempotentHint: true },
  handler,
};
