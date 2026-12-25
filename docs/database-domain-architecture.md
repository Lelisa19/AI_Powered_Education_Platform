# Database Domain Architecture

- **Purpose**: Establish the conceptual database domain boundaries, dependencies, control-plane vs. tenant data-plane ownership classification, and module mapping for the AI-Powered Educational Management & Learning Assistant prior to Prisma schema and SQL migration authoring.
- **Scope**: Backend PostgreSQL database across all five frontend role portals (`PLATFORM_ADMIN`, `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT`), core security/infrastructure layers, and reserved Phase 2 backend stub modules (`ai`, `analytics`, `groups`, `live-classes`, `notifications`, `recordings`, `report-cards`, `support`, `audit-logs`).
- **Source Files Inspected**:
  - `README.md`, `package.json`
  - Authored Stage 1.3 backend baseline (`backend/package.json`, `backend/tsconfig.json`, `backend/prisma.config.ts`, `backend/prisma/schema.prisma` with `55` Release 1 models) plus remaining `0B` backend implementation stubs: `backend/prisma/seed/*.ts`, `backend/src/database/{database-health,prisma-client,tenant-context,transaction}.ts`, `backend/src/events/*`, `backend/src/middleware/*`, `backend/src/security/*`, and all 28 domain folders under `backend/src/modules/*` (`0B` stubs)
  - All six Step 8.6B contract specifications under `docs/`: `shared-api-standards.md`, `shared-domain-and-dto-contracts.md`, `cross-role-endpoint-contracts.md`, `authorization-and-rls-contract.md`, `lifecycle-and-state-transitions.md`, `cross-role-contract-consistency-and-open-decisions.md`
  - Frontend types, constants, schemas, and services in `frontend/src/constants/permissions.ts`, `frontend/src/services/api/api-endpoints.ts`, and role/feature modules under `frontend/src/modules/`
- **Approved Decisions Incorporated**: Decisions A (Canonical `CourseOffering` & `OfferingInstructor`), B (Integer minor-unit finance + ISO-4217 `currency`), C (`payments.create` / `payments.read` separation), D (Canonical `{ items, pagination }` contract), E (Server-derived tenant identity + `ENABLE`/`FORCE ROW LEVEL SECURITY` + tenant-aware FKs + split non-`BYPASSRLS` service & worker DB roles), F (Academic period/enrollment lifecycle separation + optional period binding for `SKILL_BASED`/`STANDALONE` + historical read-only student access), **`PROD-01`–`PROD-09` (APPROVED)**, **`ARCH-01`–`ARCH-07` (APPROVED)**, and **`C1`–`C4` / `E1`–`E3` (APPROVED)**.
- **Unresolved / Deferred Scope**: Only Phase 2 scope extensions tracked in Section 7 (`invoices`, refunds, school-level audit log/support UIs, AI embedding model & vector dimension choices deferred to Release 2 per `PROD-08` & `ARCH-07`).
- **Revision Status**: Step 8.6D Stage 1.3.1.3 Verified Specification (`2026-12-25`). Completed Step 8.6C decisions (`PROD-01`–`PROD-09`, `ARCH-01`–`ARCH-07`) and Stage 1.2–1.3.1.3 Prisma `7.10.1` schema (`55` Release 1 models) + backend toolchain/config, generated client capability, and schema/TS checks; Stage 2 SQL migrations, PostgreSQL bootstrap, roles/grants, RLS policies, DB constraints/triggers, `SECURITY DEFINER` RPCs, and Express runtime services remain unimplemented.

---

## 1. Repository & Stub Inspection Baseline

Inspection of `C:\dev\AI_Powered_Education_Platform` confirms:

1. **Root Configuration**: `package.json` (`185B`), `README.md` (`7015B`), and `.gitignore` (updated in Stage 1.3/1.3.1) exist; `.editorconfig`, `.env.example`, and `docker-compose.yml` remain initial placeholder files.
2. **Backend State**: Stage 1.3 authored and verified the Prisma foundation files under `C:\dev\AI_Powered_Education_Platform\backend\` (`package.json`, `package-lock.json`, `tsconfig.json`, `prisma.config.ts`, `prisma/schema.prisma` with `55` Release 1 models, and gitignored generated client output under `src/generated/prisma/`). No `backend/prisma/migrations` directory exists, and all runtime implementation files (`backend/prisma/seed/*.ts`, `backend/src/database/*.ts`, `backend/src/events/*.ts`, `backend/src/middleware/*.ts`, `backend/src/security/*.ts`, and all 28 domain folders under `backend/src/modules/`) remain `0B` empty stubs pending Stage 2+.
3. **Frontend & Contract Baseline**: All role portals (`platform-admin`, `tenants`, `domains`, `onboarding`, `settings`, `support`, `school-admin`, `website-builder`, `academic`, `programs-courses`, `students`, `enrollment`, `teachers`, `accountants`, `student-portal`) are implemented against mocked/planned endpoints, consolidated in the six Step 8.6B documents.

---

## 2. Control-Plane vs. Tenant Data-Plane Classification

A foundational architectural rule (Decision E) is separating **globally owned control-plane entities** from **strictly tenant-owned school data-plane entities**. Do **not** add synthetic or meaningless `tenant_id` columns to global records merely to force uniform composite foreign keys.

### Tier 1 — Strictly Global Control-Plane Tables (No `tenant_id` Column)
Owned by the SaaS platform itself and accessed strictly via the dedicated **`edu_platform_service`** (`NOBYPASSRLS`) role on authenticated Platform Admin paths (`edu_school_runtime` holds zero grants on Tier 1 tables):
- `tenants`
- `platform_admins`
- `platform_admin_credentials`
- `platform_admin_restricted_permissions`
- `platform_admin_invitations`
- `platform_settings` (singleton configuration row)
- `platform_auth_sessions` (stateful SHA-256 session hashes per approved `ARCH-01`)
- `platform_password_reset_tokens` (separate Tier 1 single-use SHA-256 password reset tokens for `ACTIVE` `PLATFORM_ADMIN` accounts per approved `E1`–`E3`)

### Tier 2 — Global / Cross-Tenant Bridged Tables (Direct `tenant_id` Reference Without School Operational Data)
These entities exist at the platform boundary or link global actors to a tenant:
- `domains`: Global host-to-tenant routing registry (`edu_platform_service` writes; `edu_school_runtime` holds read-only host lookup grants for verified/active domain resolution behind same-origin reverse proxy per `ARCH-05`). Holds `tenant_id UUID NULL REFERENCES tenants(id)` (`NULL` when `classification = 'PLATFORM'` or unattached custom domain; `NOT NULL` when bound to a school).
- `primary_admin_invitations`: Onboarding invitation initiated by Platform Admin to bootstrap a school's first `SCHOOL_ADMIN`. Links `tenant_id UUID NOT NULL REFERENCES tenants(id)` and records `accepted_by_user_id` upon activation inside the school tenant via `edu_school_runtime` (`edu_platform_service` holds zero direct `users` grants per `ARCH-06`).
- `school_onboarding_states`: Non-PII milestone projection (`tenant_id UUID PRIMARY KEY REFERENCES tenants(id)`) updated atomically as onboarding stages complete (profile initialized, academic structure initialized, staff invited, website published). Enforces **`ENABLE` + `FORCE ROW LEVEL SECURITY` dual policy** (`CURRENT_USER = 'edu_platform_service'` OR `tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid` for school-side updates / trigger sync per `ARCH-06`) so `edu_school_runtime` cannot read or mutate another school's onboarding state!
- `platform_audit_logs`: Platform control-plane immutable audit trail (`REVOKE UPDATE, DELETE` on runtime roles). Holds optional nullable `target_tenant_id UUID NULL REFERENCES tenants(id)` for cross-tenant provenance without coupling audit immutability to tenant deletion.
- `support_tickets` & `support_ticket_messages`: Cross-role support bridge (`tenant_id UUID NOT NULL REFERENCES tenants(id)`). Enforces `ENABLE` + `FORCE ROW LEVEL SECURITY` so school requests (`edu_school_runtime`) see strictly `tenant_id = app.current_tenant_id`, while `edu_platform_service` invokes tightly locked `platform_rpc.*` `SECURITY DEFINER` RPCs guarded by PostgreSQL-authenticated role checks (`CURRENT_USER = 'edu_support_rpc_owner'`), **never** client-set GUCs (detailed in [postgresql-rls-security-architecture.md](./postgresql-rls-security-architecture.md)).
- `outbox_events`: Consolidated transactional outbox & asynchronous job table (`background_jobs` consolidated here per approved `ARCH-04` to prevent duplicate job systems; `tenant_id UUID NULL REFERENCES tenants(id)` — `NULL` only for platform-global jobs, mandatory `NOT NULL` UUID for all school-scoped jobs, zero sensitive PII/financial payloads). HTTP `edu_school_runtime` holds `INSERT`-only (or strictly RLS-scoped) access and never claims cross-tenant events; dedicated **`edu_worker_runtime`** (`NOBYPASSRLS`) polls using `FOR UPDATE SKIP LOCKED` and restores `withTenantTransaction(event.tenantId)` before touching school data.

### Tier 3 — Strictly Tenant-Owned School Data-Plane Tables
Every school operational table MUST carry:
- `tenant_id UUID NOT NULL REFERENCES tenants(id)`
- `CONSTRAINT uq_<table>_tenant_id UNIQUE (tenant_id, id)`
- Composite foreign keys `(tenant_id, <ref_id>) REFERENCES <parent>(tenant_id, id)` for every tenant-owned relationship
- `ALTER TABLE <table> ENABLE ROW LEVEL SECURITY;` and `ALTER TABLE <table> FORCE ROW LEVEL SECURITY;`

### Identity Separation Decision: `platform_admins` vs. School `users`
Rather than mixing global platform operators and school users into a single `users` table with nullable `tenant_id`:
- **`platform_admins`** holds strictly Tier-1 platform accounts (`accountType = 'PLATFORM'`, DTO `tenantId = null`).
- **`users`** (`school_users` conceptually; table name `users`) holds strictly Tier-3 school accounts (`accountType = 'SCHOOL'`, mandatory `tenant_id UUID NOT NULL`, `ENABLE`/`FORCE ROW LEVEL SECURITY`).

**Why this separation is safer than a mixed nullable-`tenant_id` `users` table**:
1. Eliminates nullable `tenant_id` exceptions inside school `users` RLS policies.
2. Enforces per-school email uniqueness (`UNIQUE (tenant_id, email_normalized)`): the same email address can belong to accounts at School A and School B independently with zero cross-school collision or enumeration.
3. Guarantees database-level structural impossibility for a school account or composite FK `(tenant_id, user_id)` to reference a platform administrator, or for school credentials to elevate onto a `PLATFORM` domain.

---

## 3. Complete 17-Domain Catalog and Backend Module Mapping

| # | Domain Name | Core Tables / Entities | Classification | Mapped `backend/src/modules/*` Stubs | Consuming Roles |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Platform Administration** | `platform_admins`, `platform_admin_credentials`, `platform_admin_restricted_permissions`, `platform_admin_invitations`, `platform_settings`, `platform_auth_sessions`, `platform_password_reset_tokens` | Tier 1 (Global) | `platform-admin` | `PLATFORM_ADMIN` |
| **2** | **Tenant & School Identity** | `tenants`, `domains`, `primary_admin_invitations` (Tier 1/2); `school_onboarding_states` (Tier 2 dual-RLS); `school_profiles`, `school_settings`, `school_websites`, `school_media_assets` (Tier 3) | Tier 1/2 + Tier 3 | `tenants`, `domains`, `onboarding`, `website` | `PLATFORM_ADMIN`, `SCHOOL_ADMIN`, Public tenant landing |
| **3** | **Authentication & Authorization** | `users`, `user_credentials`, `user_roles`, `user_permissions`, `staff_invitations`, `school_auth_sessions`, `school_password_reset_tokens` | Tier 3 (School) | `authentication`, `roles-permissions`, `users`, `invitations`, `src/security/*` | All authenticated roles (Platform via Domain 1 auth tables) |
| **4** | **School Staff** | `teacher_profiles` (1:1 subtype over `users`), staff projections via Domain 3 (`users` + `user_roles`) | Tier 3 (School) | `teachers` | `SCHOOL_ADMIN`, `TEACHER` (self read context) |
| **5** | **Students** | `students` (1:1 subtype over `users` with inline registration decision columns) | Tier 3 (School) | `students` | `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT` (lookup-scoped/full per perms), `TEACHER` (`students.read` roster), `STUDENT` (self) |
| **6** | **Academic Structure** | `academic_years`, `academic_terms`, `academic_classes`, `academic_sections` | Tier 3 (School) | `academic` | `SCHOOL_ADMIN`, `TEACHER` (read), `STUDENT` (read enrolled placement) |
| **7** | **Programs & Courses** | `programs`, `courses`, `program_courses` | Tier 3 (School) | `academic` (or `catalog`) | `SCHOOL_ADMIN`, `TEACHER` (read), `STUDENT` (enrolled + optional pre-enrollment) |
| **8** | **Course Offerings & Instructor Membership** | `course_offerings` (`offeringId`), `offering_instructors` (`teacherAssignmentId`) | Tier 3 (School) | `teacher-assignments` (target: offerings + memberships) | `SCHOOL_ADMIN`, `TEACHER` (assigned offerings), `STUDENT` (via enrollment derivation) |
| **9** | **Enrollments** | `student_enrollments`, `enrollment_section_transfers`, `program_change_requests` | Tier 3 (School) | `enrollment` | `SCHOOL_ADMIN`, `TEACHER` (derived roster), `STUDENT` (self history read-only) |
| **10** | **Coursework & Submissions** | `coursework_assignments`, `assignment_submissions` | Tier 3 (School) | `assignments`, `learning` | `TEACHER` (co-instructor shared edit), `STUDENT` (submit while `ACTIVE` enrollment + `ACTIVE` period) |
| **11** | **Assessments & Results** | `assessments`, `assessment_results`, `assessment_grade_revisions` | Tier 3 (School) | `assessments`, `grading` | `TEACHER` (author/score/publish), `STUDENT` (`resultsPublished = true` self-only) |
| **12** | **Attendance** | `attendance_sessions`, `attendance_records`, `attendance_revisions` (`Class 1` mandatory audit log per `PROD-04`) | Tier 3 (School) | `attendance` | `TEACHER` (mark/correct active term with reason & revision log; post-completion requires separate authorized exceptional process), `STUDENT` (self history if `account_status === 'ACTIVE'`), authorized staff (`SCHOOL_ADMIN`) |
| **13** | **Announcements** | `course_announcements`, `announcement_revisions` | Tier 3 (School) | `announcements` | `TEACHER` (draft/publish/archive), `STUDENT` (`PUBLISHED` only) |
| **14** | **Finance & Payments** | `fee_assignments`, `payments`, `payment_verifications`, `idempotency_records`, *(reserved: `invoices`)* | Tier 3 (School) | `payments`, `finance`, `accountants` | `SCHOOL_ACCOUNTANT` (create/verify/reject/read), `SCHOOL_ADMIN` (read-only oversight), `STUDENT` (self read-only) |
| **15** | **Receipts & Storage Metadata** | `payment_receipts` *(private S3/MinIO bucket/keys separated strictly from public branding `school_media_assets` per `ARCH-03`)* | Tier 3 (School) | `receipts`, `src/config/storage.ts` | `SCHOOL_ACCOUNTANT` (upload/view), `SCHOOL_ADMIN` (read-only view per `payments.read`); **hidden from `STUDENT` & create-only lookup** |
| **16** | **Audit History & Support** | `platform_audit_logs` (Tier 2), `school_audit_logs` (Tier 3 reserved), `support_tickets`, `support_ticket_messages` (Tier 2 dual-RLS) | Tier 2 / Tier 3 | `audit-logs`, `support` | `PLATFORM_ADMIN`; future `SCHOOL_ADMIN` scoped audit/support |
| **17** | **Background Jobs, Notifications & AI Retrieval** | `outbox_events` *(consolidated `ARCH-04` Release 1 polling outbox replacing separate `background_jobs`)*; Release 2 deferred (`PROD-08`/`ARCH-07`): `notifications`, PostgreSQL `pgvector` `ai_knowledge_documents`, `ai_document_chunks`, `ai_conversations`, `ai_messages` | Tier 2 (`outbox_events`) / Tier 3 (Release 2) | `src/events/*`, `notifications`, `ai` | `edu_worker_runtime` & `edu_platform_service` workers; Release 2 `TEACHER`/`STUDENT`/`SCHOOL_ADMIN` (AI & notifications) |

> **Reserved Phase 2 Stubs Accounted For**: Per approved `PROD-08` and `ARCH-07`, **zero AI tables/functions or Phase 2 operational tables** (`analytics`, `groups`, `live-classes`, `notifications`, `recordings`, `report-cards`, `ai`) are created in Release 1. Domain 17 implements strictly `outbox_events` for Release 1 (`ARCH-04`), while preserving conceptual alignment for Release 2 PostgreSQL `pgvector` AI tables (`ARCH-07`). Note that `groups` (if adopted later for student cohorts/batches) would become an optional dimension on `course_offerings`.

---

## 4. Domain Boundaries and Dependency Rules

Strict **acyclic dependency layering** prevents circular foreign keys, simplifies PostgreSQL RLS policy evaluation, and establishes deterministic migration & seeding order:

```mermaid
flowchart TD
    D1["D1: Platform Admin (Tier 1 Global)"] --> D2["D2: Tenants & Domains (Tier 1/2)"]
    D1 --> D16["D16: Audit & Support (Tier 2/3)"]
    D2 --> D3["D3: School Auth, Users & RBAC (Tier 3)"]
    D2 --> D6["D6: Academic Structure (Tier 3)"]
    D3 --> D4["D4: School Staff / Teacher Profiles (Tier 3)"]
    D3 --> D5["D5: Students (Tier 3)"]
    D6 --> D7["D7: Programs & Courses (Tier 3)"]
    D6 --> D8["D8: CourseOfferings & OfferingInstructors (Tier 3)"]
    D7 --> D8
    D4 --> D8
    D5 --> D9["D9: Student Enrollments & Transfers (Tier 3)"]
    D6 --> D9
    D7 --> D9
    D8 --> D10["D10: Coursework & Submissions (Tier 3)"]
    D9 --> D10
    D8 --> D11["D11: Assessments & Results (Tier 3)"]
    D9 --> D11
    D8 --> D12["D12: Attendance Sessions & Records (Tier 3)"]
    D9 --> D12
    D8 --> D13["D13: Course Announcements (Tier 3)"]
    D5 --> D14["D14: Fee Assignments, Payments & Verifications (Tier 3)"]
    D9 -. "optional enrollment link" .-> D14
    D6 -. "optional year link" .-> D14
    D14 --> D15["D15: Payment Receipts & Storage Metadata (Tier 3)"]
    D8 --> D17["D17: Outbox, Notifications & AI Retrieval (Tier 2/3)"]
    D10 --> D17
    D14 --> D17
```

### Mandatory Cross-Domain Integrity Rules

1. **Identity -> Tenant Binding**: Domain 3 (`users`, `user_roles`, `user_permissions`), Domain 4 (`teacher_profiles`), and Domain 5 (`students`) never reference `platform_admins`. All school users originate strictly inside a single `tenant_id`.
2. **Offerings Bridge Academic Structure & Catalog to LMS**: Domains 10–13 (`Coursework`, `Assessments`, `Attendance`, `Announcements`) depend strictly on **`D8.CourseOffering` (`offeringId`)** and **`D9.StudentEnrollment` (`enrollmentId`)** — **never** on `D8.OfferingInstructor` (`teacherAssignmentId`).
3. **Enrollment Is the Sole Source of Student Academic Scope**: Domains 10–12 (`Submissions`, `AssessmentResults`, `AttendanceRecords`) derive authorized students strictly from `D9.StudentEnrollment` matching `CourseOffering` scope and tenant (`(tenant_id, student_id, enrollment_id)`).
4. **Finance Isolation from LMS & Admin Profiles**: Domain 14 (`fee_assignments`, `payments`, `payment_verifications`) and Domain 15 (`payment_receipts`) depend only on Domain 5 (`students`) and optional read references to Domain 6/7/9 (`academic_years`, `programs`, `courses`, `student_enrollments`). Domains 10–13 (`LMS`) have zero foreign keys or query access to Domains 14–15 (`Finance`).
5. **Receipt Storage Isolation**: Internal object storage location fields (`storage_bucket`, `storage_object_key`, `checksum_sha256`) live exclusively inside Domain 15 (`payment_receipts` / `school_media_assets`). Domain 14 API queries for `STUDENT` or cashier `payments.create` lookup never join Domain 15 storage columns.
6. **AI Retrieval Must Mirror Operational Boundaries**: Domain 17 (`ai_knowledge_documents`, `ai_document_chunks`, `ai_conversations`) carries mandatory `tenant_id` (`FORCE ROW LEVEL SECURITY`) plus explicit visibility/audience ACL metadata (`source_domain`, `offering_id`, `role_scope`) so an AI index populated from Coursework or Finance cannot bypass enrollment, publication (`DRAFT`), role (`TEACHER`-only notes), or tenant isolation rules.

---

## 5. End-to-End Dependency & Ownership Boundaries Summary

| Concern | Authoritative Domain Owner | Prohibited Direct Dependency |
| :--- | :--- | :--- |
| Tenant identity for HTTP request | Domain 2 (`domains` lookup + session validation) | Client `tenantId` query/body fields or untrusted `X-Requested-Tenant-Domain` alone |
| School profile theme & public site | Domain 2 (`school_profiles`, `school_websites`) | Cross-tenant cache sharing without `tenant_id` key |
| Offering LMS ownership | Domain 8 (`course_offerings.id`) | Storing `offering_instructors.id` (`teacherAssignmentId`) on assignments, assessments, attendance, or announcements |
| Student course visibility | Domain 9 (`student_enrollments`) + Domain 8 (`course_offerings`) | Joining via `offering_instructors` or granting unverified/withdrawn enrollments |
| Outstanding financial balance | Domain 14 (`fee_assignments` minus `VERIFIED` `payments`) | Counting `PENDING_VERIFICATION` / `REJECTED` payments or client-submitted totals |
| Cashier payment entry lookup | Domain 14 + minimal projection from Domain 5 (`students`) | Joining `payment_verifications`, `payment_receipts`, or full payment history when actor lacks `payments.read` |

---

## 6. Cross-References to Step 8.6C Package

- **Full Entity Schemas, Columns, Constraints & Mermaid ER Diagrams**: [database-entity-relationship-design.md](./database-entity-relationship-design.md)
- **PostgreSQL RLS Policies, Transaction Context, Roles & AI/Job Isolation**: [postgresql-rls-security-architecture.md](./postgresql-rls-security-architecture.md)
- **Prisma Composite FK Limits, Custom SQL Migrations & Safe Serialization**: [prisma-compatibility-and-migration-strategy.md](./prisma-compatibility-and-migration-strategy.md)
- **Indexes, Query Patterns & Retention / Deletion Policies**: [database-indexing-and-data-retention.md](./database-indexing-and-data-retention.md)
- **Open Product & Architecture Decision Register + Implementation Sequence**: [database-architecture-decisions-and-readiness.md](./database-architecture-decisions-and-readiness.md)

---

## 7. Deferred Release 2 Boundaries

All Release 1 architecture (`ARCH-01`–`ARCH-07`) and product (`PROD-01`–`PROD-09`) decisions are finalized in [database-architecture-decisions-and-readiness.md](./database-architecture-decisions-and-readiness.md). The following areas remain intentionally deferred beyond Release 1 (`PROD-08`):

1. **Future Student Self-Pay Portal & Invoices**: Reserved endpoints `/finance/invoices` and `PAYMENTS.REFUND` exist in `api-endpoints.ts`; Domain 14 excludes invoice generation and refund ledgers until Release 2 contracts are authored.
2. **School-Side Support Submissions & Audit Log Views**: Reserved permissions `SUPPORT.*` and `AUDIT_LOGS.READ` exist for school roles; `support_tickets` models `tenant_id NOT NULL` assuming every ticket belongs to one tenant, while `school_audit_logs` waits for school UI scope approval.
3. **Release 2 AI Model & Embedding Dimensions (`ARCH-07` / `PROD-08`)**: PostgreSQL + `pgvector` with Tier 3 RLS and relational ACL pre-filters is approved for Release 2 AI retrieval; specific embedding model selection, vector dimensions (`vector(N)`), and AI schema creation are deferred to Release 2 design (zero AI tables or functions in Release 1).
