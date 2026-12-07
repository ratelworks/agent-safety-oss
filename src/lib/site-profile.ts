/**
 * site-profile.ts
 *
 * 사용자 사업장·현장 SSoT (Single Source of Truth).
 *
 * 한 번 등록한 사업장·현장·직원·장비·수급업체 정보는 모든 94종 양식에서 자동 참조됨.
 *
 * 저장 위치: ~/.agent-safety-oss/profile.jsonld
 *   - 사용자 홈 디렉토리에 영구 저장
 *   - 파일 형식: JSON-LD (그래프 호환)
 *   - 직접 편집 가능
 *
 * 호스트 저장 주입 모드(createSafetyEngine)에서는 파일 대신 주입한 저장을 쓴다 — 회사 프로필(profile/company)과
 * 현장별 프로필(project_profile/<현장 id>)을 따로 저장해, 여러 현장이 한 프로필을 덮어쓰지 않는다.
 *
 * 사용 흐름:
 *   1) register_site_profile 로 사업장 등록
 *   2) register_project 로 현장 등록 (사업장 1개에 현장 여러 개 가능)
 *   3) register_person / register_equipment / register_contractor 추가
 *   4) generate_safety_document(useProfile: true) 시 자동 채움
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { homedir } from "node:os";
import { ensureSecureDir, writeSecureJson } from "./secure-fs.js";
// Issue #5 lateral (2026-05-22) — KST 기준 작성일 자동 채움
import { kstToday } from "./datetime-kst.js";
import { getDocumentSync } from "./graph-nodes-loader.js";
import { computeOshCost, estimateBaseFromContract, matchRateRow, readRateTable } from "./osh-cost.js";
import { currentHost, hostStorageLabel, stableJson, type HostRun } from "../engine/host-context.js";
import { COMPANY_PROFILE_ID } from "../engine/storage.js";

// SAFETY_LOCAL_DIR 환경변수가 있으면 그 디렉토리를 루트로 사용. photo·issue·action·report
// 등 다른 로컬 저장소(corrective-action-storage 의 getSafetyLocalDir)와 동일 정책.
// 테스트·CLI 격리 시 빈 임시 디렉토리를 지정하면 홈 프로필이 새지 않는다.
// 모듈 로드 시점 한 번이 아니라 호출 시점에 평가 — 환경변수 변경이 즉시 반영되게.
function getProfileDir(): string {
  const override = process.env.SAFETY_LOCAL_DIR?.trim();
  return override ? resolve(override) : resolve(homedir(), ".agent-safety-oss");
}
function getProfileFilePath(): string {
  return resolve(getProfileDir(), "profile.jsonld");
}

export interface Site {
  "@id": string;
  "@type": "Site";
  name: string;
  businessNumber: string;
  address: string;
  industryCode?: string;
  industrySubCategory?: string;            // 업종 세분류 (예: 종합건설업 - 토목건축공사업)
  ownerName: string;
  ownerSignature?: string;
  workerCountTotal?: number;
  representativeContact?: string;
  establishedDate?: string;
  headOfficeAddress?: string;              // 본사 주소 (현장과 다른 경우)
  safetyHealthPolicy?: string;             // 안전보건경영방침 본문 (산안법 §14)
  safetyHealthPolicyDate?: string;         // 방침 공표일
  industrialInsuranceNo?: string;          // 산재보험 사업장관리번호
  employmentInsuranceNo?: string;          // 고용보험 사업장관리번호
  iso45001Class?: "iso45001:Workplace";    // ISO 45001 매핑
}

export interface Project {
  "@id": string;
  "@type": "Project";
  site: string;
  name: string;
  contractAmount?: number;
  contractPeriod?: { start: string; end: string };
  constructionType?: string;
  scale?: string;
  address?: string;
  ordererName?: string;
  designerName?: string;
  supervisorName?: string;                 // 감리자명
  workerCount?: { male: number; female: number };
  safetyCostBudget?: number;
  // 인접시설 (굴착·전기·기계작업 시 영향)
  adjacentFacilities?: {
    gas?: { exists: boolean; depth?: string; provider?: string };          // 도시가스 매설
    power?: { exists: boolean; voltage?: string; type?: "overhead" | "underground" };  // 전력선
    waterSupply?: { exists: boolean; depth?: string };                     // 상수도
    sewerage?: { exists: boolean; depth?: string };                        // 하수도
    communication?: { exists: boolean; provider?: string };                // 통신선
    railway?: { exists: boolean; distance?: string };                      // 철도·지하철 인접
    other?: string;
  };
  // 특수적용 (특정 공사·구조 시 추가 의무)
  specialApplications?: {
    apartment?: boolean;                   // 공동주택 (산안기준규칙 §38의 추가 적용)
    psc?: boolean;                         // PSC 구조물 (시공·해체 특별기준)
    asbestos?: boolean;                    // 석면 함유 (석면안전관리법)
    explosive?: boolean;                   // 발파작업 (총포·도검·화약류단속법)
    underwater?: boolean;                  // 수중작업 (잠수기능사 의무)
    radiation?: boolean;                   // 방사선 (원자력안전법)
    confined?: boolean;                    // 밀폐공간 작업 (산안기준규칙 §618~)
  };
  iso45001Class?: "iso45001:Workplace";
}

export interface Person {
  "@id": string;
  "@type": "Person";
  site?: string;
  project?: string;
  name: string;
  role: string;
  title?: string;
  qualification?: string;
  phone?: string;
  email?: string;
  birthDate?: string;
  nationality?: string;                    // 한국 / 베트남 / 중국 ...
  isForeign?: boolean;                     // 외국인 여부 (별도 안내·교육 의무)
  preferredLanguage?: string;              // ko / vi / zh-CN / th / en — TBM 다국어 안내용
  employer?: string;
  employmentType?: "정규" | "계약" | "일용" | "파견" | "도급";
  hireDate?: string;
  // 자격증 (관리감독자·기능공·운전자 자격 검증)
  certifications?: Array<{
    name: string;                          // 산업안전기사 / 굴삭기운전기능사 / 비계기능사 등
    certNo?: string;                       // 자격번호
    issuedBy?: string;                     // 한국산업인력공단
    issuedDate?: string;
    expiresOn?: string;                    // 갱신 의무 자격 (기중기 면허 등)
  }>;
  // 교육이력 (산안법 §29 정기·신규·작업변경·특별교육)
  trainings?: Array<{
    name: string;
    type?: "정기" | "신규" | "작업변경" | "특별" | "관리감독자" | "MSDS";
    date: string;
    hours?: number;
    instructor?: string;
    institution?: string;                  // 위탁기관 (KOSHA·고용노동부 등록기관)
  }>;
  healthChecks?: Array<{
    type: string;                          // 일반 / 특수 / 배치전 / 수시
    date: string;
    result: string;                        // 정상A / 정상B / 요관찰C / 유소견D1/D2
    institution?: string;
  }>;
  signature?: string;
  iso45001Class?: "iso45001:Worker";
}

export interface Equipment {
  "@id": string;
  "@type": "Equipment";
  site?: string;
  project?: string;
  name: string;
  model?: string;
  manufacturer?: string;
  serialNumber?: string;
  ratedCapacity?: string;
  workingRadius?: string;
  installLocation?: string;
  // 안전인증·자율안전확인 (산안법 §84·§89)
  safetyCertType?: "안전인증" | "자율안전확인" | "해당없음";
  safetyCertNo?: string;                   // 안전인증번호
  // 검사이력 (산안법 §93 안전검사)
  safetyInspectionDate?: string;           // 최근 검사일 (legacy 호환)
  safetyInspectionCertNo?: string;         // 최근 검사번호 (legacy 호환)
  inspections?: Array<{
    type: "안전검사" | "정기점검" | "수시점검" | "정밀안전진단";
    date: string;
    result: "합격" | "불합격" | "조건부합격";
    certNo?: string;
    nextDueDate?: string;
    inspector?: string;
  }>;
  // 자격운전자 (자격번호 포함)
  qualifiedOperators?: string[];           // legacy: 이름만
  qualifiedOperatorsDetail?: Array<{
    name: string;
    certName: string;                      // 굴삭기운전기능사 / 기중기운전기능사 등
    certNo: string;
    expiresOn?: string;
  }>;
  iso45001Class?: "iso45001:Workplace";    // 작업장 구성요소
}

export interface Contractor {
  "@id": string;
  "@type": "Contractor";
  project: string;
  name: string;
  ceo: string;
  businessNumber?: string;
  contractAmount?: number;
  scope?: string;                          // 도급 범위 (예: 철근콘크리트 / 토공 / 전기)
  contractPeriod?: { start: string; end: string };
  representativeOnSite?: string;
  workerCount?: number;
  safetyManagerName?: string;
  safetyManagerCertNo?: string;            // 안전관리자 자격번호
  // 안전관리비 분담 (산안법 §72·하도급법)
  safetyCostShareRate?: number;            // 분담률 (0.0 ~ 1.0)
  safetyCostShareAmount?: number;          // 분담 금액 (원)
  subcontractRate?: number;                // 전체 도급률 (이중·삼중 도급 추적)
  // 도급단계
  contractTier?: 1 | 2 | 3;                // 1=원도급, 2=하도급, 3=재하도급
  iso45001Class?: "iso45001:Workplace";
}

export interface Profile {
  "@context": {
    "@vocab": "https://agent-safety-oss/vocab/profile#";
  };
  _meta: {
    version: string;
    createdAt: string;
    updatedAt: string;
    description: string;
  };
  sites: Site[];
  projects: Project[];
  persons: Person[];
  equipments: Equipment[];
  contractors: Contractor[];
}

const EMPTY_PROFILE: Profile = {
  "@context": {
    "@vocab": "https://agent-safety-oss/vocab/profile#",
  },
  _meta: {
    version: "0.1.0",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    description: "사용자 SSoT — 사업장·현장·직원·장비·수급업체 정보. 94종 양식이 자동 참조.",
  },
  sites: [],
  projects: [],
  persons: [],
  equipments: [],
  contractors: [],
};

// 교차 검증: cache key 를 path 로 변경.
// SAFETY_LOCAL_DIR env 변경 시 cache 가 stale 한 path 의 profile 을 그대로 반환하던
// 회귀 해소. Map<path, Profile> 으로 path-aware cache. invalidateProfileCache 는
// 전체 clear (보수적 — 한 path 만 무효화하고 싶으면 cache.delete(path) 사용 가능).
const profileCache: Map<string, Profile> = new Map();

export async function loadProfile(): Promise<Profile> {
  const host = currentHost();
  if (host) return hostLoadProfile(host);
  const path = getProfileFilePath();
  const cached = profileCache.get(path);
  if (cached) return cached;
  try {
    const txt = await readFile(path, "utf8");
    const parsed: Profile = JSON.parse(txt);
    profileCache.set(path, parsed);
    return parsed;
  } catch (err) {
    return EMPTY_PROFILE;
  }
}

export async function saveProfile(profile: Profile): Promise<void> {
  const host = currentHost();
  if (host) return hostSaveProfile(host, profile);
  await ensureSecureDir(getProfileDir());
  profile._meta.updatedAt = new Date().toISOString();
  const path = getProfileFilePath();
  await writeSecureJson(path, profile);
  profileCache.set(path, profile);
}

export function invalidateProfileCache(): void {
  // 호스트 모드는 이 캐시를 쓰지 않는다 — 단독 사용의 캐시를 건드리지 않는다
  if (currentHost()) return;
  profileCache.clear();
}

export function getProfilePath(): string {
  if (currentHost()) return hostStorageLabel("profile");
  return getProfileFilePath();
}

// ── 호스트 저장 주입 모드 — 회사 프로필 / 현장별 프로필 ──

/** 회사 프로필 기록 (profile/company): 사업장, 현장에 속하지 않은 인력·장비 */
interface CompanyProfileRecord {
  "@context": Profile["@context"];
  _meta: Profile["_meta"];
  sites: Site[];
  persons: Person[];
  equipments: Equipment[];
  contractors: Contractor[];
}

/** 현장별 프로필 기록 (project_profile/<현장 id>): 현장 정보와 그 현장의 인력·장비·수급업체 */
interface ProjectProfileRecord {
  projectId: string;
  project?: Project;
  persons: Person[];
  equipments: Equipment[];
  contractors: Contractor[];
  updatedAt: string;
}

interface CompanyPart {
  sites: Site[];
  persons: Person[];
  equipments: Equipment[];
  contractors: Contractor[];
}

interface ProjectPart {
  project?: Project;
  persons: Person[];
  equipments: Equipment[];
  contractors: Contractor[];
}

const PROFILE_VOCAB = "https://agent-safety-oss/vocab/profile#";
/** TBM 문서 — 진행자(관리감독자) 칸을 프로필에서 채우는 문서 */
const TBM_DOC_ID = "daily_tbm";
const PROFILE_DESCRIPTION = "사용자 SSoT — 사업장·현장·직원·장비·수급업체 정보. 94종 양식이 자동 참조.";

async function hostProjectRecords(host: HostRun): Promise<Array<{ id: string; value: ProjectProfileRecord }>> {
  const scope = host.scopeProjectId;
  if (scope) {
    const one = await host.get<ProjectProfileRecord>("project_profile", scope);
    return one ? [{ id: scope, value: one }] : [];
  }
  return host.list<ProjectProfileRecord>("project_profile");
}

async function hostLoadProfile(host: HostRun): Promise<Profile> {
  const company = await host.get<CompanyProfileRecord>("profile", COMPANY_PROFILE_ID);
  const projects = await hostProjectRecords(host);
  const now = host.nowIso();
  return {
    "@context": { "@vocab": PROFILE_VOCAB },
    _meta: company?._meta ?? { version: "0.1.0", createdAt: now, updatedAt: now, description: PROFILE_DESCRIPTION },
    sites: [...(company?.sites ?? [])],
    projects: projects.map((r) => r.value.project).filter((p): p is Project => Boolean(p)),
    persons: [...(company?.persons ?? []), ...projects.flatMap((r) => r.value.persons ?? [])],
    equipments: [...(company?.equipments ?? []), ...projects.flatMap((r) => r.value.equipments ?? [])],
    contractors: [...(company?.contractors ?? []), ...projects.flatMap((r) => r.value.contractors ?? [])],
  };
}

/** 프로필을 회사 몫과 현장 몫으로 나눈다 — 현장에 속한 것(project 칸)은 그 현장 기록으로 */
function splitProfile(profile: Profile): { company: CompanyPart; projects: Map<string, ProjectPart> } {
  const company: CompanyPart = { sites: [...(profile.sites ?? [])], persons: [], equipments: [], contractors: [] };
  const projects = new Map<string, ProjectPart>();
  const part = (id: string): ProjectPart => {
    let found = projects.get(id);
    if (!found) {
      found = { persons: [], equipments: [], contractors: [] };
      projects.set(id, found);
    }
    return found;
  };
  for (const project of profile.projects ?? []) part(project["@id"]).project = project;
  for (const person of profile.persons ?? []) (person.project ? part(person.project).persons : company.persons).push(person);
  for (const equipment of profile.equipments ?? []) (equipment.project ? part(equipment.project).equipments : company.equipments).push(equipment);
  for (const contractor of profile.contractors ?? []) (contractor.project ? part(contractor.project).contractors : company.contractors).push(contractor);
  return { company, projects };
}

function companyPartOf(record: CompanyProfileRecord | undefined): CompanyPart {
  return {
    sites: record?.sites ?? [],
    persons: record?.persons ?? [],
    equipments: record?.equipments ?? [],
    contractors: record?.contractors ?? [],
  };
}

function projectPartOf(record: ProjectProfileRecord): ProjectPart {
  return {
    project: record.project,
    persons: record.persons ?? [],
    equipments: record.equipments ?? [],
    contractors: record.contractors ?? [],
  };
}

/**
 * 바뀐 몫만 쓴다. 현장으로 고정한 실행은 회사 몫과 다른 현장 몫을 바꾸지 않는다(바꾸려 하면 거절).
 * 지금 프로필에서 빠진 현장은 현장별 프로필을 지운다.
 */
async function hostSaveProfile(host: HostRun, profile: Profile): Promise<void> {
  const existingCompany = await host.get<CompanyProfileRecord>("profile", COMPANY_PROFILE_ID);
  const existingProjects = await hostProjectRecords(host);
  const { company, projects } = splitProfile(profile);
  const scope = host.scopeProjectId;
  const now = host.nowIso();

  if (stableJson(companyPartOf(existingCompany)) !== stableJson(company)) {
    if (scope) {
      host.raise("scope_mismatch", "현장으로 고정한 실행은 회사 프로필(사업장, 현장에 속하지 않은 인력·장비)을 바꾸지 않습니다.");
    }
    const meta = existingCompany?._meta ?? profile._meta ?? { version: "0.1.0", createdAt: now, updatedAt: now, description: PROFILE_DESCRIPTION };
    const record: CompanyProfileRecord = {
      "@context": { "@vocab": PROFILE_VOCAB },
      _meta: { ...meta, updatedAt: now },
      ...company,
    };
    host.put("profile", COMPANY_PROFILE_ID, record);
  }

  const existingById = new Map(existingProjects.map((r) => [r.id, r.value]));
  for (const [projectId, part] of projects) {
    if (scope && projectId !== scope) {
      host.raise("scope_mismatch", "현장으로 고정한 실행은 다른 현장의 프로필을 바꾸지 않습니다.");
    }
    const existing = existingById.get(projectId);
    if (existing && stableJson(projectPartOf(existing)) === stableJson(part)) continue;
    const record: ProjectProfileRecord = { projectId, ...part, updatedAt: now };
    host.put("project_profile", projectId, record);
  }
  for (const projectId of existingById.keys()) {
    if (!projects.has(projectId)) host.remove("project_profile", projectId);
  }
  if (profile._meta) profile._meta.updatedAt = now;
}

// 헬퍼 — IRI 자동 생성
export function makeId(type: "site" | "project" | "person" | "equipment" | "contractor", name: string): string {
  const slug = name.replace(/\s+/g, "_").replace(/[(){}.,/\\]/g, "").slice(0, 50);
  return `${type}:${slug}`;
}

// 핵심 — docId + draft 보강 (자동 채움)
export function autoFillFromProfile(
  draft: Record<string, unknown>,
  options: {
    siteId?: string;
    projectId?: string;
    profile: Profile;
    docId: string;
  },
): { draft: Record<string, unknown>; appliedFields: string[] } {
  const { profile, siteId, projectId, docId } = options;
  const draftCopy = { ...draft };
  const applied: string[] = [];

  const site = siteId ? profile.sites.find((s) => s["@id"] === siteId) : profile.sites[0];
  const project = projectId
    ? profile.projects.find((p) => p["@id"] === projectId)
    : profile.projects.find((p) => p.site === site?.["@id"]);

  if (!site && !project) return { draft: draftCopy, appliedFields: [] };

  const fillIfEmpty = (key: string, value: unknown): void => {
    if (draftCopy[key] === undefined || draftCopy[key] === null || draftCopy[key] === "") {
      draftCopy[key] = value;
      applied.push(key);
    }
  };

  // 사업장 / 현장 메타 (모든 docId 공통)
  if (site) {
    fillIfEmpty("siteName", project?.name ?? site.name);
    fillIfEmpty("businessNumber", site.businessNumber);
    fillIfEmpty("address", project?.address ?? site.address);
    fillIfEmpty("industryCode", site.industryCode ?? "");
    fillIfEmpty("principalName", site.ownerName);
    fillIfEmpty("ownerName", site.ownerName);
    fillIfEmpty("department", `${site.name} ${docId.startsWith("work_permit") ? "안전관리팀" : "안전관리부서"}`);
  }
  if (project) {
    fillIfEmpty("projectName", project.name);
    // projectInfo 합성도 사용자가 draftCopy 에 명시한 값 우선.
    // normalizeDraftAliases 가 metadata.{projectName,contractAmount,contractPeriod} 를
    // draft 로 옮겼다면 그 값으로 합성. profile stale 값이 표에 박히는 회귀 방지.
    const projName = (draftCopy.projectName as string | undefined) ?? project.name;
    const projAmount = draftCopy.contractAmount ?? project.contractAmount;
    const projPeriodStr =
      typeof draftCopy.contractPeriod === "string"
        ? draftCopy.contractPeriod
        : project.contractPeriod
          ? `${project.contractPeriod.start}~${project.contractPeriod.end}`
          : "";
    fillIfEmpty("projectInfo", `${projName}, ${projAmount ?? ""}원, ${projPeriodStr}`);
    fillIfEmpty("contractAmount", project.contractAmount);
    fillIfEmpty("contractPeriod", project.contractPeriod ? `${project.contractPeriod.start} ~ ${project.contractPeriod.end}` : undefined);
    fillIfEmpty("constructionType", project.constructionType);
    fillIfEmpty("constructionScale", project.scale);
    fillIfEmpty("siteAddress", project.address ?? site?.address);
    fillIfEmpty("workerCount", project.workerCount ? `남 ${project.workerCount.male} + 여 ${project.workerCount.female} = ${project.workerCount.male + project.workerCount.female}명` : undefined);
  }

  // 사업장 1개 + 현장 1개면 site·project 매칭 무시 (느슨한 매칭)
  const looseMatch = profile.sites.length <= 1 && profile.projects.length <= 1;
  const personMatchesContext = (p: Person): boolean => {
    if (looseMatch) return true;
    if (p.site === site?.["@id"]) return true;
    if (p.project === project?.["@id"]) return true;
    return false;
  };

  // 작성자 = 안전관리자 (Person role=안전관리자)
  const safetyManager = profile.persons.find(
    (p) => (p.role.includes("안전관리자") || p.role.includes("보건관리자")) && personMatchesContext(p),
  );
  if (safetyManager) {
    fillIfEmpty("compiler", `${safetyManager.name} (${safetyManager.role})`);
    fillIfEmpty("compilerSign", `${safetyManager.name} (서명)`);
    fillIfEmpty("compiler_sign", `${safetyManager.name} (서명)`);
    fillIfEmpty("safetyChecker_name", `${safetyManager.name} (${safetyManager.role}, 서명)`);
    fillIfEmpty("safetyChecker_dept", `${site?.name} ${safetyManager.role}`);
    fillIfEmpty("measurer", safetyManager.name);
  }

  // 관리감독자
  const supervisors = profile.persons.filter(
    (p) => p.role.includes("관리감독자") && personMatchesContext(p),
  );
  const supervisor = supervisors[0];
  if (supervisor) {
    fillIfEmpty("supervisor_sign", `${supervisor.name} (서명)`);
    fillIfEmpty("supervisorSign", `${supervisor.name} (서명)`);
  }
  // TBM 진행자 — 등록된 관리감독자가 한 명일 때만 채운다(둘 이상이면 그 날 누가 진행하는지 모른다)
  if (docId === TBM_DOC_ID && supervisors.length === 1) fillIfEmpty("presenter", supervisor.name);

  // 사업주 / 현장소장 / 안전보건관리책임자
  const principal = profile.persons.find(
    (p) =>
      (p.role.includes("현장소장") ||
       p.role.includes("안전보건관리책임자") ||
       p.role.includes("사업주")) &&
      personMatchesContext(p),
  );
  if (principal) {
    fillIfEmpty("principal_sign", `${principal.name} (${principal.role}, 서명)`);
    fillIfEmpty("principalSign", `${principal.name} (${principal.role}, 서명)`);
    fillIfEmpty("approver_name", `${principal.name} (${principal.role}, 서명)`);
  }

  // 근로자대표
  const workerRep = profile.persons.find(
    (p) => p.role.includes("근로자대표") && personMatchesContext(p),
  );

  // 결재선 자동 구성 (사업주/관리감독자/근로자대표).
  // name·title 은 profile 로 자동 채우되, signed·date 는 명시적 결재 절차 전까지 미입력 상태로 둔다.
  // signed:true 자동 표기는 "결재 완료" 인상을 유발해 실 결재 전 문서 효력을 오인하게 만든다.
  // 사용자가 실 결재 후 별도 입력 (draft.approvalChain 명시 또는 update_approval 도구) 으로 서명·일자 표기.
  if (!draftCopy.approvalChain && (principal || supervisor || workerRep)) {
    const chain: any[] = [];
    if (principal) chain.push({ role: "사업주", name: principal.name, title: principal.title ?? principal.role, signed: false, date: undefined });
    if (supervisor) chain.push({ role: "관리감독자", name: supervisor.name, title: supervisor.title ?? supervisor.role, signed: false, date: undefined });
    if (workerRep) chain.push({ role: "근로자대표", name: workerRep.name, title: workerRep.title ?? workerRep.role, signed: false, date: undefined });
    if (chain.length > 0) {
      draftCopy.approvalChain = chain;
      applied.push("approvalChain");
    }
  }

  // 작성 일자 (오늘 KST — Issue #5 lateral)
  fillIfEmpty("compileDate", kstToday());

  // 안전보건관리비 — 자동 계산 (산안법 §72 + 건설업 산업안전보건관리비 계상 및 사용기준 제4조·별표 1)
  // 요율·기초액은 관리비 사용계획서 문서 노드의 calculationBasis.rateTable 에서 읽는다 (코드에 요율을 두지 않는다).
  // 공사 종류를 별표 1 공사종류로 판별하지 못하면 요율·총액은 채우지 않는다 (추측 금지).
  if (project && (docId === "safety_health_mgmt_cost_plan" || docId === "construction_safety_management_plan")) {
    const contract = project.contractAmount ?? 0;
    const hasBudget = typeof project.safetyCostBudget === "number" && project.safetyCostBudget > 0;
    if (hasBudget || contract > 0) {
      const calcBase = hasBudget ? (project.safetyCostBudget as number) : estimateBaseFromContract(contract);
      fillIfEmpty(
        "calcBaseAmount",
        hasBudget ? `${calcBase}원` : `${calcBase}원 (대상액 불명확 — 총공사금액의 10분의 7, 고시 제4조제1항제3호)`,
      );
      const row = matchRateRow(project.constructionType, readRateTable(getDocumentSync("safety_health_mgmt_cost_plan")));
      if (row) {
        const r = computeOshCost(row, calcBase, { baseEstimated: !hasBudget });
        fillIfEmpty(
          "applicableRate",
          r.fixedAmount > 0
            ? `${r.ratePercent}% + 기초액 ${r.fixedAmount}원 (${r.type}, 대상액 ${r.bracket})`
            : `${r.ratePercent}% (${r.type}, 대상액 ${r.bracket})`,
        );
        fillIfEmpty("totalCost", `${r.total}원`);
      }
    }
  }

  return { draft: draftCopy, appliedFields: applied };
}
