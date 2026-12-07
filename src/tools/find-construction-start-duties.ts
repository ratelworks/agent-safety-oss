import { z } from "zod";
import type { ToolDefinition, McpToolResult } from "../lib/types.js";
import {
  findConstructionStartDuties,
  loadConstructionStartDutyTable,
  FACILITY_USE_CODES,
  SPECIAL_STRUCTURE_CODES,
  PLAN_MACHINE_CODES,
  type StartDuty,
  type StartDutyVerdict,
  type StartFact,
} from "../lib/construction-start-duties.js";

// 파일 최상단 상수 — 공사금액·규모로 착공 전 안전 의무(선임·계획서·기술지도·관리비)를 가린다
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_AMOUNT = 1_000_000_000_000_000;
const MAX_LENGTH_M = 10_000;
const MAX_AREA_M2 = 100_000_000;
const MAX_FLOORS = 300;
const VERDICT_LABEL: Record<StartDutyVerdict, string> = {
  due: "대상",
  none: "대상 아님",
  need: "사실 모자람",
  ask: "사람 확인",
};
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
});

type Input = z.infer<typeof inputSchema>;

function detail(d: StartDuty): string {
  if (d.verdict === "need") return `넣을 사실: ${d.missing.map((f) => FACT_LABEL[f]).join(", ")}`;
  if (d.verdict === "ask") return d.open.join(" / ");
  if (d.verdict === "none") return d.reasons.join(" ");
  const parts = [d.dueDate ? `${d.dueDate} 까지` : "", d.minCount !== undefined ? `${d.minCount}명 이상` : "", d.dedicated === true ? "전담" : ""].filter(Boolean);
  return [parts.join(" · "), d.dueNote ?? ""].filter(Boolean).join(" — ");
}

async function handler(rawInput: unknown): Promise<McpToolResult> {
  const input: Input = inputSchema.parse(rawInput ?? {});
  const [duties, table] = await Promise.all([findConstructionStartDuties(input), loadConstructionStartDutyTable()]);
  const counts: Record<StartDutyVerdict, number> = { due: 0, none: 0, need: 0, ask: 0 };
  for (const d of duties) counts[d.verdict] += 1;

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
    "- 받은 값을 기준값과 견줄 뿐이다. 공사금액의 셈법, 용도·층수의 구분, 지방자치단체 조례나 발주자가 따로 정한 조건은 다루지 않는다.",
  ].join("\n");

  return {
    content: [{ type: "text", text: md }],
    structuredContent: {
      query: input,
      duties,
      counts,
      table: { version: table.version, updatedAt: table.updatedAt, sources: table.sources },
    },
  };
}

export const findConstructionStartDutiesTool: ToolDefinition = {
  name: "find_construction_start_duties",
  title: "공사금액·규모로 착공 전 안전 의무 찾기",
  description:
    "건설공사를 시작할 때 공사금액·규모로 갈리는 안전 의무를 가린다 — 안전보건관리책임자(산안법 시행령 별표 2)·안전관리자(별표 3·제16조) 선임, 유해위험방지계획서(시행령 제42조제3항·시행규칙 제42조제3항), 안전관리계획·소규모안전관리계획(건설기술 진흥법 제62조·제62조의2), 기술지도(시행령 제59조), 산업안전보건관리비 실행예산·사용명세서(고시 제10조·시행규칙 제89조). 줄마다 due(대상 — 착공일을 주면 기한 날짜) / none(대상 아님 — 까닭) / need(사실이 모자람 — 어느 사실인지. 대상이 아니라는 뜻이 아니다) / ask(사람이 확인할 조건) 가운데 하나와 근거 조문을 낸다. 모르는 사실은 주지 않는다. 문서를 만들지 않고 저장하지 않는다.",
  inputSchema,
  annotations: { readOnlyHint: true, idempotentHint: true },
  handler,
};
