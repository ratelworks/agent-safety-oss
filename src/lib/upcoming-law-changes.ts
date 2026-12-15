/**
 * 시행예정 개정 — 공포됐지만 아직 시행 전인 조문·별표의 변경을 표(ontology/upcoming-law-changes.json)에서 찾는다.
 *
 * 조문 노드에는 지금 시행 중인 본문만 있다. 이 표는 시행일부터 무엇이 달라지는지를 따로 담는다.
 * 표는 만든 날의 법제처 본문 기준이다 — 표를 만든 뒤 시행일이 지난 개정은 「시행일 지남」 으로 내고,
 * 그때는 수록한 본문이 개정 전 문구일 수 있다고 알린다.
 */
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const TABLE_PATH = resolve(__dirname, "..", "ontology", "upcoming-law-changes.json");

export type UpcomingKind = "개정" | "신설" | "삭제";
/** upcoming: 아직 시행 전 / passed: 표를 만든 뒤 시행일이 지났다 */
export type UpcomingStatus = "upcoming" | "passed";

interface TableEdition {
  id: string;
  law: string;
  name: string;
  effectiveDate: string;
  mst: string;
  promulgation: string;
  promulgationDate: string;
  effectiveClause?: string;
  articles: string[];
  annexes: string[];
}
interface TableChange {
  edition: string;
  target: string;
  kind: UpcomingKind;
  title: string;
  text?: string;
  added: string[];
  removed: string[];
}
export interface UpcomingLawChangeTable {
  version: string;
  checkedAt: string;
  purpose: string;
  source: string;
  caution: string;
  baseline: Array<{ law: string; name: string; mst: string; effectiveDate: string }>;
  editions: TableEdition[];
  changes: TableChange[];
}

export interface UpcomingChange {
  target: string;
  kind: UpcomingKind;
  title: string;
  status: UpcomingStatus;
  lawName: string;
  effectiveDate: string;
  promulgation: string;
  promulgationDate: string;
  /** 같은 개정(공포번호)의 시행일 전부 — 규정마다 시행일이 다를 때 둘 이상이다 */
  effectiveDates: string[];
  /** 부칙의 시행일 조 — 원문 */
  effectiveClause?: string;
  /** 시행일부터의 본문 (조문만) */
  text?: string;
  added: string[];
  removed: string[];
}

export interface UpcomingEditionSummary {
  law: string;
  lawName: string;
  status: UpcomingStatus;
  effectiveDate: string;
  promulgation: string;
  promulgationDate: string;
  articles: string[];
  annexes: string[];
  effectiveClause?: string;
}

let cache: UpcomingLawChangeTable | null = null;

export async function loadUpcomingLawChangeTable(): Promise<UpcomingLawChangeTable> {
  if (cache) return cache;
  cache = JSON.parse(await readFile(TABLE_PATH, "utf-8")) as UpcomingLawChangeTable;
  return cache;
}

/** 오늘(YYYY-MM-DD, 한국 시간) */
export function todayInKorea(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

const statusOf = (effectiveDate: string, today: string): UpcomingStatus => (effectiveDate > today ? "upcoming" : "passed");

/** 조·별표 단위 주소로 맞춘다 — 항·호 주소(art:산안법:38:1)도 조 단위로 */
function baseTarget(iri: string): string {
  return iri.split(":").slice(0, 3).join(":");
}

/** 이 조문·별표에 예정된 개정 — 시행일이 이른 것부터 */
export function upcomingChangesIn(table: UpcomingLawChangeTable, iri: string, today: string): UpcomingChange[] {
  const target = baseTarget(iri);
  const editions = new Map(table.editions.map((e) => [e.id, e]));
  return table.changes
    .filter((c) => c.target === target)
    .map((c) => {
      const edition = editions.get(c.edition);
      if (!edition) throw new Error(`시행예정 표에 판 ${c.edition} 이 없다`);
      const sameAmendment = table.editions.filter((e) => e.law === edition.law && e.promulgation === edition.promulgation).map((e) => e.effectiveDate);
      return {
        target: c.target,
        kind: c.kind,
        title: c.title,
        status: statusOf(edition.effectiveDate, today),
        lawName: edition.name,
        effectiveDate: edition.effectiveDate,
        promulgation: edition.promulgation,
        promulgationDate: edition.promulgationDate,
        effectiveDates: [...new Set(sameAmendment)].sort(),
        ...(edition.effectiveClause ? { effectiveClause: edition.effectiveClause } : {}),
        ...(c.text ? { text: c.text } : {}),
        added: c.added,
        removed: c.removed,
      };
    })
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
}

/** 시행예정 판을 시행일 순으로 — 무엇이 달라지는지의 목록 */
export function upcomingEditionsIn(table: UpcomingLawChangeTable, today: string): UpcomingEditionSummary[] {
  return table.editions
    .map((e) => ({
      law: e.law,
      lawName: e.name,
      status: statusOf(e.effectiveDate, today),
      effectiveDate: e.effectiveDate,
      promulgation: e.promulgation,
      promulgationDate: e.promulgationDate,
      articles: e.articles,
      annexes: e.annexes,
      ...(e.effectiveClause ? { effectiveClause: e.effectiveClause } : {}),
    }))
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.law.localeCompare(b.law));
}

export async function findUpcomingChangesFor(iri: string, today: string = todayInKorea()): Promise<UpcomingChange[]> {
  return upcomingChangesIn(await loadUpcomingLawChangeTable(), iri, today);
}

export async function listUpcomingEditions(today: string = todayInKorea()): Promise<UpcomingEditionSummary[]> {
  return upcomingEditionsIn(await loadUpcomingLawChangeTable(), today);
}
