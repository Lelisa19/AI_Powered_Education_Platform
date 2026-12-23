# Cross-Role Contract Consistency Matrix & Unresolved Decision Register

**Document ID**: `Step-8.6B / Doc-6`  
**Purpose**: Consolidate every cross-role entity/DTO conflict discovered in the frontend codebase, map canonical resolutions aligned with Approved Decisions A–F, classify all unresolved technical/product/security decisions transparently, and assess readiness for Step 8.6C / backend implementation.  
**Scope**: Complete cross-role reconciliation spanning `PLATFORM_ADMIN`, `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, and `STUDENT`.  
**Revision Status**: Draft for Step 8.6B Architectural Review (`2026-12-19`).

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

## 2. Approved Decisions & Unresolved Assumptions Incorporated

- **Locked Decisions**: All six mandatory product decisions (`A` Canonical Offering Identity, `B` Integer Minor-Unit Finance, `C` `payments.create` Permission Decoupling & Minimal Lookup, `D` `{ items, pagination }` Envelope, `E` Server-Derived Tenant Identity + Force RLS, `F` Academic Period / `PLANNED` Drafts / Historical Completed Read-Only Rules).
- **Unresolved Decisions**: Explicitly enumerated in Section 5 without silent assumptions (auth transport, overpayment/advance credit, future non-2-decimal currency precision, academic year completion cascade & single-active constraints, refund/waiver/notification/AI endpoint contracts).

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

## 5. Unresolved Decision Register

### A. Approved & Locked Decisions (Finalized by Product — Mandatory)
- **Decision A**: Canonical `offeringId` (`CourseOffering`) + separate `OfferingInstructor` membership; shared co-instructor coursework/LMS access; student access via owned enrollment & curriculum.
- **Decision B**: Integer `*Minor` monetary units + ISO-4217 `currency` across all roles; `VERIFIED`-only balance reduction; backend authoritative arithmetic; PostgreSQL `BIGINT` safe-integer limit/serialization rule (`number` within safe bounds, explicit versioning if larger).
- **Decision C**: `payments.create` independent of `payments.read`/`students.read`; dedicated minimal cashier lookup exposing selection identity, outstanding balance, and eligible unpaid fees without payment history/receipts/verification/notes.
- **Decision D**: `{ items: T[], pagination: { page, limit, total, totalPages } }` only (`totalPages = 1` if `total === 0`); deterministic tie-breaker sort; strict validation on bounded authorization contexts.
- **Decision E**: Backend-derived & verified tenant identity (`X-Requested-Tenant-Domain` untrusted hint only); PostgreSQL `ENABLE` + `FORCE ROW LEVEL SECURITY` with transaction-scoped `SET LOCAL` and non-`BYPASSRLS` DB role; tenant-aware composite FKs.
- **Decision F**: `COMPLETED`/`ARCHIVED` year & term locks; no year archive with active terms; reopen requires authorized action & audit; `PLANNED` permits LMS drafts only (`ACTIVE` required to publish/take attendance/submit); Student completed-enrollment history read-only; optional period on skill/standalone enrollments; preserve immutable enrollment/transfer/program-change logs.

### B. Engineering Decisions Finalized from Existing Code & Technical Requirements
- Adopt `ApiError` normalized `{ code?, message, errors?: Record<string, string[]> }` error contract (`api-error.ts`).
- Enforce `Idempotency-Key` (`8–128` printable chars) on `POST /finance/payments` and `POST /student/assignments/:id/submissions`.
- Keep school calendar dates as strict `YYYY-MM-DD` strings (`DATE`) and timestamps as ISO-8601 UTC (`TIMESTAMPTZ`), with server-evaluated `schoolTimezone` + `schoolToday`.
- Protect receipts behind short-lived `https:` signed URLs or authorized binary streams (`FORBIDDEN_RECEIPT_STORAGE_KEYS` never serialized).
- Preserve existing `PERMISSIONS.*` and `PLATFORM_PERMISSIONS.*` strings without breaking changes.

### C. Product Decisions Still Unresolved (Do Not Assume in Code)
1. **Overpayment & Advance Credit Policy (`Decision B`)**: Existing schemas reject `amountMinor > outstandingBalanceMinor`. Confirm whether advance-credit balances or overpayments will remain permanently forbidden or require a future credit-wallet contract.
2. **Multi-Currency Decimal Exponents (`Decision B`)**: Existing utilities hardcode `100` (`ETB`, 2 decimals). Confirm whether `0`-decimal (`JPY`) or `3`-decimal (`KWD`) currencies are in roadmap scope before building the currency-exponent table.
3. **Academic Year Completion & Active Children (`Decision F`)**: When a School Admin marks an `AcademicYear` `COMPLETED`, must active `AcademicTerm`s and open `ACTIVE` student enrollments (a) block closure until manually closed, OR (b) transition via an explicit atomic batch-close workflow (`ACTIVE -> COMPLETED`)? Same for whether creating a `Term` as `ACTIVE` is prohibited inside a `PLANNED` year.
4. **Single-Active Academic Year vs. Overlapping Active Years**: `AcademicYearMutationResponse.previousActiveAcademicYear` hints at a single-active-year policy per school; confirm whether a school may run two `ACTIVE` academic years concurrently during term overlap or strictly one.
5. **Reopening & Post-Lock Attendance Correction Policy**: Confirm exact role/permission (`academic_years.activate` + mandatory reason) for `COMPLETED -> ACTIVE` reopening, and whether Teacher Attendance sessions have a time window (e.g., `24h` vs `term.status === 'ACTIVE'`) after submission before `session.isEditable` locks.
6. **Student Visibility During `SUSPENDED` Enrollment or `PENDING` Account Status**: Confirm whether a `SUSPENDED` enrollment stays completely hidden or remains read-only in `/student/courses`, and finalize exact restricted dashboard copy/endpoints under `allowPendingStudentPortalAccess`.
7. **Assignment Deletion / Reversion Policy**: Confirm whether `PUBLISHED` assignments with zero submissions may revert to `DRAFT`, and whether `DRAFT` coursework deletion follows Assessment `Step 7.8F` rules when a period closes.
8. **Future Module Specifications**: Refunds (`payments.refund`), Invoices (`/finance/invoices`), Fee Waiver (`-> WAIVED`), Student Self-Enrollment approval (`PENDING` -> `ACTIVE | REJECTED`), Notifications (`/notifications`), Live Classes, School Support Submission (`SUPPORT.*`), School Audit Logs (`AUDIT_LOGS.READ`), and AI Assistant endpoints remain unspecified in existing frontend modules and require dedicated contracts prior to implementation.

### D. Backend Implementation Decisions Remaining
1. **Authentication Session Transport (`README.md:110`)**: Confirm `HttpOnly; Secure; SameSite` cookie sessions (requiring `withCredentials: true` + CSRF mitigation on cross-origin dev/custom domains) vs Authorization header JWT + refresh rotation.
2. **Express / Prisma Validation & RLS Execution Architecture**: Exact Prisma `$extends` / async-local-storage `$transaction` helper enforcing `SET LOCAL app.current_tenant_id` without pooled connection leakage.
3. **File Storage & Async Queue Technology**: Target S3-compatible object storage vs local volume for receipts/branding, plus Redis/BullMQ vs DB transactional outbox (`backend/src/events/`) for emails/notifications/AI indexing.

### E. Security Decisions Requiring Explicit Review
1. **Platform Admin Privilege Boundary**: Confirm whether Platform Admin actions querying tenant summaries (`Onboarding`, `Support`) use a narrow read-only DB role/view rather than disabling RLS globally.
2. **Reverse-Proxy Trust Chain (`X-Requested-Tenant-Domain`)**: Lock strict trusted reverse-proxy host validation (`Host` vs allowed custom domain SNI/DNS records) so untrusted clients cannot spoof tenant domains across deployments.
3. **Account Lockout, Invitation Token TTL & Session Revocation**: Confirm expiration TTLs for Staff/Platform invitations (`24h`–`72h`), brute-force rate limits on `/auth/login` & `/invitations/validate`, and immediate session invalidation upon staff disable / student suspension / password change.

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
- **Critical DB Attention Points**: Composite `(tenant_id, id)` FKs on all tenant children; partial unique `NULLS NOT DISTINCT` on `CourseOffering` (preventing co-instructor duplication while permitting parallel classes/terms/sections); partial unique single-active grade enrollment per `(tenant_id, student_id, academic_year_id)`; immutable ledger tables (`payments`, `assessment_grade_revisions`, `enrollment_section_transfers`, `program_change_requests`); non-`BYPASSRLS` Prisma transaction wrapper with `FORCE ROW LEVEL SECURITY`.
- **Recommended Sequence**:
  1. Resolve Open Product Decisions (§5.C) & Authentication Transport ADR (`§5.D.1`).
  2. **Step 8.6C / Database Architecture**: Author authoritative PostgreSQL + Prisma schema, composite constraints, RLS policies, and migration tests.
  3. **Backend Core Foundation**: Auth/session middleware, domain-to-tenant resolver, transaction-scoped RLS Prisma wrapper, shared pagination/error/idempotency middleware.
  4. **Incremental Backend + Synchronized Frontend Cutover**: Implement & contract-test in order: (a) Auth + Platform Admin + Onboarding/Domains -> (b) School Profile/Settings/Staff/Academic/Programs/Offerings -> (c) Students & Enrollments -> (d) Finance (`*Minor`, `payments.create` lookup, receipt storage, verification) -> (e) Teacher & Student LMS (`offeringId`, period/historical read-only rules) -> (f) Background Jobs, Notifications, Live Classes, & AI RAG retrieval.
