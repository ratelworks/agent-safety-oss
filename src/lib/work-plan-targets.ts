/**
 * 장비 이름 → 작업계획서 대상(산업안전보건기준에 관한 규칙 제38조제1항).
 *
 * 표(ontology/work-plan-equipment.json)의 이름이 받은 이름에 들어 있는지로만 가린다.
 *   target  — 이름만으로 대상인 작업(제2호 차량계 하역운반기계등 · 제3호 차량계 건설기계)
 *   review  — 이름으로는 정해지지 않아 사람이 확인해야 하는 장비(타워크레인·크레인·화물자동차 등)
 *   unknown — 표에 없는 이름. 「대상 아님」 이 아니다 — 모른다는 뜻이다
 *
 * 굴착 깊이·중량·전압처럼 장비 이름으로 알 수 없는 호는 여기서 다루지 않는다.
 */
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const TABLE_PATH = resolve(__dirname, "..", "ontology", "work-plan-equipment.json");
const REASON_MIXED = "이름에 서로 다른 장비가 함께 들어 있다 — 장비마다 따로 확인한다";
const REASON_UNKNOWN = "표에 없는 이름이다 — 대상이 아니라는 뜻이 아니다";

export type WorkPlanVerdict = "target" | "review" | "unknown";

export interface WorkPlanEquipmentName {
  name: string;
  source: string;
  note?: string;
}

export interface WorkPlanEquipmentEntry {
  id: string;
  item: string;
  verdict: "target" | "review";
  workType?: string;
  reason?: string;
  names: WorkPlanEquipmentName[];
}

export interface WorkPlanWorkType {
  clause: string;
  label: string;
  docId: string;
  basis: string[];
  commander: boolean;
}

export interface WorkPlanEquipmentTable {
  version: string;
  updatedAt: string;
  purpose: string;
  sources: Record<string, { iri?: string; label: string; asOf?: string }>;
  workTypes: Record<string, WorkPlanWorkType>;
  entries: WorkPlanEquipmentEntry[];
}

export interface WorkPlanTarget {
  /** 받은 이름 그대로 */
  input: string;
  verdict: WorkPlanVerdict;
  /** 표에서 맞은 이름 */
  matched: string[];
  /** 맞은 표 줄(별표 6 제N호 등) */
  items: string[];
  /** target: 그 작업 / review: 사람이 확인하면 해당할 수 있는 작업 */
  workType?: string;
  /** 제38조제1항의 호 */
  clause?: string;
  /** target 일 때 써야 하는 작업계획서 문서 */
  docId?: string;
  /** 근거 주소(조문·별표) */
  basis?: string[];
  /** target 일 때: 작업계획서를 쓰면 작업지휘자를 지정해야 하는 호인가(제39조제1항) */
  commander?: boolean;
  /** review·unknown 의 까닭 */
  reason?: string;
}

let cache: WorkPlanEquipmentTable | null = null;

export async function loadWorkPlanEquipmentTable(): Promise<WorkPlanEquipmentTable> {
  if (cache) return cache;
  cache = JSON.parse(await readFile(TABLE_PATH, "utf-8")) as WorkPlanEquipmentTable;
  return cache;
}

/** 맞춰 볼 때의 꼴: 전각·반각을 맞추고 빈칸을 없애고 소문자로 */
export function workPlanNameKey(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

/** 장비 이름 하나를 가린다 */
export function judgeWorkPlanTarget(table: WorkPlanEquipmentTable, input: string): WorkPlanTarget {
  const key = workPlanNameKey(input);
  const hits = table.entries.flatMap((entry) =>
    entry.names.filter((n) => key.includes(workPlanNameKey(n.name))).map((n) => ({ entry, name: n.name, key: workPlanNameKey(n.name) })),
  );
  // 더 긴 이름 안에 든 짧은 이름은 버린다(「타워크레인」 안의 「크레인」)
  const kept = hits.filter((h) => !hits.some((o) => o.key.length > h.key.length && o.key.includes(h.key)));
  const entries = [...new Set(kept.map((h) => h.entry))];
  const matched = [...new Set(kept.map((h) => h.name))];
  const items = entries.map((e) => e.item);
  if (entries.length === 0) return { input, verdict: "unknown", matched, items, reason: REASON_UNKNOWN };

  const workTypes = [...new Set(entries.map((e) => e.workType))];
  const sameWork = workTypes.length === 1 ? workTypes[0] : undefined;
  const work = sameWork ? table.workTypes[sameWork] : undefined;
  if (entries.every((e) => e.verdict === "target") && sameWork && work) {
    return { input, verdict: "target", matched, items, workType: sameWork, clause: work.clause, docId: work.docId, basis: work.basis, commander: work.commander };
  }
  const reason = entries.length === 1 ? entries[0].reason : REASON_MIXED;
  return {
    input,
    verdict: "review",
    matched,
    items,
    ...(sameWork && work ? { workType: sameWork, clause: work.clause, basis: work.basis } : {}),
    ...(reason ? { reason } : {}),
  };
}

/** 장비 이름 여러 개를 가린다(받은 순서대로) */
export async function findWorkPlanTargets(equipment: string[]): Promise<WorkPlanTarget[]> {
  const table = await loadWorkPlanEquipmentTable();
  return equipment.map((name) => judgeWorkPlanTarget(table, name));
}
