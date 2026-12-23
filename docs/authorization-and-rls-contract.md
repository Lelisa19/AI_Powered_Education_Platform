# Cross-Role Authorization & PostgreSQL RLS Security Contract

**Document ID**: `Step-8.6B / Doc-4`  
**Purpose**: Define the authoritative security boundary separating frontend UX gating from backend RBAC, resource ownership verification, PostgreSQL Row-Level Security (RLS), receipt/file isolation, and asynchronous/AI tenant isolation.  
**Scope**: All five roles (`PLATFORM_ADMIN`, `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT`), public registration/website/invitation surfaces, background jobs, and future AI Learning Assistant retrieval paths.  
**Revision Status**: Draft for Step 8.6B Architectural Review (`2026-12-19`).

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

## 2. Approved Decisions & Unresolved Assumptions Incorporated

- **Decision A**: Backend verifies active `OfferingInstructor` membership for `(tenant_id, offering_id, teacher_id)` on every Teacher LMS operation, and verifies owned `StudentEnrollment` curriculum/course linkage for `(tenant_id, student_id, offering_id)` on every Student operation.
- **Decision C**: `payments.create` grants minimal student/fee selection (`CashierStudentPaymentContextDTO`) strictly **without** full ledger/payment history/receipt/verification note visibility (`payments.read`, `students.read`).
- **Decision E**: Server derives tenant identity from authenticated session + verified domain mapping; PostgreSQL RLS (`ENABLE` + `FORCE ROW LEVEL SECURITY` + transaction `SET LOCAL app.current_tenant_id`) is the authoritative tenant boundary; application DB roles never hold broad `BYPASSRLS`; composite `(tenant_id, id)` FKs reinforce engine-level isolation.
- **Decision F**: Historical `COMPLETED` Student enrollments retain read-only learning access while blocking all writes (`POST .../submissions` denied); `PLANNED` periods block publishing, attendance, and student submissions.
- **Unresolved Assumptions**: Final authentication transport (session cookie vs signed token) and `audit_logs.read` / `support.*` school-side endpoints await Step 8.6C / backend auth ADR.

---

## 3. Security Boundary Principle: Frontend UX vs. Backend Authority

| Security Property | Frontend Enforcement (UI Hygiene Only) | Authoritative Backend + PostgreSQL Enforcement (Mandatory) |
| :--- | :--- | :--- |
| **Tenant Resolution** | `TenantProvider` classifies host; attaches untrusted `X-Requested-Tenant-Domain` hint; `areTenantIdentitiesEqual` compares strings | Validate HTTP `Host` (or proxy-trusted host allowlist) against `domains` table (`VERIFIED && ACTIVE`); verify session `user.tenantId === hostTenantId`; ignore/reject body/query `tenantId` on school endpoints; set `SET LOCAL app.current_tenant_id` in PostgreSQL transaction |
| **Role & Permission Checks** | `RoleGuard`, `PermissionGuard`, `use*OwnerKey` hide UI routes and discard late state | Express `authenticate` + `authorize` middleware validates fresh DB user status, role, effective permissions (`PERMISSIONS.*` / `PLATFORM_PERMISSIONS` minus `restrictedPermissions`) before controller execution |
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
| **`SCHOOL_ADMIN`** | `academic_years.*`, `terms.*`, `classes.*`, `sections.*`, `programs.*`, `courses.*`, `*.assign_teachers` | Academic Calendar, Structure, Catalog, `CourseOffering`, `OfferingInstructor` | Full CRUD + status + assign instructors to `CourseOffering` | Strict `session.tenantId` + RLS | Verified `SCHOOL_ADMIN` with granular perm | Cannot archive year with `ACTIVE` terms; cannot assign teachers to `COMPLETED`/`ARCHIVED` periods |
| **`SCHOOL_ADMIN`** | `students.*`, `enrollments.*` | Students, Enrollments, Section Transfers, Program Changes | CRUD, Approve/Reject, Transition, Transfer, Program Change Queue | Strict `session.tenantId` + RLS | Verified `SCHOOL_ADMIN` | Max 1 `ACTIVE` grade-based enrollment/year; blocked on `COMPLETED`/`ARCHIVED` year |
| **`SCHOOL_ADMIN`** | `payments.read`, `reports.read` | Financial Oversight & Summary | **Read-Only** (`GET /finance/*`) | Strict `session.tenantId` + RLS | Never granted `create`/`verify`/`reject`/`refund` by role policy | `getStudentBalance` / `ledger` additionally require `students.read` |
| **`SCHOOL_ACCOUNTANT`** | **`payments.create`** *(Independent of `payments.read`)* | Payment Entry Lookup & New Payments | Search minimal student identity, fetch payable fee balance context, `POST /finance/payments`, upload receipt | Strict `session.tenantId` + RLS | Student & FeeAssignment must belong to `session.tenantId` | Always created as `PENDING_VERIFICATION`; overpayment blocked; `Idempotency-Key` enforced |
| **`SCHOOL_ACCOUNTANT`** | `payments.read` (+ `students.read` for balances/ledgers) | Payments, Fee Assignments, Student Balances, Receipt Stream | List/Read Payments, Fee Assignments, Ledger (`payments.read && students.read`), View Receipt | Strict `session.tenantId` + RLS | Same tenant | Never exposes storage paths/bucket keys |
| **`SCHOOL_ACCOUNTANT`** | `payments.verify`, `payments.reject` | Payment Verification | `POST /finance/payments/:id/verification` (`APPROVE` or `REJECT`) | Strict `session.tenantId` + RLS | Target payment must belong to tenant and be `PENDING_VERIFICATION` | Reject requires reason; atomic ledger balance & fee status update |
| **`SCHOOL_ACCOUNTANT`** | `reports.read`, `reports.export` | Financial Reports | `GET /finance/reports/summary` (Export gated on `reports.export`) | Strict `session.tenantId` + RLS | Verified tenant scope | CSV cells escaped against formula injection |
| **`TEACHER`** | `courses.read` (+ `students.read` for Roster) | Canonical `CourseOffering`s & Student Roster | Read assigned offerings & `ACTIVE` enrolled roster | Strict `session.tenantId` + RLS | Active `OfferingInstructor` membership on `offeringId` | Strictly excludes finance, fee, & non-roster student data |
| **`TEACHER`** | `assignments.*` | Coursework Assignments & Submissions | CRUD Coursework on `offeringId`, read submissions, grade (`assignments.grade`) | Strict `session.tenantId` + RLS | Active `OfferingInstructor` on `offeringId` (shared across co-instructors) | `PLANNED` permits `DRAFT` create/edit only; `COMPLETED`/`ARCHIVED` blocks publish/edits/grading |
| **`TEACHER`** | `attendance.*` | Attendance Offerings, Sessions, History | Read/Submit/Correct Attendance on `offeringId` | Strict `session.tenantId` + RLS | Active `OfferingInstructor` on `offeringId` | Requires `ACTIVE` period (`PLANNED`/`COMPLETED`/`ARCHIVED` blocked); correction requires reason |
| **`TEACHER`** | `assessments.*` | Assessments, Scorebook, Revisions | CRUD Assessment, Publish Results, Grade Scorebook (`assessments.grade`), Read History | Strict `session.tenantId` + RLS | Active `OfferingInstructor` on `offeringId` | `PLANNED` permits `DRAFT` only; post-publish score edit requires `correctionReason`; draft deletable when `hasResultsEverBeenPublished === false` |
| **`TEACHER`** | `announcements.*` | Course Announcements | CRUD, Publish (`announcements.publish`), Archive, Delete Draft | Strict `session.tenantId` + RLS | Active `OfferingInstructor` on `offeringId` | `PLANNED` permits `DRAFT` only; published edits enforce revision history |
| **`STUDENT`** | `STUDENT` role (`ACTIVE` account status; restricted pending exception per tenant policy) | Own Dashboard, Profile, Enrollments, Courses, Announcements, Assignments, Submissions, Published Assessments, Attendance, Finance | **Self-Read Only** across all portals; **`POST` coursework submission only** | Strict `session.tenantId` + `studentId === session.user.id` + RLS | Course/LMS access derived solely via own `ACTIVE` or `COMPLETED` `StudentEnrollment` -> `offeringId`; never `teacherAssignmentId` | **Completed enrollments**: strictly read-only (`403`/`409` on submit); **Pending (`ACTIVE === false`)**: blocked from all `/student/enrollments+` routes; unpublished grades (`resultsPublished === false`) & `DRAFT` content hidden |

---

## 5. Mandatory PostgreSQL Row-Level Security (RLS) Design

### 5.1 Fail-Closed Session Context & Role Privileges
1. **Non-Bypassing Application Role**: The database user used by Express/Prisma (`app_user`) MUST NOT hold `SUPERUSER` or `BYPASSRLS`.
2. **Per-Transaction Context (`SET LOCAL`)**: Because PostgreSQL connection pools (PgBouncer / Prisma pool) reuse physical connections across requests, tenant context MUST NEVER use session-wide `SET` without transaction cleanup. Every tenant-scoped request opens a Prisma `$transaction` and executes:
   ```sql
   SELECT set_config('app.current_tenant_id', $1, true); -- is_local = true (transaction-scoped)
   SELECT set_config('app.current_actor_id', $2, true);
   SELECT set_config('app.current_actor_role', $3, true);
   ```
3. **Both `ENABLE` and `FORCE ROW LEVEL SECURITY`**: Every tenant-owned table (`users` / school memberships, `school_profiles`, `school_settings`, `school_websites`, `staff_invitations`, `academic_years`, `academic_terms`, `academic_classes`, `academic_sections`, `programs`, `courses`, `program_courses`, `course_offerings`, `offering_instructors`, `student_profiles`, `student_enrollments`, `enrollment_section_transfers`, `program_change_requests`, `coursework_assignments`, `assignment_submissions`, `assessments`, `assessment_results`, `assessment_grade_revisions`, `attendance_sessions`, `attendance_records`, `announcements`, `fee_assignments`, `payments`, `payment_receipts`, `ai_conversations`, `ai_documents`, `outbox_events`) MUST configure:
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
   If a developer omits transaction tenant setup (`app.current_tenant_id` unset or `''`), every `SELECT` returns zero rows and every `INSERT`/`UPDATE`/`DELETE` fails closed at the database engine!

### 5.2 Defense-in-Depth Composite Foreign Keys
To guarantee referential integrity across tenants even under subtle SQL/ORM bugs, child tables MUST use **composite foreign keys** `(tenant_id, parent_id)` referencing parent unique keys `(tenant_id, id)` (`UNIQUE (tenant_id, id)` on parent tables). Examples:
- `offering_instructors`: `FOREIGN KEY (tenant_id, offering_id) REFERENCES course_offerings(tenant_id, id)` AND `FOREIGN KEY (tenant_id, teacher_id) REFERENCES school_users(tenant_id, id)`
- `payments`: `FOREIGN KEY (tenant_id, student_id) REFERENCES students(tenant_id, id)` AND optional `FOREIGN KEY (tenant_id, fee_assignment_id) REFERENCES fee_assignments(tenant_id, id)`
- `assignment_submissions`: `FOREIGN KEY (tenant_id, assignment_id) REFERENCES coursework_assignments(tenant_id, id)` AND `FOREIGN KEY (tenant_id, enrollment_id) REFERENCES student_enrollments(tenant_id, id)`

### 5.3 Platform Admin Cross-Tenant Isolation & Auditing
- Global platform tables (`tenants`, `domains`, `platform_admins`, `platform_settings`, `platform_audit_logs`, `support_tickets`, `support_ticket_messages`) live outside school-tenant `app.current_tenant_id` policies and are accessible ONLY through a dedicated, narrowly scoped platform DB execution wrapper restricted to verified `PLATFORM_ADMIN` routes (after verifying `accountType === 'PLATFORM' && tenantId === null`).
- Cross-tenant Platform Admin views (onboarding progress, support tickets) query explicitly curated projection tables/columns and NEVER read student coursework/grades/payment receipt blobs unless a strictly audited break-glass policy is approved later.

### 5.4 Asynchronous Jobs, Receipts & AI Learning Assistant Isolation
- **Outbox & Background Jobs**: Every queued job (`jobs`, `outbox_events`) MUST persist immutable `tenant_id`, `actor_user_id`, and correlation `request_id`. Workers MUST set `SET LOCAL app.current_tenant_id = job.tenant_id` before touching PostgreSQL or building emails/notifications.
- **Receipt Storage Isolation**: Object keys (`tenants/{tenantId}/receipts/{paymentId}/{uuid}`) are persisted strictly server-side in `payment_receipts` (`internal_storage_key` never mapped into any API DTO) and dispensed only after transactionally verifying `(tenant_id, payment_id)` + actor permission (`payments.read`).
- **AI Learning Assistant & RAG Retrieval**: Vector embeddings, document chunks, and chat histories MUST store `(tenant_id, offering_id, source_type, is_published, allowed_roles)`. Before sending any chunk into an LLM prompt:
  1. Run retrieval inside the active tenant RLS transaction (`app.current_tenant_id`).
  2. Restrict `offering_id` to verified `OfferingInstructor` offerings (if `TEACHER`) or owned `ACTIVE`/`COMPLETED` enrollment offerings (if `STUDENT`).
  3. Restrict student RAG sources strictly to `status === 'PUBLISHED'` (never `DRAFT` assessments, unpublished grades, unpublished answer keys, or peer student submissions).
  4. Never share vector collections or semantic caches across tenants without mandatory `(tenant_id, offering_id, visibility)` metadata filtering verified post-query.
