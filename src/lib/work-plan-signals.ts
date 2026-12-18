// 차량계·중량물 작업의 신호와 유도 계획을 검토한다. 좌표의 현장 적합성은 자동 판정하지 않는다.
import { z } from "zod";
import { getNodeSync, type DocumentNode } from "./graph-nodes-loader.js";
import { resolveDraftFieldValue } from "./doclang-serializer.js";

const CONSTRUCTION = "work_plan_vehicle_construction";
const CARGO = "work_plan_vehicle_cargo";
const HEAVY = "work_plan_heavy_lifting";
const ROLE = { guide: "유도자", signal: "신호 담당", commander: "작업지휘자" };
const UNASSIGNED = /미\s*(?:지정|배치|확인|입력|선임|배정|선정)|(?:^|\s|[:·(])(?:미정|예정|가정|미상)(?=$|[\s·)])|추후|후보|^[-–—?·.\s]+$|^(?:없음|무|해당\s*없음|TBD|N\/?A|unknown|null)$/iu;
const text = z.string().trim().nullish();
const point = z.tuple([z.number().finite(), z.number().finite()]).nullish();
const flag = z.boolean().nullish();
const issues = z.array(z.string().trim().min(1)).nullish();
const post = z.object({
  role: z.enum(["guide", "signal", "commander"]), stage: text,
  point, observer: point, location: text, person: text, method: text, candidate: flag, issues,
  directing: flag,
});
const evidence = z.object({
  equipment: text, rolloverRisk: flag, contactRisk: flag, accessBlocked: flag,
  pileSetup: flag, liftingEquipment: flag, teamHandling: flag,
  commanderException: z.enum(["isolated", "singleNoWorkers"]).nullish(),
  commanderReason: text, method: text, issues,
  occupiedTravel: flag, shortTravel: flag, platformLowered: flag,
  posts: z.array(post).nullish(),
});
type Post = z.infer<typeof post>;
type Check = {
  rule: string;
  status: "warn" | "fail" | "pass";
  reason: string;
  legalBasis?: string;
  details?: { issues: string[] };
};
const specified = (v: unknown): v is string => typeof v === "string" && !!v.trim() && !UNASSIGNED.test(v.trim());
const locationOf = (p: Post) => p.point ? `(${p.point.join(", ")})` : p.location;
const labelFor = (doc: DocumentNode, key: string) =>
  doc.sections?.flatMap(s => s.fields).find(f => f.key === key)?.label;

/** 문서와 조문을 같은 그래프에서 읽는다. 근거를 확인할 수 없으면 해당 판단을 보류한다. */
export function reviewSignalPlan(doc: DocumentNode, draft: Record<string, unknown>) {
  const cargo = doc.docId === CARGO;
  const heavy = doc.docId === HEAVY;
  if (!cargo && !heavy && doc.docId !== CONSTRUCTION) return;
  const checks: Check[] = [];
  function note(name: string, reason: string, entries: string[]) {
    // 표의 요약 줄에는 첫 사유만 쓰되 구조화 검토 결과는 미해결 항목 전체를 보존한다.
    checks.push({ rule: "신호·유도 " + name, status: "warn", reason, details: { issues: entries } });
  }
  function add(name: string, status: Check["status"], reason: string, article?: number) {
    const rule = "신호·유도 " + name;
    if (!article) {
      checks.push({ rule, status, reason });
      return;
    }
    const source = getNodeSync(`art:기준규칙:${article}`);
    if (!source || !("articleNumber" in source) || !source.description || source.verificationStatus !== "verified") {
      checks.push({ rule, status: "warn", reason: "근거 조문 원문을 확인하지 못해 판단을 보류합니다." });
      return;
    }
    checks.push({ rule, status, reason, legalBasis: source["@id"] });
  }
  const raw = draft.signalReview;
  const parsed = evidence.safeParse(raw ?? {});
  if (!parsed.success) add("입력 오류", "fail", "작업 조건의 참·거짓 값, 역할과 위치 좌표, 확인 사항의 형식을 확인하세요.");
  const plan = parsed.success ? parsed.data : {};
  const posts = plan.posts ?? [];
  const guide = posts.some(p => p.role === "guide");
  const commander = posts.find(p => p.role === "commander");
  const signal = posts.some(p => p.role === "signal");
  const supplied = resolveDraftFieldValue(draft, "signalPlan", labelFor(doc, "signalPlan"));
  const command = resolveDraftFieldValue(draft, "workCommander", labelFor(doc, "workCommander"));
  const machines = [plan.equipment, draft.machineList, draft.liftingMethod].filter(v => typeof v === "string").join(" ").replaceAll(/\s/g, "");
  const pile = /항[타발]기/.test(machines);
  const crane = /크레인|기중기|호이스트/.test(machines);
  const lift = plan.liftingEquipment === true || crane;
  const contact = cargo ? 172 : 200;
  const rollover = cargo ? 171 : 199;
  const vehicle = !heavy;
  const openContact = vehicle && plan.contactRisk === true && plan.accessBlocked === false;
  const guidingCommander = cargo && posts.some(p => p.role === "commander" && p.directing);

  if (!raw || !plan.posts || !specified(plan.equipment)) {
    add("배치 근거", "warn", "장비·작업과 역할별 배치 자료를 확인하세요. 안내 문구만으로는 배치 여부를 확인할 수 없습니다.");
  }
  if (vehicle) {
    if (plan.rolloverRisk == null) add("전도 위험", "warn", "전도·굴러떨어짐으로 인한 근로자 위험 여부를 확인하세요.", rollover);
    else if (plan.rolloverRisk && !guide) add("전도 위험", "fail", "유도자가 누락됐습니다. 지반·갓길 등 전도 방지 조치도 확인하세요.", rollover);
    if (plan.contactRisk == null) add("접촉 위험", "warn", "장비나 화물과의 접촉 위험 여부를 확인하세요.", contact);
    else if (plan.contactRisk && plan.accessBlocked == null) add("출입 통제", "warn", "위험구역 출입금지 조치 또는 실제 유도 방식을 확인하세요.", contact);
    else if (openContact && !guide && !guidingCommander) {
      add("접촉 방지", "fail", cargo
        ? "위험구역 출입을 통제하거나 유도자 또는 직접 유도하는 작업지휘자를 지정하세요."
        : "위험구역 출입을 통제하거나 실제로 장비를 유도할 유도자를 지정하세요.", contact);
    }
  }
  if (/고소작업대/.test(machines)) {
    if (plan.occupiedTravel == null) add("고소작업대 이동", "warn", "작업자를 태운 채 이동할 계획인지 확인하세요.", 186);
    else if (plan.occupiedTravel && (!guide || !plan.shortTravel || !plan.platformLowered)) {
      add("고소작업대 이동", "fail", "탑승 이동 예외를 검토하려면 유도자 배치, 짧은 이동 구간과 작업대 최저 위치를 모두 확인하세요.", 186);
    }
  }
  // 작업지휘자의 지정과 장비 유도는 별개다. 하역운반기계는 예외 사유도 사람이 확인한다.
  if (pile && plan.pileSetup == null) add("항타·항발", "warn", "조립·해체·변경·이동 작업 포함 여부와 작업지휘자 지정을 확인하세요.", 39);
  if (heavy || cargo || (pile && plan.pileSetup)) {
    if (cargo && plan.commanderException) {
      add("지휘자 예외", specified(plan.commanderReason) && !openContact && !plan.rolloverRisk ? "warn" : "fail",
        "다른 근로자 접근 불가 또는 장비 한 대에 주변 근로자가 없어 충돌 위험이 없다는 예외 근거를 현장에서 검토하세요.", 39);
    } else if (!commander && !specified(command)) {
      add("작업지휘자", "fail", "작업지휘자를 지정하고 담당자를 기재하세요.", 39);
    } else if (!commander) {
      add("지휘 위치", "warn", "지휘자의 작업 단계와 위치를 확인하세요.");
    } else if (command && (!specified(command) || (specified(commander.person) && !command.includes(commander.person)))) {
      add("지휘자 대조", "warn", "서식의 지휘자와 배치 자료의 담당자가 일치하는지 확인하세요.");
    }
  }
  if (heavy && !lift && !plan.teamHandling && (plan.liftingEquipment == null || plan.teamHandling == null)) {
    add("중량물 취급", "warn", "양중기 사용 및 2인 이상 중량물 취급·운반 여부를 확인하세요.", 40);
  }
  if (crane && plan.liftingEquipment === false) add("양중기", "fail", "장비명과 양중기 사용 여부가 다릅니다.", 40);
  // 양중·항타의 신호 담당과 차량 유도는 각각 확인한다. 다른 단계의 방법을 빌려오지 않는다.
  const forOperation = lift || pile || plan.teamHandling;
  const forGuide = guide && (openContact || (cargo && plan.rolloverRisk));
  if (forOperation && !signal && !specified(plan.method)) {
    add("신호방법", "fail", "운전자와 작업자가 따를 신호방법이 누락됐습니다.", 40);
  }
  if (forOperation && !signal) {
    add("신호 담당", "warn", "신호를 맡을 사람과 위치를 확인하세요. 별도 인력 필요 여부는 작업 조건에 따라 검토하세요.");
  }
  if (/타워크레인/.test(machines) && !signal) add("타워크레인", "fail", "타워크레인마다 신호업무 담당자를 지정하세요.", 146);

  // 좌표와 배치 후보 확인은 현장 검토를 돕는 절차이다. 법정 기재 의무로 표시하지 않는다.
  for (const [i, p] of posts.entries()) {
    const name = `${ROLE[p.role]} ${i + 1} · ${p.stage || "단계 미정"}`;
    const missing = [];
    if (!specified(p.stage)) missing.push("작업 단계");
    if (!specified(p.person)) missing.push("담당자");
    if (!specified(locationOf(p))) missing.push("위치");
    const methodMissing = (p.role !== "commander" || p.directing) && !specified(p.method);
    const needsMethod = p.role === "guide" ? forGuide : p.role === "signal" && forOperation;
    if (methodMissing && !needsMethod) missing.push("신호방법");
    if (missing.length) add(name, "fail", `${missing.join("·")} 누락 또는 미지정`);
    if (methodMissing && needsMethod) add(name, "fail", "해당 단계의 신호방법을 정하세요.", 40);
    const notes = [...new Set(p.issues ?? [])];
    if (p.candidate !== false || notes.length) {
      const candidate = p.candidate !== false ? "배치 후보 · 현장 대조 필요" : "";
      const details = notes.length ? `위치·담당 등 확인 ${notes.length}건 (${notes[0]})` : "";
      note(name, [candidate, details].filter(Boolean).join(" · "), notes);
    }
  }
  if (plan.issues?.length) note("현장 조건", `현장 확인 ${plan.issues.length}건 · ${plan.issues[0]}`, plan.issues);
  if (!checks.length && typeof supplied === "string" && supplied.trim() && (!specified(supplied) || /작업\s*보류/.test(supplied))) {
    add("기재 내용", "warn", "서식에 미확정 사항이 남았습니다. 현장의 인원·위치·신호방법과 대조하세요.");
  }
  if (posts.length && (typeof supplied !== "string" || !supplied.trim())) {
    add("서식 대조", "warn", "역할별 배치를 서식의 신호·유도 항목에도 기재하세요.");
  }
  if (!checks.length) add("기재 확인", "pass", "입력된 조건의 배치 항목을 검토했습니다. 현장 확인이나 작업 승인으로 사용할 수 없습니다.");
  const status = checks.some(c => c.status !== "pass") ? "hold" : "reviewed";
  return { status, approved: false, checks };
}
