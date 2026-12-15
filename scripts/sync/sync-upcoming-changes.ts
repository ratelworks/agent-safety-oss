#!/usr/bin/env tsx
/**
 * sync-upcoming-changes.ts — 공포됐지만 아직 시행 전인 개정을 조문·별표 단위로 뽑아 표로 만든다
 *
 * 조문 노드에는 지금 시행 중인 본문만 싣는다. 시행 전 개정은 이 표(src/ontology/upcoming-law-changes.json)에 따로 둔다.
 *
 * 방법
 *   1. 법제처 lawSearch.do 로 법령마다 현행 판과 시행예정 판(시행일별)을 찾는다.
 *   2. lawService.do?target=eflaw&MST=…&efYd=… 로 시행일 기준 본문을 받아, 시행일 순으로 앞 판과 견준다.
 *      앞 판과 본문이 다른 조문·별표가 그날 달라지는 것이다 (표기 차이·개정 꼬리표는 견줄 때 지운다).
 *   3. 시행예정 판의 부칙에서 시행일 조를 원문 그대로 옮긴다 — 항·호·사업장 규모에 따라 시행일이 더 늦은 규정은 여기에 적혀 있다.
 *      (법제처의 시행일 기준 본문은 조 단위로 묶여, 같은 조 안에서 더 늦게 시행되는 항이 미리 들어 있을 수 있다.)
 *
 * 대상
 *   - 전체 조문을 실은 법령(산업안전보건법·시행령·시행규칙, 안전보건규칙, 중대재해처벌법·시행령): 모든 조문과 별표
 *   - 인용 조문만 실은 법령(scripts/sync/cited-laws.json): 수록한 조문만
 *
 * 수록한 판이 법제처 현행 판과 다르면 그 법령은 건너뛰고 실패로 끝낸다 — 먼저 현행 판으로 올린다(sync:article-editions).
 *
 * 사용
 *   LAW_OC=... tsx scripts/sync/sync-upcoming-changes.ts
 *   LAW_OC=... tsx scripts/sync/sync-upcoming-changes.ts --dry-run       # 표를 쓰지 않고 요약만
 *   LAW_OC=... tsx scripts/sync/sync-upcoming-changes.ts --cache <dir>   # 받은 XML 을 {MST}-{시행일}.xml 로 저장·재사용
 */
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { EDITIONS, parseLawXml, renderArticle, normalizeForCompare, isRepealedText } from "./reconcile-article-editions.js";
import { BUNDLED_LAWS, parseSearchXml } from "../verify/check-law-editions.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const OUT = resolve(ROOT, "src", "ontology", "upcoming-law-changes.json");
const CITED_LIST = resolve(__dirname, "cited-laws.json");
const ARTICLES = resolve(ROOT, "src", "ontology", "graph", "nodes", "articles");
const BASE = "https://www.law.go.kr/DRF";
const TABLE_VERSION = "1.0.0";
const TIMEOUT_MS = 60000;
const RETRY = 2;
/** 부칙에서 옮기는 시행일 조의 최대 길이 — 넘으면 잘랐다고 표시한다 */
const EFFECTIVE_CLAUSE_MAX = 1200;
/** 법령 종류 표기 — 공포번호 앞에 붙인다 */
const KIND_PREFIX: Record<string, string> = { 법률: "법률", 대통령령: "대통령령" };

interface SearchEntry {
  mst: string;
  status: string;
  name: string;
  promulgationNo: string;
  promulgationDate: string;
  effectiveDate: string;
  kind: string;
}
interface ScopeLaw {
  key: string;
  name: string;
  /** 수록한 조문 — 없으면 모든 조문 */
  articles?: string[];
}
export interface UpcomingEdition {
  id: string;
  law: string;
  name: string;
  effectiveDate: string;
  mst: string;
  promulgation: string;
  promulgationDate: string;
  /** 시행예정 판 부칙의 시행일 조 — 원문 */
  effectiveClause?: string;
  articles: string[];
  annexes: string[];
}
export interface UpcomingChange {
  edition: string;
  target: string;
  kind: "개정" | "신설" | "삭제";
  title: string;
  /** 시행일부터의 본문 — 조문만 (별표는 달라지는 줄만 싣는다) */
  text?: string;
  added: string[];
  removed: string[];
}

const compact = (s: string): string => s.replace(/[\s·ㆍ‧]/g, "");
const ymd = (iso: string): string => iso.replace(/-/g, "");

async function fetchText(url: string, attempt = 0): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (e) {
    if (attempt < RETRY) {
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      return fetchText(url, attempt + 1);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function search(oc: string, target: "law" | "eflaw", name: string): Promise<SearchEntry[]> {
  const params = new URLSearchParams({ OC: oc, target, type: "XML", query: name, display: "100" });
  const list = parseSearchXml(await fetchText(`${BASE}/lawSearch.do?${params.toString()}`)) as SearchEntry[];
  return list.filter((e) => compact(e.name) === compact(name));
}

async function fetchEdition(oc: string, mst: string, efYd: string, cacheDir: string | null): Promise<string> {
  const cachePath = cacheDir ? resolve(cacheDir, `${mst}-${efYd}.xml`) : null;
  if (cachePath && existsSync(cachePath)) return readFile(cachePath, "utf8");
  const params = new URLSearchParams({ OC: oc, target: "eflaw", type: "XML", MST: mst, efYd });
  const xml = await fetchText(`${BASE}/lawService.do?${params.toString()}`);
  if (!xml.includes("<법령")) throw new Error("법령 XML 아님(인증값·판 번호 확인)");
  if (cachePath) {
    await mkdir(dirname(cachePath), { recursive: true });
    await writeFile(cachePath, xml, "utf8");
  }
  return xml;
}

function tag(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim() : "";
}

/** 별표·서식 — 주소 꼬리(별표35 · 서식28 · 별표4의2) → 제목과 본문 줄 */
export function parseAnnexUnits(xml: string): Map<string, { title: string; lines: string[] }> {
  const out = new Map<string, { title: string; lines: string[] }>();
  for (const m of xml.matchAll(/<별표단위[^>]*>([\s\S]*?)<\/별표단위>/g)) {
    const num = tag(m[1], "별표번호").replace(/^0+/, "") || "0";
    const sub = tag(m[1], "별표가지번호").replace(/^0+/, "");
    const label = `${tag(m[1], "별표구분")}${num}${sub ? `의${sub}` : ""}`;
    const lines = tag(m[1], "별표내용").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
    out.set(label, { title: tag(m[1], "별표제목"), lines });
  }
  return out;
}

/** 시행예정 판의 부칙에서 그 공포번호의 시행일 조(조로 나뉘지 않은 부칙은 본문)를 원문대로 */
export function effectiveClauseOf(xml: string, promulgationNo: string): string | undefined {
  const want = promulgationNo.replace(/^0+/, "");
  const unit = [...xml.matchAll(/<부칙단위[^>]*>([\s\S]*?)<\/부칙단위>/g)].map((m) => m[1]).find((u) => tag(u, "부칙공포번호").replace(/^0+/, "") === want);
  if (!unit) return undefined;
  const body = tag(unit, "부칙내용").replace(/^부칙[^\n]*\n/, "").trim();
  const first = body.match(/제1조\s*\(시행일\)[\s\S]*?(?=\n\s*제2조|$)/);
  const clause = (first ? first[0] : body.split(/\n\s*\n/)[0] ?? "").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
  if (!clause) return undefined;
  return clause.length > EFFECTIVE_CLAUSE_MAX ? `${clause.slice(0, EFFECTIVE_CLAUSE_MAX)}… (줄임 — 부칙 원문 확인)` : clause;
}

/** 두 판의 줄을 견줘 한쪽에만 있는 줄 (표기 차이는 무시) */
export function lineDiff(before: string[], after: string[]): { added: string[]; removed: string[] } {
  const a = new Set(before.map(normalizeForCompare));
  const b = new Set(after.map(normalizeForCompare));
  return { added: after.filter((l) => !a.has(normalizeForCompare(l))), removed: before.filter((l) => !b.has(normalizeForCompare(l))) };
}

/** 수록한 조문 노드의 판(MST) — 가장 많은 것 */
async function nodeMstOf(key: string): Promise<string | undefined> {
  const count = new Map<string, number>();
  for (const f of await readdir(ARTICLES)) {
    if (!f.startsWith(`${key}-§`)) continue;
    const mst = String((JSON.parse(await readFile(resolve(ARTICLES, f), "utf8")) as { _meta?: { lawServiceMST?: string } })._meta?.lawServiceMST ?? "");
    if (mst) count.set(mst, (count.get(mst) ?? 0) + 1);
  }
  return [...count].sort((x, y) => y[1] - x[1])[0]?.[0];
}

async function main(): Promise<void> {
  const oc = process.env.LAW_OC ?? "";
  if (!oc) {
    console.error("LAW_OC 환경 변수(법제처 OpenAPI 인증값)가 필요합니다.");
    process.exit(2);
  }
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const cacheIdx = args.indexOf("--cache");
  const cacheDir = cacheIdx >= 0 ? resolve(args[cacheIdx + 1] ?? "") : null;

  const cited = JSON.parse(await readFile(CITED_LIST, "utf8")) as Array<{ name: string; key: string; articles: string[]; complete?: boolean }>;
  const citedKeys = new Set(cited.map((c) => c.key));
  const whole: ScopeLaw[] = BUNDLED_LAWS.filter((l) => !citedKeys.has(l.canonical)).map((l) => ({ key: l.canonical, name: l.name }));
  const partial: ScopeLaw[] = cited.map((c) => ({ key: c.key, name: c.name, ...(c.complete ? {} : { articles: c.articles }) }));
  const pinned = new Map<string, string>(EDITIONS.map((e) => [e.canonical, e.mst]));

  const baseline: Array<{ law: string; name: string; mst: string; effectiveDate: string }> = [];
  const editions: UpcomingEdition[] = [];
  const changes: UpcomingChange[] = [];
  let failed = 0;
  let checked = 0;

  for (const law of [...whole, ...partial]) {
    let current: SearchEntry | undefined;
    let pending: SearchEntry[];
    try {
      current = (await search(oc, "law", law.name)).find((e) => e.status === "현행");
      if (!current) throw new Error("현행 판을 찾지 못했습니다");
      const seen = new Set<string>();
      pending = (await search(oc, "eflaw", law.name))
        .filter((e) => e.status === "시행예정" && e.effectiveDate > current!.effectiveDate)
        .filter((e) => (seen.has(`${e.mst}-${e.effectiveDate}`) ? false : (seen.add(`${e.mst}-${e.effectiveDate}`), true)))
        .sort((x, y) => x.effectiveDate.localeCompare(y.effectiveDate));
    } catch (err) {
      console.error(`[${law.key}] 조회 실패 — ${(err as Error).message}`);
      failed += 1;
      continue;
    }
    checked += 1;
    if (pending.length === 0) continue;

    // 수록한 판이 현행 판이어야 앞 판과의 차이가 "수록 본문에서 달라지는 것"이 된다
    const bundled = pinned.get(law.key) ?? (await nodeMstOf(law.key));
    if (!law.articles && bundled !== current.mst) {
      console.error(`[${law.key}] 수록한 판(MST ${bundled ?? "?"})이 현행 판(MST ${current.mst})과 다릅니다 — 먼저 현행 판으로 올립니다`);
      failed += 1;
      continue;
    }
    let prevXml: string;
    try {
      prevXml = await fetchEdition(oc, current.mst, ymd(current.effectiveDate), cacheDir);
    } catch (err) {
      console.error(`[${law.key}] 현행 판 본문 조회 실패 — ${(err as Error).message}`);
      failed += 1;
      continue;
    }
    // 법령명은 법제처 표기(띄어쓰기 포함)를 쓴다
    baseline.push({ law: law.key, name: current.name, mst: current.mst, effectiveDate: current.effectiveDate });
    let prevArticles = parseLawXml(prevXml);
    let prevAnnexes = parseAnnexUnits(prevXml);

    for (const p of pending) {
      let xml: string;
      try {
        xml = await fetchEdition(oc, p.mst, ymd(p.effectiveDate), cacheDir);
      } catch (err) {
        console.error(`[${law.key}] ${p.effectiveDate} 시행 판 조회 실패 — ${(err as Error).message}`);
        failed += 1;
        break;
      }
      const nextArticles = parseLawXml(xml);
      const nextAnnexes = parseAnnexUnits(xml);
      const editionId = `${law.key}:${p.effectiveDate}`;
      const clause = effectiveClauseOf(xml, p.promulgationNo);
      const edition: UpcomingEdition = {
        id: editionId,
        law: law.key,
        name: current.name,
        effectiveDate: p.effectiveDate,
        mst: p.mst,
        promulgation: `${KIND_PREFIX[p.kind] ?? p.kind} 제${p.promulgationNo}호`,
        promulgationDate: p.promulgationDate,
        ...(clause ? { effectiveClause: clause } : {}),
        articles: [],
        annexes: [],
      };
      const keys = law.articles ?? [...new Set([...prevArticles.keys(), ...nextArticles.keys()])];
      for (const key of keys) {
        const before = prevArticles.get(key);
        const after = nextArticles.get(key);
        const beforeText = before ? renderArticle(before) : "";
        const afterText = after ? renderArticle(after) : "";
        if (normalizeForCompare(beforeText) === normalizeForCompare(afterText)) continue;
        const gone = !after || isRepealedText(afterText);
        const diff = lineDiff(beforeText.split("\n").filter(Boolean), afterText.split("\n").filter(Boolean));
        changes.push({
          edition: editionId,
          target: `art:${law.key}:${key}`,
          kind: gone ? "삭제" : !before || isRepealedText(beforeText) ? "신설" : "개정",
          title: (after ?? before)?.title ?? "",
          ...(afterText ? { text: afterText } : {}),
          ...diff,
        });
        edition.articles.push(key);
      }
      if (!law.articles) {
        for (const label of new Set([...prevAnnexes.keys(), ...nextAnnexes.keys()])) {
          const before = prevAnnexes.get(label);
          const after = nextAnnexes.get(label);
          const diff = lineDiff(before?.lines ?? [], after?.lines ?? []);
          if (diff.added.length === 0 && diff.removed.length === 0) continue;
          changes.push({ edition: editionId, target: `annex:${law.key}:${label}`, kind: !after ? "삭제" : !before ? "신설" : "개정", title: (after ?? before)?.title ?? "", ...diff });
          edition.annexes.push(label);
        }
      }
      // 인용 조문만 실은 법령은 수록한 조문이 달라지는 판만 싣는다. 전체를 실은 법령은 달라지는 조문이 없어 보이는 판도 싣는다
      // (같은 조 안에서 더 늦게 시행되는 항은 앞 판 본문에 미리 들어 있다 — 시행일 조로만 알 수 있다)
      if (!law.articles || edition.articles.length > 0) editions.push(edition);
      console.log(`[${law.key}] ${p.effectiveDate} 시행 (${edition.promulgation}) — 조문 ${edition.articles.length}${edition.articles.length ? `: ${edition.articles.join(" ")}` : ""} · 별표 ${edition.annexes.length}${edition.annexes.length ? `: ${edition.annexes.join(" ")}` : ""}`);
      prevArticles = nextArticles;
      prevAnnexes = nextAnnexes;
    }
  }

  editions.sort((x, y) => x.effectiveDate.localeCompare(y.effectiveDate) || x.law.localeCompare(y.law));
  const table = {
    version: TABLE_VERSION,
    checkedAt: new Date().toISOString().slice(0, 10),
    purpose: "공포됐지만 아직 시행 전인 개정 — 조문 노드에는 지금 시행 중인 본문만 싣고, 시행일부터 달라지는 조문·별표는 이 표에 둔다.",
    source: "법제처 국가법령정보센터 lawService.do (target=eflaw) — 시행일 기준 본문을 시행일 순으로 앞 판과 견줬다",
    caution: "시행일 기준 본문은 조 단위로 묶인다. 같은 조 안에서 더 늦게 시행되는 항·호, 사업장 규모에 따라 달리 시행되는 규정은 각 판의 시행일 조(effectiveClause)를 본다.",
    // 견준 바탕 판 — 표에 판이 실린 법령만
    baseline: baseline.filter((b) => editions.some((e) => e.law === b.law)),
    editions,
    changes,
  };
  console.log(`\n대상 ${checked}개 법령 · 시행예정 판 ${editions.length} · 달라지는 조문 ${changes.filter((c) => c.target.startsWith("art:")).length} · 별표 ${changes.filter((c) => c.target.startsWith("annex:")).length} · 실패 ${failed}`);
  if (dryRun) {
    console.log("dry-run — 표를 쓰지 않았습니다");
  } else if (failed > 0) {
    console.error("실패가 있어 표를 쓰지 않았습니다 — 일부만 담긴 표는 「시행예정 없음」 으로 읽힙니다");
  } else {
    await writeFile(OUT, `${JSON.stringify(table, null, 2)}\n`, "utf8");
    console.log(`기록: ${OUT.replace(`${ROOT}/`, "")}`);
  }
  if (failed > 0) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
