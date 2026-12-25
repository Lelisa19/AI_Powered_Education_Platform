# Cross-Role Contract Consistency Matrix & Unresolved Decision Register

**Document ID**: `Step-8.6B / Doc-6`  
**Purpose**: Consolidate every cross-role entity/DTO conflict discovered in the frontend codebase, map canonical resolutions aligned with Approved Decisions A–F, classify all unresolved technical/product/security decisions transparently, and assess readiness for Step 8.6C / backend implementation.  
**Scope**: Complete cross-role reconciliation spanning `PLATFORM_ADMIN`, `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, and `STUDENT`.  
**Revision Status**: Step 8.6D Stage 1.3.1.3 Aligned Specification (`2026-12-25`). Reconciled across Step 8.6B–8.6C (`PROD-01`–`PROD-09` and `ARCH-01`–`ARCH-07` **APPROVED**) and Stage 1.2–1.3.1.3 (`backend/prisma/schema.prisma` `55` models, `C1`–`C4`, `E1`–`E3`, Prisma `7.10.1` toolchain); Stage 2 SQL migrations, PostgreSQL bootstrap, roles/grants, RLS policies, DB constraints/triggers, `SECURITY DEFINER` RPCs, and Express backend services remain unimplemented.

---

## 1. Source Files Inspected

- `frontend/src/types/api.types.ts`, `auth.ts`, `school.types.ts`, `tenant.types.ts`
- `frontend/src/constants/permissions.ts`
- `frontend/src/services/api/api-client.ts`, `api-error.ts`, `api-endpoints.ts`
- `frontend/src/utils/tenant-identity.ts`
- `frontend/src/modules/accountants/types/accountant.types.ts`, `schemas/accountant-schema.ts`, `services/accountant-service.ts`, `hooks/usePaymentCreation.ts`, `components/PaymentCreationModal.tsx`
- `frontend/src/modules/student-portal/types/student-portal.types.ts`, `schemas/student-portal-schema.ts`, `services/student-portal-service.ts`
- `frontend/src/modules/teachers/types/teacher-portal.types.ts`, `schemas/teacher-portal-schema.ts`, `services/teacher-portal-service.ts`, `hooks/useAssessmentScorebook.ts`
- `frontend/src/modules/programs-courses/types/programs-courses.types.ts`, `schemas/programs-courses-schema.ts`, `services/programs-courses-service.ts`
- `frontend/src/modules/enrollment/types/enrollment.types.ts`, `schemas/enrollment-schema.ts`, `services/enrollment-service.ts`
- `frontend/src/modules/academic/types/academic-structure.types.ts`, `schemas/academic-structure-schema.ts`, `services/academic-structure-service.ts`
- `frontend/src/modules/school-admin/services/school-profile-service.ts`, `school-settings-service.ts`, `school-staff-service.ts`
- `frontend/src/modules/website-builder/services/website-service.ts`
- `frontend/src/app/router/accountant.routes.tsx`

---

## 2. Approved Decisions & Deferred Release 2 Scope

- **Locked Decisions (`Step 8.6B`)**: All six mandatory product decisions (`A` Canonical Offering Identity, `B` Integer Minor-Unit Finance, `C` `payments.create` Permission Decoupling & Minimal Lookup, `D` `{ items, pagination }` Envelope, `E` Server-Derived Tenant Identity + Force RLS, `F` Academic Period / `PLANNED` Drafts / Historical Completed Read-Only Rules).
- **Approved Architecture & Product Register (`Step 8.6C.3C`)**: `PROD-01`–`PROD-09` and `ARCH-01`–`ARCH-07` finalized in Section 5 & [database-architecture-decisions-and-readiness.md](./database-architecture-decisions-and-readiness.md); only Release 2 feature contracts (`invoices`, `refunds`, `notifications`, `live-classes`, Release 2 AI model/dimensions per `PROD-08`/`ARCH-07`) remain deferred.

---

## 3. Role Consumption & Mutation Matrix Across Shared Resources

| Shared Resource / Domain | Platform Admin | School Admin | School Accountant | Teacher | Student |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Tenant & Domain** | **Read + Write** (`Tenants`, `Domains`, `Onboarding`) | **Read** session domain/tenant only | **Read** session domain/tenant only | **Read** session domain/tenant only | **Read** session domain/tenant & registration/pending flags |
| **School Profile / Settings / Website** | **Read** aggregate onboarding checklist only | **Read + Write** (`Profile`, `Branding`, `Settings`, `Website CMS`) | **Read** school name/chrome only | **Read** `schoolTimezone`, `schoolToday`, school name | **Read** `schoolTimezone`, `schoolName`, public website |
| **Staff & Teachers** | Invites initial Primary Admin (`Onboarding`) | **Read + Write** (`Staff`, `Invitations`, `TeacherProfile`, `TeacherPermissions`) | **Read** own session identity | **Read** own identity/profile | **Read** instructor display names on offerings (`instructorNames`) |
| **Academic Structure (`Years`/`Terms`/`Classes`/`Sections`)** | None | **Read + Write** | **Read** Year filter references (optional) | **Read** period status & context on offerings | **Read** period/class/section display names on enrollments & courses |
| **Programs, Courses & Offerings** | None | **Read + Write** (`Programs`, `Courses`, `ProgramCourses`, canonical `CourseOffering` + `OfferingInstructor`) | **Read** linked program/course titles on fees/payments | **Read** own assigned `CourseOffering`s | **Read** own enrolled `CourseOffering`s (active & completed) |
| **Student Accounts & Enrollments** | None | **Read + Write** (`Students`, `Enrollments`, `SectionTransfers`, `ProgramChanges`) | **Minimal Read** (`payments.create` lookup or `students.read` balance link) | **Read** `ACTIVE` offering roster (`courses.read + students.read`); attendance eligibility | **Read Own** profile, enrollments (`ACTIVE`/`COMPLETED`), section transfers |
| **Coursework, Submissions, Assessments, Attendance, Announcements** | None | None in portal (admin directory stats excluded; school audit logs planned) | **Forbidden** (`assertNoExposedRestrictedFields`) | **Read + Write** across assigned `CourseOffering`s (`DRAFT`/`PUBLISHED`, grades, attendance) | **Read Own** `PUBLISHED`/`CLOSED` items & published scores; **Write** plain-text submissions (`ACTIVE` period & enrollment only) |
| **Fees, Payments, Receipts & Reports** | None (`SUPPORT` tickets exclude school ledgers) | **Read-Only** (`payments.read`, `reports.read` cards & audit modal) | **Read + Write** (`create`, `verify`, `reject`, minimal cashier lookup, ledger, receipt view, report CSV export) | **Forbidden** (`assertNoExposedRestrictedFields`) | **Read Own** minor-unit balance overview, fee obligations, & payment summary (no receipt blobs/decision notes) |

---

## 4. Cross-Role Contract Conflict & Canonical Resolution Matrix

| Conflict Category | Conflicting Frontend Files & Current Differences | Impact If Unresolved | Canonical Target Resolution (Step 8.6B Standard) |
| :--- | :--- | :--- | :--- |
| **1. Offering vs. Assignment Identifier** | `teacher-portal.types.ts` (`Coursework` uses `teacherAssignmentId`; `Attendance`/`Assessments`/`Announcements` use `offeringId`); `programs-courses.types.ts` (`TeacherCourseAssignment` has no `offeringId`); `student-portal.types.ts` (uses `offeringId`, forbids `teacherAssignmentId`) | Co-instructors cannot share coursework; Student assignment links cannot join cleanly without mapping hacks | Introduce persistent `CourseOffering` (`offeringId`) + `OfferingInstructor` (`teacherAssignmentId`). Migrate Teacher Coursework & `/academic/offerings` onto `offeringId` (**Decision A**). |
| **2. Monetary Representation (`major` float vs `*Minor` int)** | `accountant.types.ts` uses float major units (`amount`, `totalAmount`, `outstandingBalance`) with `toMinorUnits` conversion inside UI; `student-portal.types.ts` requires `Number.isSafeInteger` `*Minor` fields | IEEE-754 rounding drift between Accountant payments/ledgers and Student Finance invariant checks | Standardize all Finance DTOs across Accountant, School Admin, and Student onto safe-integer `*Minor` fields + explicit ISO-4217 `currency` (`BIGINT` persisted) (**Decision B**). |
| **3. Payment Creation Permission Coupling** | `accountant.routes.tsx` (`/accountant/students` requires `payments.read && students.read`), `usePaymentCreation.ts` (`balanceOwnerKey` requires `canReadBalances`), `PaymentCreationModal.tsx` (`requireVerifiedBalance: true`) | Users holding `payments.create` without `payments.read` + `students.read` cannot open payment modal or submit payments | Add `GET /finance/payment-entry/students` and `GET /finance/payment-entry/students/:studentId/fee-options` authorized strictly on `payments.create` (minimal identity + balance + unpaid fee options only; no history/receipts/notes) (**Decision C**). |
| **4. Pagination Envelopes & Metadata Strictness** | `api.types.ts` defines `{ items, pagination }`, yet services accept `{ payments }`, `{ balances }`, `{ requests }`, `{ data }` (for single objects), raw arrays, or omit `pagination`; Student bounded-context uses `parseStrictContextPaginationMeta` while other services synthesize fallbacks | Inconsistent backend payloads crash strict bounded-context checks or hide DB truncation bugs | Mandate single canonical list envelope `{ items: T[], pagination: { page, limit, total, totalPages } }` with `totalPages = 1` when `total === 0`, deterministic tie-break sort, & strict validation (**Decision D**). |
| **5. Tenant ID Normalization & Optional Checks** | `TenantProvider` trims `tenantId`; `parseAuthenticatedUser` stores untrimmed `tenantId`; `header.tsx`, `school-admin-dev-auth.ts`, `8` pages, & `4` school services compare raw strings; `5` school services skip tenant check if `expectedTenantId` is `undefined\|null` | Whitespace-padded IDs fail closed inconsistently or silent nulls skip client sanity checks | Trim `tenantId` at auth boundary, unify comparisons onto `areTenantIdentitiesEqual`, make `expectedTenantId` mandatory in all school service validators, and enforce server-derived tenant + Force RLS (**Decision E**). |
| **6. Academic Period Lock Scope & Student Historical Access** | `enrollment-schema.ts` locks on `AcademicYear` `COMPLETED\|ARCHIVED`; `teacher-portal-schema.ts` locks on `AcademicYear` OR `AcademicTerm`; `student-portal-service.ts:2636` rejects `COMPLETED` enrollments with `403` on courses/grades/attendance | Students lose access to completed term/year transcripts/grades; year closure could orphan active terms | `COMPLETED`/`ARCHIVED` years & terms block mutations; `PLANNED` permits drafts only; prevent archiving year with active terms; Students retain **read-only** historical access for `COMPLETED` enrollments (`Decision F`). |
| **7. Duplicate DTO Shapes & Optional Required Fields** | `StudentBalanceSummary.tenantId?` & `FinancialReportSummary.tenantId?` typed optional in `accountant.types.ts` while mandatory in `accountant-service.ts`; local `isAbortError` copies in 5 Student hooks omit `ApiError.isCancellation` | TypeScript allows constructing summaries without `tenantId` that fail service checks; cancelled Student requests show false errors | Require non-optional `tenantId: string` on all school DTOs and replace local `isAbortError` copies with shared `ApiError.isCancellation` check. |
| **8. Idempotency & Mutation Signal Support** | `submitPlainTextAssignment` sends `Idempotency-Key`, whereas `createPayment` omits `Idempotency-Key` (documented in `PaymentCreationModal.tsx:1245`); Assessment/Announcement mutations omit `AbortSignal` | Retrying an interrupted `POST /finance/payments` risks duplicate payments | Require `Idempotency-Key` header on `POST /finance/payments` alongside student assignment submissions; thread optional `signal` uniformly across services. |
| **9. Single-Service Permission & Ownership Drift** | `teacher-portal-service.ts:1304` relaxes `teacherId` check under `courses.read`; `createMyAnnouncement` requires `announcements.read + create` vs `.create` alone elsewhere; `academic-structure-service` & `getTeacherProfile`/`updateTeacherProfile` skip client `actor` RBAC guards | Uneven frontend service boundary protection | Enforce uniform `OfferingInstructor` shared ownership on `offeringId`, standardize service `actor` permission helpers, and enforce authoritative RBAC on backend. |
| **10. Distinct Status Enums** | Multiple domain lifecycles (`StudentAccountStatus`, `SchoolStaffAccountStatus`, `ProposedTenantStatus`, `EnrollmentLifecycleStatus`, `PaymentStatus`, LMS statuses) | Collapsing status enums in DB/API would allow illegal cross-entity transitions | Keep every domain status enum explicitly separated (`StudentAccountStatus` !== `EnrollmentLifecycleStatus` !== `PaymentStatus` !== `AcademicCalendarStatus`). |

---

## 5. Finalized Decision Register & Release 2 Deferrals

### A. Approved & Locked Foundational Decisions (`Step 8.6B` — Mandatory)
- **Decision A**: Canonical `offeringId` (`CourseOffering`) + separate `OfferingInstructor` membership; shared co-instructor coursework/LMS access; student access via owned enrollment & curriculum.
- **Decision B**: Integer `*Minor` monetary units + ISO-4217 `currency` across all roles; `VERIFIED`-only balance reduction; backend authoritative arithmetic; PostgreSQL `BIGINT` safe-integer limit/serialization rule (`number` within safe bounds, explicit versioning if larger).
- **Decision C**: `payments.create` independent of `payments.read`/`students.read`; dedicated minimal cashier lookup exposing selection identity, outstanding balance, and eligible unpaid fees without payment history/receipts/verification/notes.
- **Decision D**: `{ items: T[], pagination: { page, limit, total, totalPages } }` only (`totalPages = 1` if `total === 0`); deterministic tie-breaker sort; strict validation on bounded authorization contexts.
- **Decision E**: Backend-derived & verified tenant identity (`X-Requested-Tenant-Domain` untrusted hint only); PostgreSQL `ENABLE` + `FORCE ROW LEVEL SECURITY` with transaction-scoped `set_config('app.current_tenant_id', $1, true)` and non-`BYPASSRLS` split DB roles; tenant-aware composite FKs.
- **Decision F**: `COMPLETED`/`ARCHIVED` year & term locks; no year archive with active terms; reopen requires authorized action & audit; `PLANNED` permits LMS drafts only (`ACTIVE` required to publish/take attendance/submit); Student completed-enrollment history read-only; optional period on skill/standalone enrollments; preserve immutable enrollment/transfer/program-change logs.

### B. Engineering Standards Finalized from Existing Code
- Adopt `ApiError` normalized `{ code?, message, errors?: Record<string, string[]> }` error contract (`api-error.ts`).
- Enforce `Idempotency-Key` (`8–128` printable chars) on `POST /finance/payments` and `POST /student/assignments/:id/submissions`.
- Keep school calendar dates as strict `YYYY-MM-DD` strings (`DATE`) and timestamps as ISO-8601 UTC (`TIMESTAMPTZ`), with server-evaluated `schoolTimezone` + `schoolToday`.
- Protect receipts behind short-lived `https:` signed URLs (`<= 5 min`) or authorized binary download endpoints (`FORBIDDEN_RECEIPT_STORAGE_KEYS` never serialized).
- Preserve existing `PERMISSIONS.*` and `PLATFORM_PERMISSIONS.*` strings without breaking changes.

### C. Approved Product Decisions (`PROD-01`–`PROD-09` — Approved in Step 8.6C.3C)
*(Authoritative details maintained in [database-architecture-decisions-and-readiness.md](./database-architecture-decisions-and-readiness.md) §2)*:
1. **`PROD-01` (Approved)**: Reject overpayments (`amountMinor > remainingMinor` / `> outstandingBalanceMinor` -> `400`/`409`) in Release 1 (`ETB` 2-decimal precision; non-2-decimal currency exponents deferred to Release 2).
2. **`PROD-02` (Approved)**: Block archiving/completing an `AcademicYear` while `ACTIVE` child terms remain (`409 Conflict`).
3. **`PROD-03` (Approved)**: DB enforces **strictly one `ACTIVE` academic year per tenant** via partial unique index **`uq_academic_year_single_active` (`(tenant_id) WHERE status = 'ACTIVE'`)** while allowing new `PLANNED` (and historical `COMPLETED`/`ARCHIVED`) years concurrently (`school_settings.default_academic_year_id` stays strictly a UI/operational default preference).
4. **`PROD-04` (Approved)**: Teachers may correct submitted attendance **during an `ACTIVE` term**, requiring a **mandatory reason** (`5–300` chars) and appending immutable **`attendance_revisions`** audit history (`Class 1`); post-completion corrections are blocked for ordinary teacher edits (`409`) and require an **authorized exceptional process** (DTO `isEditable` is a derived UI display hint only).
5. **`PROD-05` (Approved)**: A **`SUSPENDED` student account cannot access the platform** or **any current or historical academic records** (`403` + immediate session revocation — `COMPLETED` enrollment status never overrides account suspension); **authorized school staff retain historical access** per RBAC.
6. **`PROD-06` (Approved)**: **`PENDING` enrollments reserve section capacity alongside `ACTIVE` enrollments** (`academic_sections FOR UPDATE` lock checking `COUNT(status IN ('PENDING', 'ACTIVE')) <= capacity`); `PENDING -> ACTIVE` promotes in place without double-counting; `REJECTED`, cancelled (`WITHDRAWN`), and expired requests release capacity cleanly (paired with student-year `uq_enrollment_active_grade_year`).
7. **`PROD-07` (Approved Baseline)**: Partial uniqueness restricted to concrete sectioned `PROGRAM_COURSE` (`CourseOffering`); standalone/skill cohorts stay flexible.
8. **`PROD-08` (Approved)**: Phase 2 reserved modules (`refunds`, `invoices`, `waivers`, `PENDING` student self-enrollment UI, `notifications`, `live-classes`, `recordings`, `report-cards`, `analytics`, `groups`, `SUPPORT.*`, `AUDIT_LOGS.READ`, `ai`) excluded from Release 1 operational schemas & functions.
9. **`PROD-09` (Approved Baseline)**: `REJECTED` payments remain terminal in Release 1 (`1:1 UNIQUE (tenant_id, payment_id)`, replacement `POST /finance/payments` + fresh `Idempotency-Key` required).

### D. Approved Architecture & Infrastructure Decisions (`ARCH-01`–`ARCH-07` — Approved in Step 8.6C.3C)
1. **`ARCH-01` (Approved)**: Stateful PostgreSQL-backed sessions (`platform_auth_sessions` & RLS-protected `school_auth_sessions`) storing SHA-256 token hashes; host-only `HttpOnly; Secure; SameSite=Lax` cookies; CSRF protection + strict origin checks; immediate revocation; domain resolved before school session access; frontend Axios clients enable `withCredentials: true` + CSRF support.
2. **`ARCH-02` (Approved)**: Local dev & CI use dedicated migration steps; staging & production run a separate pre-deployment migration job with `edu_migrator` credentials never mounted in API runtime; DBA bootstrap documented separately; backward-compatible expand/deploy/contract migrations.
3. **`ARCH-03` (Approved)**: Private S3-compatible storage (MinIO locally); private receipts (`payment_receipts`) strictly separated from public branding assets (`school_media_assets`); DB stores internal storage keys; verified tenant/permission checks before short-lived signed URLs or authenticated download endpoints.
4. **`ARCH-04` (Approved)**: PostgreSQL `FOR UPDATE SKIP LOCKED` polling on consolidated `outbox_events` (`background_jobs` merged cleanly) for Release 1 via dedicated **`edu_worker_runtime`** (HTTP `edu_school_runtime` never claims cross-tenant events); restore tenant context before data access; no PII/financial secrets in payloads.
5. **`ARCH-05` (Approved)**: Same-origin edge reverse proxy with `Host` / trusted edge-overwritten `X-Forwarded-Host` inside strict proxy IP/CIDR allowlist (never `trust proxy = true`); only `VERIFIED && ACTIVE` domains resolved; `X-Requested-Tenant-Domain` never authoritative; Vite `/api` proxy locally; `session.tenantId === resolvedTenantId`.
6. **`ARCH-06` (Approved)**: Corrected Hybrid Architecture (`edu_school_runtime`, `edu_platform_service`, `edu_worker_runtime` all `NOBYPASSRLS`; `NOLOGIN edu_support_rpc_owner` owning static-SQL `platform_rpc.*` `SECURITY DEFINER` RPCs; `school_onboarding_states` protected via dual RLS; zero direct `users` grants on `edu_platform_service`).
7. **`ARCH-07` (Approved)**: PostgreSQL `pgvector` for Release 2 AI retrieval (`FORCE RLS` + relational ACL pre-filters); verify host `pgvector` support; model/dimensions decided in Release 2 design; **zero AI tables or functions in Release 1 per `PROD-08`**.

### E. Remaining Release 2 Scope Extensions (Explicitly Deferred per `PROD-08`)
- Confirming exact non-2-decimal currency exponent tables, Release 2 AI embedding model & vector dimensions (`ARCH-07`), and future Phase 2 functional contracts (`invoices`, `payments.refund`, fee waivers, `notifications`, `live-classes`, school audit log & support submission UIs).

---

## 6. Backend Readiness Assessment

### 6.1 Internal Consistency & Compatibility
- The unified contract across Docs 1–6 is **internally consistent**: Decisions A–F integrate cleanly without introducing competing pagination envelopes, conflicting monetary scales, or inconsistent permission requirements.
- The existing frontend maps onto ~80% of this target specification cleanly via targeted service/DTO refactoring, with zero structural UI redesign needed.

### 6.2 Mandatory Frontend Alignments Before / Alongside Backend Implementation
*(Combining Step 8.5F regression findings and Step 8.6B approved contract deltas)*:
1. **Contract Migrations (Required to match Docs 2–5)**:
   - Migrate Teacher Coursework (`types`, `schemas`, `teacher-portal-service.ts`, hooks/pages) from `teacherAssignmentId` to canonical `offeringId`.
   - Migrate Accountant DTOs, schemas, `accountant-service.ts`, `financial-csv-export.ts`, and Finance UI from float major units to `*Minor` integers + `currency`, add `Idempotency-Key` to `createPayment`, and make `tenantId: string` required.
   - Decouple `PaymentCreationModal`, `usePaymentCreation`, and `/accountant/students` (or dedicated route entry) onto the minimal `payments.create` cashier lookup endpoints (`GET /finance/payment-entry/students` and `.../fee-options`).
   - Update `student-portal-service.ts` (`buildActiveEnrollmentMap` & `loadAuthorizedLearningContext`) to include `COMPLETED` enrollments for **read-only** historical access while blocking `POST .../submissions` on non-`ACTIVE` enrollments/periods.
2. **Pre-Existing Frontend Hardening Gaps (From Step 8.5F)**:
   - Fix raw `tenantId ===` comparisons (`header.tsx`, `school-admin-dev-auth.ts`, `8` School Admin pages, `4` school services), trim `tenantId` in `parseAuthenticatedUser`, and remove optional `expectedTenantId` bypasses in the `5` School Admin/Website services.
   - Fix `assertNoExposedReceiptStorageFields` inside `parsePaymentReceipt`, migrate `useAssessmentScorebook`, `useProgramChangeQueue`, `useStudentEnrollments`, `SupportTicketDetailModal`, `AdminDetailModal`, `AuditLogDetailModal`, `StaffDetailModal`, `StudentFinancialLedgerModal`, fix `isAbortError` (`ApiError.isCancellation`) in `5` Student hooks, and key detail modals on `(ownerKey + recordId)`.
   - Expand Vitest coverage for Student Portal (currently `0%`), scorebook saves, cashier `payments.create`-only workflow, and modal cross-owner isolation.

### 6.3 Critical Database Relationships & Recommended Implementation Sequence
- **Critical DB Attention Points**: Composite `(tenant_id, id)` FKs on all tenant children; partial unique `uq_academic_year_single_active` (`PROD-03`); partial unique `NULLS NOT DISTINCT` on `CourseOffering` (preventing co-instructor duplication while permitting parallel classes/terms/sections); partial unique single-active grade enrollment per `(tenant_id, student_id, academic_year_id)` + **`academic_sections FOR UPDATE` section capacity reservation across `PENDING` + `ACTIVE` (`PROD-06`)**; immutable ledger/revision tables (`payments`, `payment_verifications`, `assessment_grade_revisions`, **`attendance_revisions` (`PROD-04`)**, `announcement_revisions`, `enrollment_section_transfers`, `program_change_requests`); non-`BYPASSRLS` Prisma transaction wrapper with `FORCE ROW LEVEL SECURITY`.
- **Recommended Sequence (Stage 1.3 Complete -> Ready for Stage 2 Entry)**:
  1. **Step 8.6D — Stage 1 Complete; Stage 2 Pending**: Authoritative Release 1 Prisma schema (`backend/prisma/schema.prisma`, `55` models) and Prisma `7.10.1` toolchain configuration are authored and verified (`Stages 1.2–1.3.1.3`); **Stage 2** companion SQL migrations (`ENABLE`/`FORCE ROW LEVEL SECURITY` on Tier 3 + `support_tickets*` + `school_onboarding_states`, PostgreSQL bootstrap, `edu_*` roles/grants, DB constraints/triggers, `platform_rpc.*` `SECURITY DEFINER` functions) remain unimplemented.
  2. **Backend Core Foundation**: Domain reverse-proxy CIDR middleware (`ARCH-05`), stateful cookie/CSRF session validator (`ARCH-01`), transaction-scoped RLS wrappers (`schoolPrisma`, `platformPrisma`, `workerPrisma`), shared pagination/error/idempotency middleware.
  3. **Incremental Backend + Synchronized Frontend Cutover**: Implement & contract-test in order: (a) Auth + Platform Admin + Onboarding/Domains -> (b) School Profile/Settings/Media/Staff/Academic/Programs/Offerings -> (c) Students & Enrollments -> (d) Finance (`*Minor`, `payments.create` lookup, private S3/MinIO receipts, 13-step verification) -> (e) Teacher & Student LMS (`offeringId`, period/historical read-only rules) -> (f) `edu_worker_runtime` PostgreSQL `SKIP LOCKED` outbox worker, plus Release 2 extension modules when contracted.
