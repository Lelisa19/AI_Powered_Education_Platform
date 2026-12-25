# Cross-Role Authorization & PostgreSQL RLS Security Contract

**Document ID**: `Step-8.6B / Doc-4`  
**Purpose**: Define the authoritative security boundary separating frontend UX gating from backend RBAC, resource ownership verification, PostgreSQL Row-Level Security (RLS), receipt/file isolation, and asynchronous/AI tenant isolation.  
**Scope**: All five roles (`PLATFORM_ADMIN`, `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT`), public registration/website/invitation surfaces, background jobs, and future AI Learning Assistant retrieval paths.  
**Revision Status**: Step 8.6D Stage 1.3.1.3 Aligned Specification (`2026-12-25`). Incorporates Step 8.6C architecture decisions (`ARCH-01`–`ARCH-07`, `PROD-01`–`PROD-09`, Step 8.6C.1–8.6C.2 RLS corrections) and Stage 1.2–1.3.1.3 completed foundation (`backend/prisma/schema.prisma` `55` Release 1 models, `C1`–`C4`, `E1`–`E3`, Prisma `7.10.1` toolchain/validation/TS checks); Stage 2 SQL migrations, PostgreSQL bootstrap, roles/grants, RLS policies, DB constraints/triggers, `SECURITY DEFINER` RPCs, and Express backend services remain unimplemented.

---

## 1. Source Files Inspected

- `frontend/src/constants/permissions.ts`
- `frontend/src/utils/authorization.ts`
- `frontend/src/app/router/RouteGuards.tsx`
- `frontend/src/app/providers/AuthProvider.tsx`
- `frontend/src/app/providers/TenantProvider.tsx`
- `frontend/src/utils/tenant-identity.ts`
- `frontend/src/utils/school-owner-scope.ts`
- `frontend/src/modules/platform-admin/utils/platform-owner-scope.ts`
- `frontend/src/modules/accountants/utils/finance-owner-scope.ts`
- `frontend/src/modules/teachers/utils/teacher-owner-scope.ts`
- `frontend/src/modules/teachers/constants/teacher-permissions.ts`
- `frontend/src/modules/student-portal/schemas/student-portal-schema.ts`
- `frontend/src/modules/accountants/services/accountant-service.ts`
- `frontend/src/modules/student-portal/services/student-portal-service.ts`
- `frontend/src/modules/teachers/services/teacher-portal-service.ts`

---

## 2. Approved Decisions & Deferred Release 2 Scope

- **Decision A**: Backend verifies active `OfferingInstructor` membership for `(tenant_id, offering_id, teacher_id)` on every Teacher LMS operation, and verifies owned `StudentEnrollment` curriculum/course linkage for `(tenant_id, student_id, offering_id)` on every Student operation.
- **Decision C**: `payments.create` grants minimal student/fee selection (`CashierStudentPaymentContextDTO`) strictly **without** full ledger/payment history/receipt/verification note visibility (`payments.read`, `students.read`).
- **Decision E**: Server derives tenant identity from authenticated session + verified domain mapping; PostgreSQL RLS (`ENABLE` + `FORCE ROW LEVEL SECURITY` + transaction `SET LOCAL app.current_tenant_id`) is the authoritative tenant boundary; application DB roles never hold broad `BYPASSRLS`; composite `(tenant_id, id)` FKs reinforce engine-level isolation.
- **Decision F**: Historical `COMPLETED` Student enrollments retain read-only learning access while blocking all writes (`POST .../submissions` denied); `PLANNED` periods block publishing, attendance, and student submissions.
- **Finalized Architecture Decisions (`ARCH-01`, `ARCH-05`, `ARCH-06`, `ARCH-07`)**: Stateful PostgreSQL-backed `HttpOnly; Secure; SameSite=Lax` cookie sessions (`platform_auth_sessions` / `school_auth_sessions`), same-origin reverse proxy with CIDR `trust proxy` allowlist (never `trust proxy = true`; Vite `/api` proxy in dev), non-`BYPASSRLS` split DB roles (`edu_school_runtime`, `edu_platform_service`, `edu_worker_runtime`, `NOLOGIN` `edu_support_rpc_owner`), and PostgreSQL `pgvector` AI retrieval deferred to Release 2 per `PROD-08`.
- **Remaining Release 2 Scope**: School-side `audit_logs.read` / `support.*` endpoints and Release 2 AI tables (`PROD-08`) await Release 2 specifications.

---

## 3. Security Boundary Principle: Frontend UX vs. Backend Authority

| Security Property | Frontend Enforcement (UI Hygiene Only) | Authoritative Backend + PostgreSQL Enforcement (Mandatory) |
| :--- | :--- | :--- |
| **Tenant Resolution** | `TenantProvider` classifies host; attaches untrusted `X-Requested-Tenant-Domain` hint; `areTenantIdentitiesEqual` compares strings | Same-origin edge reverse proxy verifies HTTP `Host` / edge-rewritten `X-Forwarded-Host` behind strict proxy IP/CIDR `trust proxy` allowlist (never `trust proxy = true`); validates `domains` (`VERIFIED && ACTIVE`); validates host-only `HttpOnly; Secure; SameSite=Lax` cookie & CSRF token against resolved tenant (`school_auth_sessions` under RLS); asserts `session.tenantId === hostTenantId`; ignores body/query `tenantId`; binds `set_config('app.current_tenant_id', $1, true)` in PostgreSQL `$transaction` (`ARCH-01`/`ARCH-05`) |
| **Role & Permission Checks** | `RoleGuard`, `PermissionGuard`, `use*OwnerKey` hide UI routes and discard late state | Express `authenticate` + `authorize` middleware validates fresh DB user status, role, effective permissions (`PERMISSIONS.*` / `PLATFORM_PERMISSIONS` minus `restrictedPermissions`) before controller execution |
| **Password Reset Policy (`E1`–`E3`)** | Unimplemented UI placeholder; never attempts client-side reset state or enumerates account availability | Separate Platform (`platform_password_reset_tokens` for `ACTIVE` `PLATFORM_ADMIN`) vs. School (`school_password_reset_tokens` under Tier 3 RLS strictly for `ACTIVE` `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT`; never Parent/Guardian). **30-min token TTL**, SHA-256 hash-only, single-use (`consumed_at`), issuance revokes sibling unconsumed reset tokens only (active sessions untouched), successful reset completion revokes active sessions + sibling reset tokens, zero raw token in `outbox_events`, identical non-enumerating status/body with timing-difference mitigation, and independently configurable cooldown/rate limits (endpoints, rate-limiting, and revocation handlers deferred). |
| **Co-Instructor Scope** | Offering pickers filter items returned by API | DB lookup checks `offering_instructors(tenant_id, offering_id, teacher_id, is_active = true)` inside tenant RLS transaction |
| **Student Ownership & Access** | `RequireActiveStudentStatus` & `collectBoundedContextPages` check `status === 'ACTIVE'` and response IDs | Derive `studentId = session.user.id`; enforce `status === 'ACTIVE'` (except restricted pending policy on dashboard/profile if configured); filter queries by `student_enrollments` & `offering_id` inside RLS transaction |
| **Finance Read/Create Split** | `PaymentCreationModal` hides ledger tabs when read perms missing | Separate endpoints (`/finance/payment-entry/*` under `payments.create` vs `/finance/students/*/payments` under `payments.read && students.read`), column-level DTO projection, and transactional amount/fee checks |
| **Receipt Protection** | `sanitizeSignedReceiptUrl` & `assertNoExposedReceiptStorageFields` reject bad client payloads | Store blobs privately outside web root; verify payment belongs to `current_tenant_id`; issue ephemeral HMAC-signed URLs or proxy binary stream with `X-Content-Type-Options: nosniff` |

---

## 4. Authoritative Cross-Role Authorization Matrix

| Role | Permission / Policy | Resource | Allowed Operations | Tenant Boundary | Ownership / Membership Requirement | Lifecycle Restrictions |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`PLATFORM_ADMIN`** | `platform.tenants.manage` | `Tenant` | List, Read, Provision (`POST`), Update Status (`PATCH`) | Platform-wide (`tenantId === null`); domain `PLATFORM_ADMIN` | None (actor `isActive && accountType === 'PLATFORM'`) | Explicit `PlatformAuditLog` mandatory on mutations |
| **`PLATFORM_ADMIN`** | `platform.domains.manage` | `Domain` | List, Read, Register, Assign Tenant, Verify DNS, Toggle Status | Platform-wide (explicit target `tenantId` validated) | Same as above | Cannot activate `UNVERIFIED` / `FAILED` domain |
| **`PLATFORM_ADMIN`** | `platform.onboarding.manage` | `Onboarding`, `PrimaryAdminInvite` | List, Read, Invite/Resend/Revoke Primary School Admin | Platform-wide (explicit target `tenantId`) | Same as above | Cannot invite if tenant already has activated primary admin unless policy allows |
| **`PLATFORM_ADMIN`** | `platform.admins.manage` | `PlatformAdmin`, `Invitation` | List, Invite, Revoke; **Restrict (`PATCH`) requires `isSuperAdmin === true`** | Platform-wide (`tenantId === null`) | Cannot restrict own account or another Super Admin | Token single-use while `PENDING && !expired` |
| **`PLATFORM_ADMIN`** | `platform.settings.manage`, `audit_logs.view`, `support.manage`, `monitoring.access` | Platform Settings, Audit Logs, Support Tickets, Health | Read/Update Settings; Read-only Audit & Monitoring; Triage/Reply/Assign Support | Platform-wide (`support` tickets filtered safely by `targetTenantId` only) | Support assignee must hold `platform.support.manage` | Excludes private student grades, payments & raw credentials |
| **`SCHOOL_ADMIN`** | `school_profile.*`, `website.*`, `settings.*` | School Profile, Branding, Website CMS, School Settings | Read/Update Profile, Branding/Uploads, Website Draft/Publish, Settings | `tenantId === session.tenantId` (server-derived + RLS) | Verified `SCHOOL_ADMIN` in tenant | Settings defaults cannot target `ARCHIVED` year/term |
| **`SCHOOL_ADMIN`** | `school_admins.*`, `teachers.*`, `users.*` | Staff Accounts, Invitations, Teacher Profiles & Permissions | List, Invite, Resend/Revoke, Toggle Status, Teacher Functional Perms | Strict `session.tenantId` + RLS | Cannot disable self or tamper with non-TEACHER roles on Teacher permissions PUT | Only `ACTIVE` teachers assignable to offerings |
| **`SCHOOL_ADMIN`** | `academic_years.*`, `terms.*`, `classes.*`, `sections.*`, `programs.*`, `courses.*`, `*.assign_teachers` | Academic Calendar, Structure, Catalog, `CourseOffering`, `OfferingInstructor` | Full CRUD + status + assign instructors to `CourseOffering` | Strict `session.tenantId` + RLS | Verified `SCHOOL_ADMIN` with granular perm | Only one `ACTIVE` AcademicYear permitted per tenant (`uq_academic_year_single_active` per `PROD-03`; multiple `PLANNED` years permitted); cannot archive year with `ACTIVE` terms (`PROD-02`); cannot assign teachers to `COMPLETED`/`ARCHIVED` periods |
| **`SCHOOL_ADMIN`** | `students.*`, `enrollments.*` | Students, Enrollments, Section Transfers, Program Changes | CRUD, Approve/Reject, Transition, Transfer, Program Change Queue; retains historical views of `SUSPENDED` students per RBAC (`PROD-05`) | Strict `session.tenantId` + RLS | Verified `SCHOOL_ADMIN` | Max 1 `ACTIVE` grade-based enrollment/year; **`PENDING` + `ACTIVE` enrollments reserve section capacity under `academic_sections FOR UPDATE` (`PROD-06`)**; blocked on `COMPLETED`/`ARCHIVED` year |
| **`SCHOOL_ADMIN`** | `payments.read`, `reports.read` | Financial Oversight & Summary | **Read-Only** (`GET /finance/*`) | Strict `session.tenantId` + RLS | Never granted `create`/`verify`/`reject`/`refund` by role policy | `getStudentBalance` / `ledger` additionally require `students.read` |
| **`SCHOOL_ACCOUNTANT`** | **`payments.create`** *(Independent of `payments.read`)* | Payment Entry Lookup & New Payments | Search minimal student identity, fetch payable fee balance context, `POST /finance/payments`, upload receipt | Strict `session.tenantId` + RLS | Student & FeeAssignment must belong to `session.tenantId` | Always created as `PENDING_VERIFICATION`; overpayment blocked; `Idempotency-Key` enforced |
| **`SCHOOL_ACCOUNTANT`** | `payments.read` (+ `students.read` for balances/ledgers) | Payments, Fee Assignments, Student Balances, Receipt Stream | List/Read Payments, Fee Assignments, Ledger (`payments.read && students.read`), View Receipt | Strict `session.tenantId` + RLS | Same tenant | Never exposes storage paths/bucket keys |
| **`SCHOOL_ACCOUNTANT`** | `payments.verify`, `payments.reject` | Payment Verification | `POST /finance/payments/:id/verification` (`APPROVE` or `REJECT`) | Strict `session.tenantId` + RLS | Target payment must belong to tenant and be `PENDING_VERIFICATION` | Reject requires reason; atomic ledger balance & fee status update |
| **`SCHOOL_ACCOUNTANT`** | `reports.read`, `reports.export` | Financial Reports | `GET /finance/reports/summary` (Export gated on `reports.export`) | Strict `session.tenantId` + RLS | Verified tenant scope | CSV cells escaped against formula injection |
| **`TEACHER`** | `courses.read` (+ `students.read` for Roster) | Canonical `CourseOffering`s & Student Roster | Read assigned offerings & `ACTIVE` enrolled roster | Strict `session.tenantId` + RLS | Active `OfferingInstructor` membership on `offeringId` | Strictly excludes finance, fee, & non-roster student data |
| **`TEACHER`** | `assignments.*` | Coursework Assignments & Submissions | CRUD Coursework on `offeringId`, read submissions, grade (`assignments.grade`) | Strict `session.tenantId` + RLS | Active `OfferingInstructor` on `offeringId` (shared across co-instructors) | `PLANNED` permits `DRAFT` create/edit only; `COMPLETED`/`ARCHIVED` blocks publish/edits/grading |
| **`TEACHER`** | `attendance.*` | Attendance Offerings, Sessions, History & `attendance_revisions` | Read/Submit/Correct Attendance on `offeringId` | Strict `session.tenantId` + RLS | Active `OfferingInstructor` on `offeringId`; retains authorized historical roster/attendance reads for suspended students (`PROD-05`) | **`PROD-04`**: Requires `ACTIVE` academic term (`COMPLETED`/`ARCHIVED` -> `409`); ordinary correction requires mandatory `correctionReason` (`5–300` chars) and inserts immutable `attendance_revisions` audit row; post-completion edits require a separately contracted authorized exceptional process |
| **`TEACHER`** | `assessments.*` | Assessments, Scorebook, Revisions | CRUD Assessment, Publish Results, Grade Scorebook (`assessments.grade`), Read History | Strict `session.tenantId` + RLS | Active `OfferingInstructor` on `offeringId` | `PLANNED` permits `DRAFT` only; post-publish score edit requires `correctionReason`; draft deletable when `hasResultsEverBeenPublished === false` |
| **`TEACHER`** | `announcements.*` | Course Announcements | CRUD, Publish (`announcements.publish`), Archive, Delete Draft | Strict `session.tenantId` + RLS | Active `OfferingInstructor` on `offeringId` | `PLANNED` permits `DRAFT` only; published edits enforce revision history |
| **`STUDENT`** | `STUDENT` role (`users.account_status === 'ACTIVE'` verified per request; `SUSPENDED`/`REJECTED` fails closed `403` across ALL routes!) | Own Dashboard, Profile, Enrollments, Courses, Announcements, Assignments, Submissions, Published Assessments, Attendance, Finance | **Self-Read Only** across all portals; **`POST` coursework submission only** | Strict `session.tenantId` + `studentId === session.user.id` + RLS | Course/LMS access requires **`account_status === 'ACTIVE'`** (`PROD-05`: `SUSPENDED` account blocks ALL current & historical records even when `COMPLETED` enrollments exist!) + own `ACTIVE` or `COMPLETED` `StudentEnrollment` -> `offeringId`; never `teacherAssignmentId` | **Completed enrollments** (for `ACTIVE` accounts): read-only (`403`/`409` on submit); **Suspended account**: sessions revoked + `403` everywhere; **Pending (`ACTIVE === false`)**: blocked from `/student/enrollments+`; unpublished grades & `DRAFT` content hidden |

---

## 5. Mandatory PostgreSQL Row-Level Security (RLS) Design

### 5.1 Fail-Closed Session Context & Split Non-`BYPASSRLS` Role Privileges
*(Aligned with authoritative Step 8.6C [postgresql-rls-security-architecture.md](./postgresql-rls-security-architecture.md). Client-set custom GUCs such as `app.current_actor_id` or `app.platform_actor_id` MUST NEVER be trusted as identity or cross-tenant authorization proof.)*

1. **Split Non-Bypassing Application Roles**: Runtime database connections MUST NOT use `SUPERUSER` or `BYPASSRLS`, and never share migration owner credentials (`edu_migrator`). Connections isolate across `edu_school_runtime` (school HTTP requests), `edu_platform_service` (platform routes — zero direct grants on `users`, `students`, grades, submissions, attendance, or payments), `edu_worker_runtime` (`outbox_events` polling worker), and `NOLOGIN` `edu_support_rpc_owner` (`platform_rpc.*` owner).
2. **Per-Transaction Tenant Context (`set_config(..., true)`)**: Every tenant-scoped request opens a Prisma `$transaction` and executes parameterized transaction-local context binding:
   ```sql
   SELECT set_config('app.current_tenant_id', $1, true); -- is_local = true (automatically cleared on commit/rollback)
   ```
3. **Both `ENABLE` and `FORCE ROW LEVEL SECURITY`**: Every Tier 3 tenant-owned table (`users`, `user_credentials`, `user_roles`, `user_permissions`, `school_auth_sessions`, `school_profiles`, `school_settings`, `school_websites`, `school_media_assets`, `staff_invitations`, `teacher_profiles`, `students`, `academic_years`, `academic_terms`, `academic_classes`, `academic_sections`, `programs`, `courses`, `program_courses`, `course_offerings`, `offering_instructors`, `student_enrollments`, `enrollment_section_transfers`, `program_change_requests`, `coursework_assignments`, `assignment_submissions`, `assessments`, `assessment_results`, `assessment_grade_revisions`, `attendance_sessions`, `attendance_records`, `attendance_revisions`, `course_announcements`, `announcement_revisions`, `fee_assignments`, `payments`, `payment_verifications`, `payment_receipts`, `idempotency_records`; plus Release 2 deferred `ai_*`) and dual-mode bridged tables (`support_tickets`, `support_ticket_messages`, `school_onboarding_states`) MUST configure:
   ```sql
   ALTER TABLE <table_name> ENABLE ROW LEVEL SECURITY;
   ALTER TABLE <table_name> FORCE ROW LEVEL SECURITY;
   ```
4. **Fail-Closed Policy Expression**:
   ```sql
   CREATE POLICY tenant_isolation_policy ON <table_name>
       USING (
           NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
           AND tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
       )
       WITH CHECK (
           NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
           AND tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
       );
   ```
   If transaction tenant setup is omitted (`app.current_tenant_id` unset or `''`), every `SELECT` returns zero rows and every `INSERT`/`UPDATE`/`DELETE` fails closed at the database engine!

### 5.2 Defense-in-Depth Composite Foreign Keys
To guarantee referential integrity across tenants (including `MATCH SIMPLE` independent parent FKs paired with nullable compound FKs and `CHECK` guards), child tables MUST use **composite foreign keys** `(tenant_id, parent_id)` referencing parent unique keys `(tenant_id, id)` (`UNIQUE (tenant_id, id)` on parent tables). Examples:
- `offering_instructors`: `FOREIGN KEY (tenant_id, offering_id) REFERENCES course_offerings(tenant_id, id)` AND `FOREIGN KEY (tenant_id, teacher_id) REFERENCES teacher_profiles(tenant_id, id)`
- `payments`: `FOREIGN KEY (tenant_id, student_id) REFERENCES students(tenant_id, id)` AND optional `FOREIGN KEY (tenant_id, student_id, fee_assignment_id) REFERENCES fee_assignments(tenant_id, student_id, id)`
- `assignment_submissions`: `FOREIGN KEY (tenant_id, offering_id, assignment_id) REFERENCES coursework_assignments(tenant_id, offering_id, id)` AND `FOREIGN KEY (tenant_id, student_id, enrollment_id) REFERENCES student_enrollments(tenant_id, student_id, id)`

### 5.3 Platform Admin Cross-Tenant Isolation & Auditing (`ARCH-06` Approved Hybrid Architecture)
- Global Tier 1 (`tenants`, `platform_admins*`, `platform_auth_sessions`, `platform_settings`) and Tier 2 (`domains`, `primary_admin_invitations`, `platform_audit_logs`) remain outside Tier 3 operational RLS behind `edu_platform_service` (`NOBYPASSRLS`, zero direct grants on `users`, `students`, grades, submissions, payments, or receipts), while `school_onboarding_states` enforces dual-policy `ENABLE/FORCE ROW LEVEL SECURITY` (`CURRENT_USER = 'edu_platform_service'` OR `app.current_tenant_id`).
- Cross-tenant `support_tickets` / `support_ticket_messages` run exclusively through narrowly scoped `platform_rpc.*` `SECURITY DEFINER` functions owned by `NOLOGIN` `edu_support_rpc_owner` with RLS checking `CURRENT_USER = 'edu_support_rpc_owner'` (fixed `search_path = pg_catalog`, `PUBLIC` execute revoked, static SQL, active `platform_admins` + `platform_auth_sessions` verification, atomic `platform_audit_logs` insert).

### 5.4 Asynchronous Jobs, Receipts/Media & Release 2 AI Retrieval Isolation (`ARCH-03`, `ARCH-04`, `ARCH-07`)
- **Consolidated Transactional Outbox (`ARCH-04`)**: Asynchronous Release 1 jobs consolidate cleanly into `outbox_events` (`background_jobs` merged; zero sensitive PII or financial payloads stored). HTTP `edu_school_runtime` holds `INSERT`-only outbox grants; dedicated **`edu_worker_runtime`** polls via `SELECT ... FOR UPDATE SKIP LOCKED`, verifies tenant active status, and opens `withTenantTransaction(event.tenantId)` before touching school rows.
- **Receipt & Branding Storage Isolation (`ARCH-03`)**: Private S3/MinIO storage (`payment_receipts`) is strictly isolated by bucket/ACL from intentionally public branding assets (`school_media_assets`). Private keys (`<tenantId>/receipts/<paymentId>/<uuid>`) are never mapped into API DTOs and dispense only after verifying `(tenant_id, payment_id)` + `payments.read` via short-lived `https:` signed URLs (`<= 5 min`) or authenticated download streams.
- **AI Learning Assistant & RAG Retrieval (`ARCH-07` / `PROD-08` Release 2)**: Zero AI tables or functions exist in Release 1 (`PROD-08`). When implemented in Release 2 using PostgreSQL `pgvector` (`ENABLE`/`FORCE ROW LEVEL SECURITY`), every similarity query MUST pre-filter within `withTenantTransaction(session.tenantId)` on verified `OfferingInstructor` / `StudentEnrollment` ownership (`offering_id`) and `status = 'PUBLISHED'`, never indexing `DRAFT` content, unpublished grades, peer submissions, or financial/receipt data for Students.
