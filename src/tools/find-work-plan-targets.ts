import { z } from "zod";
import type { ToolDefinition, McpToolResult } from "../lib/types.js";
import { findWorkPlanTargets, loadWorkPlanEquipmentTable, type WorkPlanTarget } from "../lib/work-plan-targets.js";

// 파일 최상단 상수 — 장비 이름으로 작업계획서 대상(산안기준규칙 §38 ① 제2호·제3호)을 가린다
const MAX_EQUIPMENT = 100;
const MAX_NAME_LENGTH = 80;
const VERDICT_LABEL: Record<WorkPlanTarget["verdict"], string> = {
  target: "대상",
  review: "사람 확인",
  unknown: "모름",
};

const inputSchema = z.object({
  equipment: z
    .array(z.string().min(1).max(MAX_NAME_LENGTH))
    .min(1)
    .max(MAX_EQUIPMENT)
    .describe("현장에서 쓰는 장비 이름들 (예: [\"굴착기 0.6㎥\", \"덤프트럭\", \"지게차\", \"타워크레인\"]). 규격이 붙어 있어도 된다."),
});

type Input = z.infer<typeof inputSchema>;

function line(t: WorkPlanTarget): string {
  const why =
    t.verdict === "target"
      ? `${t.clause} · ${t.items.join(", ")}${t.commander ? " · 작업지휘자 지정(제39조제1항)" : ""}`
      : (t.reason ?? "");
  return `| ${t.input} | ${VERDICT_LABEL[t.verdict]} | ${t.docId ?? "-"} | ${why} |`;
}

async function handler(rawInput: unknown): Promise<McpToolResult> {
  const input: Input = inputSchema.parse(rawInput ?? {});
  const [results, table] = await Promise.all([findWorkPlanTargets(input.equipment), loadWorkPlanEquipmentTable()]);
  const counts = { target: 0, review: 0, unknown: 0 };
  for (const r of results) counts[r.verdict] += 1;

  const md = [
    "## 장비별 작업계획서 대상 (산업안전보건기준에 관한 규칙 제38조제1항)",
    "",
    "| 장비 | 판정 | 작업계획서 | 근거·까닭 |",
    "| --- | --- | --- | --- |",
    ...results.map(line),
    "",
    `대상 ${counts.target} · 사람 확인 ${counts.review} · 모름 ${counts.unknown}`,
    "",
    "- 「모름」 은 대상이 아니라는 뜻이 아니다. 표에 없는 이름이다.",
    "- 굴착 깊이·중량물·전기처럼 장비 이름으로 알 수 없는 작업은 `query_applicability` 와 `get_work_plan_schema` 로 본다.",
  ].join("\n");

  return {
    content: [{ type: "text", text: md }],
    structuredContent: {
      query: input,
      results,
      counts,
      table: { version: table.version, updatedAt: table.updatedAt, sources: table.sources },
    },
  };
}

export const findWorkPlanTargetsTool: ToolDefinition = {
  name: "find_work_plan_targets",
  title: "장비 이름으로 작업계획서 대상 찾기",
  description:
    "장비 이름들을 받아 작업계획서를 써야 하는 작업인지 가린다 (산안기준규칙 §38 ① 제2호 차량계 하역운반기계등 · 제3호 차량계 건설기계 — 별표 6 · 제20조제7호의 장비 이름으로). 결과는 장비마다 target(대상 — 써야 하는 문서 docId 와 근거) / review(이름만으로 정해지지 않아 사람이 확인 — 타워크레인·크레인·화물자동차 등) / unknown(표에 없는 이름 — 대상이 아니라는 뜻이 아니다). 굴착 깊이·중량물·전기처럼 장비 이름으로 알 수 없는 작업은 다루지 않는다.",
  inputSchema,
  annotations: { readOnlyHint: true, idempotentHint: true },
  handler,
};
