#!/usr/bin/env tsx
/**
 * test-work-plan-targets.ts — 장비 이름으로 작업계획서 대상을 가리는 표와 판정
 *
 *   1. 표의 이름은 근거 원문에 그대로 있다 — 별표 6(차량계 건설기계) · 제20조제7호(차량계 하역운반기계등) · 현장 말 사전
 *   2. 별표 6 의 제1호~제16호마다 표에 줄이 있고, 줄 이름(호 이름)이 원문과 같다
 *   3. 작업 종류의 호 이름은 제38조제1항 원문과 같고, 문서·근거 주소는 실제 노드를 가리킨다.
 *      작업지휘자 표시는 제39조제1항이 꼽은 호와 같다
 *   4. 판정: 대상 / 사람 확인 / 모름 — 규격이 붙은 이름, 옛 이름, 긴 이름 안의 짧은 이름, 장비가 둘인 이름
 *   5. 도구(find_work_plan_targets)가 같은 결과를 낸다
 *   6. TBM 초안의 진행자: 등록된 관리감독자가 한 명일 때만 채운다
 *
 * 사용: tsx scripts/test/test-work-plan-targets.ts
 */
import { readFile, access } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { findWorkPlanTargets, loadWorkPlanEquipmentTable, workPlanNameKey } from "../../src/lib/work-plan-targets.js";
import { findWorkPlanTargetsTool } from "../../src/tools/find-work-plan-targets.js";
import { autoFillFromProfile, type Profile } from "../../src/lib/site-profile.js";

// ── 상수 ────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ONTOLOGY = resolve(__dirname, "..", "..", "src", "ontology");
const NODES = resolve(ONTOLOGY, "graph", "nodes");
const ANNEX6_ITEMS = 16; // 제17호는 「유사한 구조 또는 기능」 이라 이름이 없다
const FIELD_PHRASE_KEY = "art:기준규칙:186";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed += 1;
}
/** 원문 대조용: 빈칸과 한자 병기(「고소(高所)작업대」 의 괄호)를 없애고 가운뎃점 두 가지를 하나로 */
const flat = (s: string): string => s.replace(/\s+/g, "").replace(/\([\u4e00-\u9fff]+\)/g, "").replace(/ㆍ/g, "·");
const nodeText = async (dir: string, file: string): Promise<string> =>
  (JSON.parse(await readFile(resolve(NODES, dir, file), "utf8")) as { description: string }).description;
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

/** 근거 주소 → 노드 파일 */
function nodeFileOf(iri: string): string | null {
  const art = iri.match(/^art:기준규칙:(\d+)$/);
  if (art) return resolve(NODES, "articles", `기준규칙-§${art[1]}.jsonld`);
  const annex = iri.match(/^annex:기준규칙:(별표[\d-]+호?)$/);
  if (annex) return resolve(NODES, "annexes", `기준규칙-${annex[1]}.jsonld`);
  return null;
}

async function main(): Promise<void> {
  const table = await loadWorkPlanEquipmentTable();
  const annex6 = await nodeText("annexes", "기준규칙-별표6.jsonld");
  const art20 = await nodeText("articles", "기준규칙-§20.jsonld");
  const art38 = await nodeText("articles", "기준규칙-§38.jsonld");
  const art39 = await nodeText("articles", "기준규칙-§39.jsonld");
  const phrases = (JSON.parse(await readFile(resolve(ONTOLOGY, "field-phrases.json"), "utf8")) as { phrases: Record<string, string[]> }).phrases[FIELD_PHRASE_KEY] ?? [];
  const item7 = flat(art20).match(/7\.(.*?)(?=8\.운전중인)/)?.[1] ?? "";

  // 1. 이름 ↔ 근거 원문
  const sourceText: Record<string, string> = { annex6: flat(annex6), art20: item7, art38: flat(art38), fieldPhrases186: flat(phrases.join("\n")) };
  const names = table.entries.flatMap((e) => e.names.map((n) => ({ ...n, entry: e.id })));
  const unsourced = names.filter((n) => !(n.source in table.sources));
  check("표의 이름마다 근거(source)가 표의 근거 목록에 있다", unsourced.length === 0, unsourced.map((n) => n.name).join(", "));
  for (const [source, text] of Object.entries(sourceText)) {
    const mine = names.filter((n) => n.source === source);
    const missing = mine.filter((n) => !text.includes(flat(n.name)));
    check(`근거 ${source}: 이름 ${mine.length}개가 원문에 그대로 있다`, text.length > 0 && mine.length > 0 && missing.length === 0, missing.map((n) => n.name).join(", "));
  }
  const noted = names.filter((n) => n.source === "cmAnnex1" && !n.note);
  check("이 저장소에 원문 노드가 없는 근거(건설기계관리법 시행령 별표 1)의 이름은 어느 호인지 적혀 있다", noted.length === 0, noted.map((n) => n.name).join(", "));

  // 2. 별표 6 의 호 ↔ 표의 줄
  const lines = annex6.split("\n").map((l) => l.trim()).filter((l) => /^\d+\.\s/.test(l));
  for (let no = 1; no <= ANNEX6_ITEMS; no += 1) {
    const law = lines.find((l) => l.startsWith(`${no}. `)) ?? "";
    const entry = table.entries.find((e) => e.id === `annex6-${no}`);
    const title = entry?.item.replace(`별표 6 제${no}호 `, "") ?? "";
    check(`별표 6 제${no}호: 표에 줄이 있고 호 이름이 원문과 같다`, Boolean(entry) && title.length > 0 && flat(law).startsWith(`${no}.${flat(title)}`) && entry?.verdict === "target" && entry?.workType === "vehicle_construction", `${law.slice(0, 40)} ↔ ${entry?.item ?? "없음"}`);
  }

  // 3. 작업 종류 ↔ 제38조제1항 · 문서 · 근거 주소 · 제39조제1항
  const commanded = new Set((flat(art39).match(/제38조제1항((?:제\d+호[·및]*)+)의작업계획서를작성한경우작업지휘자/)?.[1] ?? "").match(/\d+/g) ?? []);
  check("제39조제1항이 꼽은 호를 읽었다", commanded.size === 5, [...commanded].join("·"));
  for (const [code, work] of Object.entries(table.workTypes)) {
    const no = work.clause.match(/^제38조제1항제(\d+)호$/)?.[1] ?? "";
    check(`${code}: 호 이름이 제38조제1항제${no}호 원문과 같다`, no !== "" && flat(art38).includes(`${no}.${flat(work.label)}`), work.label);
    const doc = JSON.parse(await readFile(resolve(NODES, "documents", `${work.docId.replace(/_/g, "-")}.jsonld`), "utf8")) as { docId: string; applicableWhen?: { workType?: string }; legalBasis?: string[] };
    check(`${code}: 문서 ${work.docId} 가 그 작업의 작업계획서다`, doc.docId === work.docId && doc.applicableWhen?.workType === code && (doc.legalBasis ?? []).includes(`annex:기준규칙:별표4-${no}호`));
    const dangling: string[] = [];
    for (const iri of work.basis) { const file = nodeFileOf(iri); if (!file || !(await exists(file))) dangling.push(iri); }
    check(`${code}: 근거 주소가 모두 실제 노드를 가리킨다`, dangling.length === 0, dangling.join(", "));
    check(`${code}: 작업지휘자 표시가 제39조제1항과 같다`, work.commander === commanded.has(no), `제${no}호 · commander=${work.commander}`);
  }

  // 4. 판정
  const judge = async (name: string) => (await findWorkPlanTargets([name]))[0];
  const expectTarget = async (name: string, workType: string, item: string): Promise<void> => {
    const r = await judge(name);
    check(`「${name}」 → 대상(${workType})`, r.verdict === "target" && r.workType === workType && r.docId === table.workTypes[workType].docId && r.items.some((i) => i.includes(item)) && (r.basis ?? []).length > 0, JSON.stringify({ v: r.verdict, w: r.workType, items: r.items }));
  };
  await expectTarget("굴착기 0.6㎥", "vehicle_construction", "제6호");
  await expectTarget("굴삭기", "vehicle_construction", "제6호");
  await expectTarget("덤프트럭 15톤", "vehicle_construction", "제13호");
  await expectTarget("콘크리트펌프카 32M", "vehicle_construction", "제12호");
  await expectTarget("타이어 롤러 10t", "vehicle_construction", "제10호");
  await expectTarget("진동롤러", "vehicle_construction", "제10호");
  await expectTarget("항타 및 항발기", "vehicle_construction", "제7호");
  await expectTarget("모터 그레이더", "vehicle_construction", "제2호");
  await expectTarget("콘크리트믹서트럭", "vehicle_construction", "제14호");
  await expectTarget("지게차 3톤", "vehicle_cargo", "제20조제7호");
  await expectTarget("고소작업차", "vehicle_cargo", "제20조제7호");
  await expectTarget("스카이 45m", "vehicle_cargo", "제20조제7호");
  await expectTarget("굴착기·덤프트럭", "vehicle_construction", "제13호");
  const forklift = await judge("지게차");
  const excavator = await judge("굴착기");
  check("지게차는 작업지휘자 지정 대상 호이고 굴착기는 아니다", forklift.commander === true && excavator.commander === false);

  const expectReview = async (name: string, workType: string | undefined): Promise<void> => {
    const r = await judge(name);
    check(`「${name}」 → 사람 확인`, r.verdict === "review" && r.workType === workType && r.docId === undefined && Boolean(r.reason), JSON.stringify({ v: r.verdict, w: r.workType, why: r.reason }));
  };
  await expectReview("타워크레인 12톤", "tower_crane");
  await expectReview("카고크레인 5톤", undefined);
  await expectReview("기중기", undefined);
  await expectReview("화물자동차", "vehicle_cargo");
  await expectReview("콘크리트펌프", "vehicle_construction");
  await expectReview("지게차·굴착기", undefined);
  for (const name of ["양수기", "발전기", "용접기"]) {
    const r = await judge(name);
    check(`「${name}」 → 모름(대상 아님이 아니다)`, r.verdict === "unknown" && r.matched.length === 0 && r.docId === undefined && Boolean(r.reason));
  }
  const selfWrong: string[] = [];
  for (const entry of table.entries) for (const n of entry.names) { const r = await judge(n.name); if (r.verdict !== entry.verdict || (entry.workType ?? undefined) !== r.workType) selfWrong.push(`${n.name}:${r.verdict}`); }
  check("표의 이름을 그대로 넣으면 그 줄의 판정이 나온다", selfWrong.length === 0, selfWrong.join(", "));
  const keys = names.map((n) => workPlanNameKey(n.name));
  check("표에 같은 이름이 두 번 없다", new Set(keys).size === keys.length);

  // 5. 도구
  const out = await findWorkPlanTargetsTool.handler({ equipment: ["굴착기", "타워크레인", "양수기"] });
  const sc = out.structuredContent as { counts: { target: number; review: number; unknown: number }; results: { verdict: string }[] };
  check("도구: 장비 3개 → 대상 1 · 사람 확인 1 · 모름 1, 받은 순서대로", sc.counts.target === 1 && sc.counts.review === 1 && sc.counts.unknown === 1 && sc.results.map((r) => r.verdict).join() === "target,review,unknown" && out.content[0].text.includes("work_plan_vehicle_construction"));
  let rejected = false;
  try { await findWorkPlanTargetsTool.handler({ equipment: [] }); } catch { rejected = true; }
  check("도구: 장비 이름이 없으면 받지 않는다", rejected);

  // 6. TBM 진행자
  const person = (id: string, name: string, role: string) => ({ "@id": id, "@type": "Person" as const, name, role });
  const profileOf = (persons: ReturnType<typeof person>[]): Profile => ({
    sites: [{ "@id": "site:sample", "@type": "Site", name: "샘플건설" }],
    projects: [{ "@id": "project:sample", "@type": "Project", name: "가상현장", site: "site:sample" }],
    persons, equipment: [], contractors: [],
  } as unknown as Profile);
  const one = profileOf([person("person:a", "김가상", "관리감독자"), person("person:b", "이가상", "안전관리자")]);
  const two = profileOf([person("person:a", "김가상", "관리감독자"), person("person:c", "박가상", "관리감독자")]);
  const fill = (profile: Profile, docId: string, draft: Record<string, unknown> = {}) => autoFillFromProfile(draft, { profile, docId }).draft;
  check("TBM 진행자: 관리감독자가 한 명이면 그 이름", fill(one, "daily_tbm").presenter === "김가상");
  check("TBM 진행자: 관리감독자가 둘이면 비운다", fill(two, "daily_tbm").presenter === undefined);
  check("TBM 진행자: 관리감독자가 없으면 비운다", fill(profileOf([person("person:b", "이가상", "안전관리자")]), "daily_tbm").presenter === undefined);
  check("TBM 진행자: 적어 준 값은 그대로 둔다", fill(one, "daily_tbm", { presenter: "최가상" }).presenter === "최가상");
  check("TBM 이 아닌 문서에는 진행자를 넣지 않는다", fill(one, "work_plan_vehicle_construction").presenter === undefined);

  console.log(failed ? `\n❌ ${failed}개 실패` : "\n✅ 전체 통과");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
