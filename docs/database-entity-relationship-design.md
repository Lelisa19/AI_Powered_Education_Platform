# Database Entity Relationship Design

- **Purpose**: Define the complete conceptual and logical entity-relationship (ER) model, column invariants, tenant-aware composite foreign keys, uniqueness rules, lifecycle states, and Mermaid ER diagrams across all 17 platform and school domains.
- **Scope**: Conceptual and logical PostgreSQL schema covering Global Control Plane (`PLATFORM_ADMIN`), School Identity, Academic Structure, Course Offerings, Enrollments, LMS (`TEACHER` & `STUDENT`), Financial Ledger & Receipts (`SCHOOL_ACCOUNTANT` & `SCHOOL_ADMIN`), Support/Audit, and Outbox/AI Foundations.
- **Source Files Inspected**:
  - Step 8.6B specs: `docs/shared-domain-and-dto-contracts.md`, `docs/cross-role-endpoint-contracts.md`, `docs/lifecycle-and-state-transitions.md`, `docs/authorization-and-rls-contract.md`, `docs/shared-api-standards.md`, `docs/cross-role-contract-consistency-and-open-decisions.md`
  - Step 8.6C domain baseline: `docs/database-domain-architecture.md`
  - Frontend types & schema limits: `frontend/src/modules/academic/{types,schemas}/*`, `frontend/src/modules/programs-courses/{types,schemas}/*`, `frontend/src/modules/enrollment/{types,schemas}/*`, `frontend/src/modules/students/{types,schemas}/*`, `frontend/src/modules/teachers/{types,schemas,constants}/*`, `frontend/src/modules/student-portal/{types,schemas}/*`, `frontend/src/modules/accountants/{types,schemas}/*`, `frontend/src/modules/school-admin/{types,schemas}/*`, `frontend/src/modules/website-builder/{types,schemas}/*`, `frontend/src/modules/tenants/types/*`, `frontend/src/modules/domains/types/*`, `frontend/src/modules/onboarding/types/*`, `frontend/src/modules/platform-admin/types/*`, `frontend/src/modules/settings/{types,schemas}/*`, `frontend/src/modules/support/{types,schemas}/*`
- **Approved Decisions Incorporated**: Decisions A (Canonical `CourseOffering` `offeringId` + `OfferingInstructor` membership), B (Integer minor units `BIGINT` + ISO-4217 currency + `VERIFIED`-only balance reduction), C (`payments.create` isolation from `payments.read`, receipts, and verification audits), D (`{ items, pagination }` contract), E (Authoritative RLS + tenant-aware composite FKs on school tables + split non-`BYPASSRLS` runtime/worker roles + zero synthetic `tenant_id` on global tables), F (`PLANNED`/`ACTIVE`/`COMPLETED`/`ARCHIVED` academic locks + optional year/term on `SKILL_BASED`/`STANDALONE` + read-only historical student access), **`PROD-01`–`PROD-09` (APPROVED)**, and **`ARCH-01`–`ARCH-07` (APPROVED)**.
- **Unresolved / Deferred Scope**: Only Release 2 scope extensions tracked in Section 6 (Phase 2 modules per `PROD-08`, Release 2 AI embedding model & vector dimension choice per `ARCH-07`).
- **Revision Status**: Step 8.6D Stage 1.3.1.3 Verified Specification (`2026-12-25`). Completed Step 8.6C decisions (`PROD-01`–`PROD-09`, `ARCH-01`–`ARCH-07`) and Stage 1.2–1.3.1.3 Prisma `7.10.1` schema (`backend/prisma/schema.prisma`, `55` Release 1 models), package/TS/config setup, generated client capability, and schema/TS checks; Stage 2 SQL migrations, PostgreSQL bootstrap, roles/grants, RLS policies, DB constraints/triggers, `SECURITY DEFINER` RPCs, and Express backend services remain unimplemented.

---

## 1. Tenant-Aware Relational Design Standard (Task 4)

### 1.1 The Composite Tenant Key Pattern
Every strictly **School Tenant-Owned (Tier 3)** entity uses:

1. **Surrogate UUID Primary Key**: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()` — preserves clean single-UUID API identifiers across all REST endpoints and DTOs.
2. **Mandatory Non-Null Tenant Column**: `tenant_id UUID NOT NULL REFERENCES tenants(id)`.
3. **Tenant-Composite Unique Key**: `CONSTRAINT uq_<table>_tenant_id UNIQUE (tenant_id, id)`.
4. **Composite Child Foreign Keys**: Every relationship to another tenant-owned parent table `parent` MUST declare:
   ```sql
   FOREIGN KEY (tenant_id, parent_id) REFERENCES parent(tenant_id, id) ON DELETE RESTRICT
   ```

**Why this guarantees cross-tenant relational impossibility**:
Even if application code omits a `WHERE tenant_id = ?` check, or a maintenance script operates outside RLS, PostgreSQL refuses any insert or update referencing a `parent_id` belonging to a different `tenant_id`. Specifically, PostgreSQL guarantees:
- A `Payment` in Tenant A cannot reference a `Student` or `FeeAssignment` in Tenant B.
- A `StudentEnrollment` in Tenant A cannot point to a `Program`, `Course`, `AcademicYear`, or `AcademicSection` in Tenant B.
- An `OfferingInstructor` in Tenant A cannot link a `TeacherProfile` from Tenant B to a `CourseOffering` in Tenant A.
- An `Assessment`, `CourseworkAssignment`, `AttendanceSession`, or `CourseAnnouncement` cannot belong to another tenant's `CourseOffering`.
- An `AssignmentSubmission` or `AttendanceRecord` cannot combine a Tenant A parent with a Tenant B `Student` or `StudentEnrollment`.
- A `PaymentReceipt` cannot attach to another tenant's `Payment`.

### 1.2 PostgreSQL `MATCH SIMPLE` Nullable FK Guardrail
Where an optional child foreign key exists alongside a parent foreign key (e.g., `school_settings.default_term_id`, `course_offerings.term_id`, `student_enrollments.section_id`, `fee_assignments.enrollment_id`, `assessment_results.enrollment_id`):
- PostgreSQL default foreign key matching (`MATCH SIMPLE`) skips composite FK validation whenever **any** referencing column is `NULL`. Consequently, relying **only** on a compound child FK such as `FOREIGN KEY (tenant_id, academic_year_id, term_id) REFERENCES academic_terms (tenant_id, academic_year_id, id)` paired with `CHECK (term_id IS NULL OR academic_year_id IS NOT NULL)` still leaves two distinct failure modes depending on whether an independent parent FK exists:
  1. When `term_id IS NULL` and `academic_year_id IS NOT NULL`, `MATCH SIMPLE` **skips the compound term FK entirely**, so the `CHECK` alone does **not** prove `academic_year_id` exists in `academic_years` under `tenant_id` unless an **independent parent FK** `(tenant_id, academic_year_id) -> academic_years(tenant_id, id)` is ALSO declared!
  2. Conversely, relying only on separate flat FKs `(tenant_id, academic_year_id)` and `(tenant_id, term_id)` without the compound `(tenant_id, academic_year_id, term_id)` FK + pairing `CHECK` fails to reject supplying `term_id` with `academic_year_id IS NULL`, `Year1 + Term_From_Year2`, `Class1 + Section_From_Class2`, or `StudentA + Fee_From_StudentB`.
- **Three-Part Pattern for Optional Hierarchical Relationships**:
  - **Pattern A (Parent Present or Nullable + Optional Child)**: Declare **all three**: (1) an **independent parent FK** `(tenant_id, parent_id) -> parents(tenant_id, id)` (always validates `parent_id` whenever non-null, even if `child_id IS NULL`), (2) a **compound child FK** `(tenant_id, parent_id, child_id) -> children(tenant_id, parent_id, id)` referencing a unique key on `children`, and (3) an explicit **pairing `CHECK`** `CHECK (child_id IS NULL OR parent_id IS NOT NULL)` whenever `parent_id` itself is nullable (implicit when `parent_id` is `NOT NULL`).
  - **Pattern B (All-or-None Bound Nullable Tuple)**: Where a domain `CHECK` forces two columns to be simultaneously `NULL` or simultaneously `NOT NULL` (such as `course_offerings.(program_id, program_course_id)` governed by `scope`), `MATCH SIMPLE` either skips the compound FK when **both** are `NULL` or validates **all** columns together when **both** are `NOT NULL` — avoiding redundant single-parent FKs while preserving strict relational integrity.
  - **Pattern C (All-Non-Null Compound FKs)**: Where neither parent nor child FK is nullable (`assignment_submissions`, `attendance_records`, `assessments`, `assessment_results.(tenant_id, offering_id, assessment_id)`), `MATCH SIMPLE` is never skipped and always validates both tenant and hierarchy atomically.
- **Forbidden Action**: Never use `ON DELETE SET NULL` on a composite `(tenant_id, fk_id)` constraint without PostgreSQL 15+ column-list syntax `ON DELETE SET NULL (fk_id)`, as standard `ON DELETE SET NULL` attempts to nullify `tenant_id` and fails or violates `NOT NULL`. Use `ON DELETE RESTRICT` across operational academic/financial history.

### 1.3 Global Entities Exception (Zero Fake `tenant_id`)
Global Tier 1 tables (`tenants`, `platform_admins`, `platform_admin_credentials`, `platform_admin_restricted_permissions`, `platform_admin_invitations`, `platform_settings`, `platform_auth_sessions`) do **not** add synthetic or sentinel `tenant_id` values. Cross-tenant bridge tables (`domains`, `platform_audit_logs`, `outbox_events` — with `background_jobs` consolidated into `outbox_events` per `ARCH-04`) carry a **nullable** `tenant_id` (or `target_tenant_id`) referencing `tenants(id)` directly, whereas tenant-required platform-visible operational tables (`primary_admin_invitations`, `school_onboarding_states`, `support_tickets`) carry non-null `tenant_id REFERENCES tenants(id)`. Note `school_onboarding_states`, `support_tickets`, and `support_ticket_messages` enforce dual-policy `ENABLE + FORCE ROW LEVEL SECURITY` (`ARCH-06`).

### 1.4 Nullable Composite FK Audit & Validity Rules (Clarification A)
To preserve optional `academic_year_id` / `term_id` relationships for `SKILL_BASED` programs and `STANDALONE_COURSE` enrollments (Decision F) while guaranteeing that `NULL` optional columns never bypass required parent existence or tenant consistency checks under `MATCH SIMPLE`:

| Relationship / Table | Parent Col vs. Optional Child Col | Independent Required / Parent FK | Compound Child FK & Target Unique Key | Mandatory `CHECK` Rule | Valid `NULL` Combinations | Invalid Combinations Rejected (`23514` / `23503`) | Tenant Consistency Guarantee |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`school_settings`** (`Year -> Term`) | `default_academic_year_id` (`NULL`able) -> `default_term_id` (`NULL`able) | `(tenant_id, default_academic_year_id) -> academic_years(tenant_id, id)` | `(tenant_id, default_academic_year_id, default_term_id) -> academic_terms(tenant_id, academic_year_id, id)` | `default_term_id IS NULL OR default_academic_year_id IS NOT NULL` | `(NULL, NULL)`; `(Y1, NULL)`; `(Y1, T1 in Y1)` | `(NULL, T1)` [`23514`]; `(Y1, T_in_Y2)` [`23503`]; `(Y_TenantB, NULL)` [`23503`] | Independent parent FK validates `Y1` when `term` is `NULL`; compound FK locks `term` to `(tenant_id, Y1)`. |
| **`course_offerings`** (`Year -> Term`) | `academic_year_id` (`NULL`able) -> `term_id` (`NULL`able) | `(tenant_id, academic_year_id) -> academic_years(tenant_id, id)` | `(tenant_id, academic_year_id, term_id) -> academic_terms(tenant_id, academic_year_id, id)` | `term_id IS NULL OR academic_year_id IS NOT NULL` | `(NULL, NULL)` & `(Y1, NULL)` on rolling `SKILL_BASED`/`STANDALONE` (**Decision F**); `(Y1, T1 in Y1)` | `(NULL, T1)` [`23514`]; `(Y1, T_in_Y2)` [`23503`]; `(Y_TenantB, NULL)` [`23503`] | Decision F optional year/term preserved while validating non-null year independently of `term_id`. |
| **`student_enrollments`** (`Year -> Term`) | `academic_year_id` (`NOT NULL` for Grade, `NULL`able for Skill/Standalone) -> `term_id` (`NULL`able) | `(tenant_id, academic_year_id) -> academic_years(tenant_id, id)` | `(tenant_id, academic_year_id, term_id) -> academic_terms(tenant_id, academic_year_id, id)` | `term_id IS NULL OR academic_year_id IS NOT NULL` + track exclusivity (§2 Domain 9) | `(NULL, NULL)` & `(Y1, NULL)` on `SKILL_BASED`/`STANDALONE`; `(Y1, NULL)` & `(Y1, T1)` on `GRADE_BASED` | `(NULL, T1)` [`23514`]; `GRADE_BASED` with `year=NULL` [`23514`]; `(Y1, T_in_Y2)` [`23503`]; cross-tenant `Y` with `term=NULL` [`23503`] | Prevents orphaned `term_id` or unvalidated `academic_year_id` under `MATCH SIMPLE`. |
| **`student_enrollments`** (`Class -> Section`) | `academic_class_id` (`NOT NULL` for Grade, `NULL` for Skill/Standalone) -> `section_id` (`NULL`able) | `(tenant_id, academic_class_id) -> academic_classes(tenant_id, id)` | `(tenant_id, academic_class_id, section_id) -> academic_sections(tenant_id, academic_class_id, id)` | `section_id IS NULL OR academic_class_id IS NOT NULL` + track exclusivity | `(C1, NULL)` (unassigned Grade); `(C1, S1 in C1)`; `(NULL, NULL)` on Skill/Standalone | `(NULL, S1)` [`23514`]; `(C1, S_in_C2)` [`23503`]; `(C_TenantB, NULL)` [`23503`] | Independent class FK validates unassigned class; compound FK forces section inside that class & tenant. |
| **`course_offerings`** (`Program + Course -> ProgramCourse` & `Section`) | `course_id` (`NOT NULL`); `program_id` + `program_course_id` (all-or-none `NULL`able); `section_id` (`NULL`able) | `(tenant_id, course_id) -> courses(tenant_id, id)`; optional `(tenant_id, section_id) -> academic_sections(tenant_id, id)` *(no extra `program_id` FK needed because `CHECK` enforces all-or-none pairing!)* | `(tenant_id, program_id, course_id, program_course_id) -> program_courses(tenant_id, program_id, course_id, id)` | `((scope = 'PROGRAM_COURSE' AND program_id IS NOT NULL AND program_course_id IS NOT NULL) OR (scope = 'STANDALONE_COURSE' AND program_id IS NULL AND program_course_id IS NULL AND section_id IS NULL))` | `(STANDALONE, prog=NULL, pc=NULL, sec=NULL, C1)`; `(PROGRAM, P1, PC1, sec=NULL\|S1, C1)` | `(PROGRAM, P1, pc=NULL)` [`23514`]; `(STANDALONE, sec=S1)` [`23514`]; mismatched `(P1, C1, PC_other)` [`23503`] | All-or-none `CHECK` prevents partial nulls from skipping compound FK while avoiding redundant FKs; service checks `section` class alignment. |
| **`student_enrollments`** & **`program_change_requests`** (`Student -> Replacement/Result Enrollment`) | `student_id` (`NOT NULL`) -> `replaces_enrollment_id` / `resulting_enrollment_id` (`NULL`able) | `(tenant_id, student_id) -> students(tenant_id, id)` | `(tenant_id, student_id, replaces_enrollment_id)` / `(tenant_id, student_id, resulting_enrollment_id) -> student_enrollments(tenant_id, student_id, id)` | `replaces_enrollment_id IS NULL OR replaces_enrollment_id <> id`; `((status = 'APPROVED' AND resulting_enrollment_id IS NOT NULL) OR (status <> 'APPROVED' AND resulting_enrollment_id IS NULL))` | Initial enrollment (`replaces=NULL`); `PENDING`/`REJECTED` request (`resulting=NULL`); linked replacement (`S1, E2 of S1`) | Replacement belonging to Student B or Tenant B [`23503`]; `APPROVED` request missing `resulting_enrollment_id` [`23514`] | Non-null `student_id` guarantees student check always runs; compound FK forces linked enrollment onto same `(tenant_id, student_id)`. |
| **`fee_assignments`** (`Student -> Enrollment`) | `student_id` (`NOT NULL`) -> `enrollment_id` (`NULL`able), optional `program_id`/`course_id`/`academic_year_id` | **`(tenant_id, student_id) -> students(tenant_id, id)`** (+ individual FKs `(tenant_id, program_id)`, `(tenant_id, course_id)`, `(tenant_id, academic_year_id)`) | `(tenant_id, student_id, enrollment_id) -> student_enrollments(tenant_id, student_id, id)` | Track alignment validated in service; monetary `CHECK (total_amount_minor > 0)` | `(S1, enrollment=NULL)` (general fee); `(S1, E1 of S1)` | Unlinked fee with invalid/Tenant B `student_id` [`23503`]; `(S1, E_of_S2)` [`23503`] | Required independent `(tenant_id, student_id)` FK prevents `enrollment_id = NULL` from bypassing student existence/tenant check. |
| **`payments`** (`Student -> FeeAssignment` & `Student -> Enrollment`) | `student_id` (`NOT NULL`) -> `fee_assignment_id` (`NULL`able), `enrollment_id` (`NULL`able) | **`(tenant_id, student_id) -> students(tenant_id, id)`** | `(tenant_id, student_id, fee_assignment_id) -> fee_assignments(tenant_id, student_id, id)` AND `(tenant_id, student_id, enrollment_id) -> student_enrollments(tenant_id, student_id, id)` | `student_id NOT NULL`; `amount_minor > 0` | `(S1, fee=NULL, enr=NULL)`; `(S1, F1 of S1, NULL)`; `(S1, F1 of S1, E1 of S1)` | Unallocated payment with wrong/Tenant B `student_id` [`23503`]; `(S1, Fee_of_S2, ...)` [`23503`] | Independent student FK locks unallocated payments; compound FKs prevent cross-student or cross-tenant fee/enrollment binding. |
| **`assessments`** & **`assessment_results`** (`Offering -> Assessment` & `Student -> Enrollment`) | `assessments`: `offering_id` (`NOT NULL`)<br>`assessment_results`: `offering_id` (`NOT NULL`), `assessment_id` (`NOT NULL`), `student_id` (`NOT NULL`), **`enrollment_id` (`NULL`able)** | **`assessment_results` MUST declare `(tenant_id, student_id) -> students(tenant_id, id)`** *(independent of nullable `enrollment_id`!)*; `assessments` declares `(tenant_id, offering_id) -> course_offerings(tenant_id, id)` | **`(tenant_id, offering_id, assessment_id) -> assessments(tenant_id, offering_id, id)`** (`NOT NULL` tuple) AND **`(tenant_id, student_id, enrollment_id) -> student_enrollments(tenant_id, student_id, id)`** (`enrollment_id` nullable) | `(entry_status = 'SCORED' AND score IS NOT NULL AND score >= 0) OR (entry_status <> 'SCORED' AND score IS NULL)` | `(assessment_results: S1, enr=NULL, O1, A1 of O1)`; `(S1, E1 of S1, O1, A1 of O1)` | `(S_invalid_or_TenantB, enr=NULL, O1, A1)` [`23503` via independent student FK!]; `(S1, E_of_S2)` [`23503`]; `(O1, A_of_O2)` [`23503`] | Independent `(tenant_id, student_id)` ensures historical/legacy unlinked grade rows (`enrollment_id = NULL`) cannot bypass tenant/student integrity; non-null `(tenant_id, offering_id, assessment_id)` is never skipped by `MATCH SIMPLE`. |
| **`assignment_submissions`** & **`attendance_records`** (`Offering -> Parent` & `Student -> Enrollment`) | All FK columns `NOT NULL` (`offering_id`, `assignment_id`/`session_id`, `student_id`, `enrollment_id`) | Validated unconditionally by `NOT NULL` compound FKs | `(tenant_id, offering_id, assignment_id)` / `(tenant_id, offering_id, session_id)` AND `(tenant_id, student_id, enrollment_id)` | Required `NOT NULL` (`ACTIVE` enrollment required for live submission/attendance) | None (`enrollment_id` is mandatory `NOT NULL`) | Any cross-tenant/cross-student/cross-offering ID rejected directly [`23503` / `23502`] | Zero nullable FK columns mean `MATCH SIMPLE` never skips validation. |
| **Other Single-Child Nullable FKs** (`primary_admin_invitations.accepted_by_user_id`, `domains.tenant_id`, `programs.academic_class_id`, `school_websites.published_by_user_id`, `students.*_by_user_id`, `offering_instructors.*_by_user_id`, `support_tickets.submitted_by_user_id`) | `tenant_id` (`NOT NULL` on all Tier 3 & tickets/invites) + single optional FK col (except `domains.tenant_id` single FK) | Each declares `(tenant_id, <optional_col>) -> <parent>(tenant_id, id)` (`domains`: `tenant_id -> tenants(id)`) | N/A (only 1 nullable column beside `NOT NULL` `tenant_id`) | Paired `CHECK`s where lifecycle governs nullability (`domains.classification`, `programs.program_type`, `primary_admin_invitations.status`) | `NULL` when lifecycle permits (`PLATFORM` domain, `SKILL_BASED` program, `PENDING` invite, `UNPUBLISHED` site) | Non-null child in wrong tenant or violating lifecycle discriminator [`23503` / `23514`] | Since only the leaf column is nullable and `tenant_id` is `NOT NULL` (except `domains`), `MATCH SIMPLE` skips ONLY when the optional column itself is intentionally `NULL`. |

---

## 2. Entity Specifications by Domain (Task 3)

### Domain 1 — Platform Administration (Global Control Plane)

| Entity (`table`) | Purpose & PK / Tenant Ownership | Required Fields | Optional / Nullable Fields | Relationships & Constraints | Lifecycle / Deletion Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **PlatformAdmin** (`platform_admins`) | SaaS operator identity (`PLATFORM_ADMIN`). **PK**: `id UUID`. **Tenant**: None (Global). | `email VARCHAR(254)`, `email_normalized VARCHAR(254)`, `first_name VARCHAR(100)`, `last_name VARCHAR(100)`, `is_super_admin BOOLEAN`, `status` (`ACTIVE`\|`INACTIVE`), `created_at`, `updated_at` | `last_login_at`, `created_by_admin_id UUID`, `disabled_at` | Self-FK `created_by_admin_id -> platform_admins(id)`. **UQ**: `(email_normalized)`. | `ACTIVE`/`INACTIVE`. Never hard-deleted once referenced in audit logs/ticket assignments. |
| **PlatformAdminCredential** (`platform_admin_credentials`) | Isolated password hash & lock state. **PK**: `platform_admin_id UUID`. **Tenant**: None. | `password_hash TEXT`, `password_updated_at`, `failed_attempts INT DEFAULT 0` | `locked_until TIMESTAMPTZ` | 1:1 FK `platform_admin_id -> platform_admins(id) ON DELETE CASCADE`. | Never selected into DTOs; updated on password change/lockout. |
| **PlatformAdminRestrictedPermission** (`platform_admin_restricted_permissions`) | Negative permission restrictions for non-super platform admins. **PK**: `id UUID`. **Tenant**: None. | `platform_admin_id UUID`, `permission_key VARCHAR(100)`, `created_at`, `updated_by_admin_id UUID` | — | FK `platform_admin_id -> platform_admins(id) ON DELETE CASCADE`. **UQ**: `(platform_admin_id, permission_key)`. | Updated transactionally; `is_super_admin = true` ignores restrictions per `platform-admin-types`. |
| **PlatformAdminInvitation** (`platform_admin_invitations`) | Hash-verified onboarding invite for new platform admins. **PK**: `id UUID`. **Tenant**: None. | `email`, `email_normalized`, `first_name`, `last_name`, `token_hash CHAR(64)`, `status` (`PENDING`\|`ACCEPTED`\|`EXPIRED`\|`REVOKED`), `expires_at`, `invited_by_admin_id` | `accepted_at`, `accepted_admin_id`, `revoked_at`, `revoke_reason` | FK `invited_by_admin_id -> platform_admins(id)`. **UQ**: `(token_hash)`, **Partial UQ**: `(email_normalized) WHERE status = 'PENDING'`. | Immutable after `ACCEPTED`; token hash never returned in API responses. |
| **PlatformSettings** (`platform_settings`) | Global platform singleton config (`settings`). **PK**: `id SMALLINT CHECK (id = 1)`. **Tenant**: None. | `platform_display_name`, `support_contact_email`, `maintenance_mode_enabled BOOLEAN`, `updated_at` | `support_contact_info`, `public_website_url` (<=2048), `public_website_description`, `default_timezone`, `default_locale`, `maintenance_notice`, `updated_by_admin_id` | Singleton check `id = 1`. FK `updated_by_admin_id -> platform_admins(id)`. | Never deleted. |
| **PlatformAuthSession** (`platform_auth_sessions`) | Stateful hashed session store for `PLATFORM_ADMIN` (`ARCH-01`). **PK**: `id UUID`. **Tenant**: None (Tier 1 Global). | `platform_admin_id UUID`, `token_hash CHAR(64)`, `expires_at TIMESTAMPTZ`, `created_at` | `revoked_at TIMESTAMPTZ`, `last_seen_at TIMESTAMPTZ`, `revoke_reason VARCHAR(120)` | FK `platform_admin_id -> platform_admins(id) ON DELETE CASCADE`. **UQ**: `(token_hash)`. **IDX**: `(platform_admin_id, revoked_at, expires_at)`. | Revoked immediately on logout/disable; verified by Express & `platform_rpc.*`; expired rows purged by scheduled TTL job (`ARCH-04`). |
| **PlatformPasswordResetToken** (`platform_password_reset_tokens`) | Separate Tier 1 single-use SHA-256 password reset tokens for `ACTIVE` `PLATFORM_ADMIN` accounts (`E1`–`E3`). **PK**: `id UUID`. **Tenant**: None (Tier 1 Global). | `platform_admin_id UUID`, `token_hash CHAR(64)`, `expires_at TIMESTAMPTZ` (approved 30-min TTL), `created_at` | `consumed_at TIMESTAMPTZ`, `revoked_at TIMESTAMPTZ`, `revoke_reason VARCHAR(120)`, `requested_ip INET` | FK `platform_admin_id -> platform_admins(id) ON DELETE CASCADE`. **UQ**: `(token_hash)`. **Partial Active IDX**: `(platform_admin_id, expires_at) WHERE consumed_at IS NULL AND revoked_at IS NULL`. **CHECK**: `expires_at > created_at`. | Issuance revokes sibling unconsumed reset tokens only (active sessions preserved); successful password-reset completion consumes token (`consumed_at`) and revokes active `platform_auth_sessions`; zero raw tokens in `outbox_events`. |

---

### Domain 2 — Tenant, Domains & School Identity

| Entity (`table`) | Purpose & PK / Tenant Ownership | Required Fields | Optional / Nullable Fields | Relationships & Constraints | Lifecycle / Deletion Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Tenant** (`tenants`) | SaaS school tenant root (`ManagedTenant`). **PK**: `id UUID`. **Tenant**: Root entity (Global). | `slug VARCHAR(80)`, `name VARCHAR(150)`, `status` (`PROVISIONING`\|`ACTIVE`\|`SUSPENDED`\|`ARCHIVED` — mapped cleanly at API serializer to Step 8.6B `ProposedTenantStatus`: `PENDING`=`PROVISIONING`, `INACTIVE`=`ARCHIVED`/`SUSPENDED`), `created_at`, `updated_at` | `suspended_at`, `suspended_reason`, `archived_at`, `created_by_admin_id` | **UQ**: `(slug)`. **IDX**: `(status, created_at DESC)`. | Never hard-deleted in production once onboarding/academic/finance children exist (`ARCHIVED` retains history). |
| **Domain** (`domains`) | Trusted host registry (`ManagedDomain`). **PK**: `id UUID`. **Tenant**: Bridged (`tenant_id UUID NULL`). | `hostname VARCHAR(255)`, `hostname_normalized VARCHAR(255)`, `classification` (`PLATFORM`\|`SCHOOL` — projects `PLATFORM_ADMIN` host route when platform-admin host matches), `verification_status` (`UNVERIFIED`\|`PENDING_VERIFICATION`\|`VERIFIED`\|`FAILED`), `operational_status` (`ACTIVE`\|`INACTIVE`), `is_primary BOOLEAN` | `tenant_id UUID NULL`, `verification_token_hash`, `verified_at`, `disable_reason` | FK `tenant_id -> tenants(id)`. **CHECK**: `(classification = 'PLATFORM' AND tenant_id IS NULL) OR (classification = 'SCHOOL' AND tenant_id IS NOT NULL)`. **UQ**: `(hostname_normalized)`. **Partial UQ**: `(tenant_id) WHERE is_primary = true AND tenant_id IS NOT NULL`. | Soft-disable via `operational_status = 'INACTIVE'`; protects active primary domain routing (`ARCH-05`). |
| **PrimaryAdminInvitation** (`primary_admin_invitations`) | Onboarding invite for school's initial primary admin. **PK**: `id UUID`. **Tenant**: Bridged (`tenant_id UUID NOT NULL`). | `tenant_id`, `email`, `email_normalized`, `first_name`, `last_name`, `token_hash CHAR(64)`, `status` (`PENDING`\|`ACCEPTED`\|`EXPIRED`\|`REVOKED`), `expires_at`, `invited_by_admin_id` | `accepted_at`, `accepted_by_user_id`, `revoked_at`, `revoke_reason` | FK `tenant_id -> tenants(id)`; FK `invited_by_admin_id -> platform_admins(id)`; nullable composite FK `(tenant_id, accepted_by_user_id) -> users(tenant_id, id)` (activated on school domain via `edu_school_runtime` per `ARCH-06`). **CHECK**: `(status = 'ACCEPTED' AND accepted_by_user_id IS NOT NULL) OR (status <> 'ACCEPTED' AND accepted_by_user_id IS NULL)`. **UQ**: `(token_hash)`. **Partial UQ**: `(tenant_id) WHERE status = 'PENDING'`. | Retained for onboarding audit. |
| **SchoolOnboardingState** (`school_onboarding_states`) | Tier 2 non-PII onboarding milestone summary supporting Platform Onboarding & Dashboard without exposing Tier 3 PII. **PK**: `tenant_id UUID`. **Tenant**: Bridged (`tenant_id`, dual-policy `ENABLE/FORCE ROW LEVEL SECURITY` per `ARCH-06`). | `tenant_id`, `onboarding_status` (`NOT_STARTED`\|`INVITE_PENDING`\|`IN_PROGRESS`\|`READY`\|`LAUNCHED`; mapped explicitly to frontend `NOT_STARTED`\|`AWAITING_ACTIVATION`\|`IN_PROGRESS`\|`READY_FOR_LAUNCH`\|`LAUNCHED` per `C3`), `current_stage`, `has_verified_domain BOOLEAN`, `has_primary_admin BOOLEAN`, `has_school_profile BOOLEAN`, `has_academic_setup BOOLEAN`, `has_published_website BOOLEAN`, `updated_at` | `completed_at` | 1:1 FK `tenant_id -> tenants(id) ON DELETE RESTRICT`. **IDX**: `(onboarding_status, current_stage, tenant_id)`. | Updated atomically via dual-RLS / application transactions / outbox; zero cross-tenant access from `edu_school_runtime`; never auto-transitions to `LAUNCHED` without explicit workflow transition rules (`C3`). Rules for `READY -> LAUNCHED`, expired/revoked invites, deactivated domains, and unpublished website regressions remain UNRESOLVED pending Product Owner approval. |
| **SchoolProfile** (`school_profiles`) | School identity, contact & theme branding. **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id UUID NOT NULL UNIQUE`). | `tenant_id`, `school_name VARCHAR(150)`, `school_type VARCHAR(60)`, `primary_color CHAR(7)`, `updated_at` | `description`, `email`, `phone`, `address`, `website_url`, `logo_url` (<=2048), `favicon_url` (<=2048), `secondary_color CHAR(7)` | **UQ**: `(tenant_id)`. **CHECK**: `primary_color ~ '^#[0-9A-Fa-f]{6}$'`. | Retained with tenant. |
| **SchoolSetting** (`school_settings`) | Operational & academic defaults per school. **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id UUID NOT NULL UNIQUE`). | `tenant_id`, `language VARCHAR(20)`, `timezone VARCHAR(64)`, `date_format VARCHAR(20)`, `time_format VARCHAR(10)`, `week_start_day VARCHAR(15)`, `allow_public_student_registration BOOLEAN`, `allow_pre_enrollment_program_browse BOOLEAN`, `allow_pending_student_portal_access BOOLEAN`, `school_announcements_enabled BOOLEAN`, `email_notifications_enabled BOOLEAN`, `in_app_notifications_enabled BOOLEAN`, `notify_students_of_academic_announcements BOOLEAN`, `session_timeout_minutes INT`, `require_stronger_staff_auth BOOLEAN`, `show_academic_calendar_to_students BOOLEAN`, `updated_at` | `default_academic_year_id UUID`, `default_term_id UUID` | Composite FKs `(tenant_id, default_academic_year_id) -> academic_years(tenant_id, id)` and **`(tenant_id, default_academic_year_id, default_term_id) -> academic_terms(tenant_id, academic_year_id, id)`**. **CHECK**: `(default_term_id IS NULL OR default_academic_year_id IS NOT NULL)` AND `session_timeout_minutes BETWEEN 15 AND 480`. *Note: `default_academic_year_id` is strictly a UI/operational default preference, NOT the enforcement mechanism for `PROD-03`'s single-`ACTIVE`-year invariant!* | Retained with tenant; defaults cannot reference `ARCHIVED` periods. |
| **SchoolWebsite** (`school_websites`) | Public landing CMS draft & published snapshots. **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id UUID NOT NULL UNIQUE`). | `tenant_id`, `publication_status` (`UNPUBLISHED`\|`DRAFT_CHANGES`\|`PUBLISHED`), `draft_content JSONB`, `updated_at` | `published_content JSONB`, `published_at`, `published_by_user_id` | Composite FK `(tenant_id, published_by_user_id) -> users(tenant_id, id)`. Validates schema bounds (`HERO_HEADLINE_MAX: 140`, `MAX_FEATURED_PROGRAMS: 12`) in backend service. | Retained with tenant; atomic copy `draft_content -> published_content` on publish. |
| **SchoolMediaAsset** (`school_media_assets`) | Reconciled public school branding asset metadata (`SCHOOL_LOGO`, `SCHOOL_FAVICON`, `WEBSITE_IMAGE`) separated strictly from private `payment_receipts` (`ARCH-03`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `asset_kind` (`SCHOOL_LOGO`\|`SCHOOL_FAVICON`\|`WEBSITE_IMAGE`), `original_file_name VARCHAR(255)`, `mime_type VARCHAR(60)`, `file_size_bytes INT`, `storage_bucket VARCHAR(120)`, `storage_object_key VARCHAR(512)`, `public_url VARCHAR(2048)`, `checksum_sha256 CHAR(64)`, `uploaded_by_user_id UUID`, `is_active BOOLEAN DEFAULT true`, `created_at` | `deactivated_at TIMESTAMPTZ` | Composite FK `(tenant_id, uploaded_by_user_id) -> users(tenant_id, id)`. **UQ**: `(tenant_id, id)`, `(tenant_id, storage_object_key)`. **CHECK**: `mime_type IN ('image/png','image/jpeg','image/webp','image/x-icon','image/vnd.microsoft.icon') AND file_size_bytes > 0 AND file_size_bytes <= 2097152`. | **Class 4 / Soft-deactivate**: Branding assets stored in intentionally public bucket/prefix separate from private receipts; unreferenced deactivated uploads swept after retention window (`ARCH-04`). |

---

### Domain 3, 4 & 5 — School Users, Auth, Staff/Teachers & Students

| Entity (`table`) | Purpose & PK / Tenant Ownership | Required Fields | Optional / Nullable Fields | Relationships & Constraints | Lifecycle / Deletion Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **User** (`users`) | Canonical school member principal (`SCHOOL` accountType). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id UUID NOT NULL`). | `tenant_id`, `email VARCHAR(254)`, `email_normalized VARCHAR(254)`, `first_name VARCHAR(100)`, `last_name VARCHAR(100)`, `account_status` (`PENDING_ACTIVATION`\|`PENDING_APPROVAL`\|`ACTIVE`\|`SUSPENDED`\|`REJECTED`\|`INACTIVE`), `is_primary_admin BOOLEAN DEFAULT false`, `created_at`, `updated_at` | `phone VARCHAR(25)`, `department VARCHAR(100)`, `last_login_at`, `status_reason VARCHAR(500)`, `status_changed_at` | **UQ**: `(tenant_id, id)`, `(tenant_id, email_normalized)`. **Partial UQ**: `(tenant_id) WHERE is_primary_admin = true`. | Never hard-deleted if referenced by academic, LMS, finance, or audit records (`INACTIVE`/`SUSPENDED` deactivates login & sessions). |
| **UserCredential** (`user_credentials`) | Isolated school user password hash & lockout metadata. **PK**: `user_id UUID`. **Tenant**: Tier 3 (`tenant_id UUID NOT NULL`). | `tenant_id`, `user_id`, `password_hash TEXT`, `password_updated_at`, `failed_attempts INT DEFAULT 0` | `locked_until TIMESTAMPTZ` | Composite PK/FK `(tenant_id, user_id) -> users(tenant_id, id) ON DELETE CASCADE`. **UQ**: `(tenant_id, user_id)`. | Cascade allowed only with unreferenced `users` cleanup; never exposed outside auth service. |
| **UserRole** (`user_roles`) | Multi-role assignments within a school (`SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `user_id`, `role_key VARCHAR(40)`, `granted_at` | `granted_by_user_id` | Composite FK `(tenant_id, user_id) -> users(tenant_id, id)`. **UQ**: `(tenant_id, user_id, role_key)`. | Supports multi-role staff (e.g. `SCHOOL_ADMIN` + `TEACHER`) cleanly. |
| **UserPermission** (`user_permissions`) | Explicit granular permissions granted/revoked per user. **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `user_id`, `permission_key VARCHAR(100)`, `updated_at` | `granted_by_user_id` | Composite FK `(tenant_id, user_id) -> users(tenant_id, id)`. **UQ**: `(tenant_id, user_id, permission_key)`. | Updating `TEACHER` permissions only touches keys inside `TEACHER_FUNCTIONAL_PERMISSION_GROUPS`, preserving non-`TEACHER` grants. |
| **StaffInvitation** (`staff_invitations`) | Hash-verified staff invitation (`SCHOOL_ADMIN`, `TEACHER`, `SCHOOL_ACCOUNTANT`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `email`, `email_normalized`, `first_name`, `last_name`, `target_role` (`SCHOOL_ADMIN`\|`TEACHER`\|`SCHOOL_ACCOUNTANT`), `token_hash CHAR(64)`, `status` (`PENDING`\|`ACCEPTED`\|`EXPIRED`\|`REVOKED`), `expires_at`, `invited_by_user_id` | `phone`, `accepted_at`, `accepted_by_user_id`, `revoked_at`, `revoke_reason` | Composite FK to `users` for inviter/accepter. **UQ**: `(token_hash)`. **Partial UQ**: `(tenant_id, email_normalized) WHERE status = 'PENDING'`. | Retained for staff audit; token hash rotated on resend. |
| **TeacherProfile** (`teacher_profiles`) | 1:1 teacher professional metadata (`TEACHER_PROFILE_SCHEMA` limits). **PK**: `id UUID` (`= users.id`). **Tenant**: Tier 3 (`tenant_id`). | `id`, `tenant_id`, `updated_at` | `employee_code VARCHAR(40)`, `specialization VARCHAR(150)`, `qualification VARCHAR(150)`, `bio VARCHAR(1000)` | Composite FK `(tenant_id, id) -> users(tenant_id, id)`. **UQ**: `(tenant_id, id)`. **Partial UQ**: `(tenant_id, employee_code) WHERE employee_code IS NOT NULL`. | Preserved while any `OfferingInstructor` or LMS authoring attribution exists. |
| **Student** (`students`) | 1:1 student demographic, guardianship & registration metadata (`STUDENT_LIMITS`). **PK**: `id UUID` (`= users.id`). **Tenant**: Tier 3 (`tenant_id`). | `id`, `tenant_id`, `registration_source` (`ADMIN_CREATED`\|`PUBLIC_SELF_REGISTRATION`\|`INVITATION` — all 3 preserved distinctly without role/status inference per `C4`), `created_at`, `updated_at` | `student_code VARCHAR(40)`, `date_of_birth DATE`, `gender VARCHAR(40)`, `address VARCHAR(300)`, `emergency_contact_name VARCHAR(100)`, `emergency_contact_relation VARCHAR(60)`, `emergency_contact_phone VARCHAR(25)`, `admin_notes VARCHAR(1000)`, `approved_by_user_id UUID`, `approved_at TIMESTAMPTZ`, `rejected_by_user_id UUID`, `rejected_at TIMESTAMPTZ`, `rejection_reason VARCHAR(500)`, `suspended_reason VARCHAR(500)` | Composite FK `(tenant_id, id) -> users(tenant_id, id)`. **UQ**: `(tenant_id, id)`. **Partial UQ**: `(tenant_id, student_code) WHERE student_code IS NOT NULL`. | **Critical Projection Rule**: `admin_notes`, `approved_by_user_id`, `rejected_at`, `rejection_reason`, `suspended_reason` NEVER exposed to `STUDENT` or cashier `payments.create` DTOs! Retained permanently once enrollments or fees exist. |
| **SchoolAuthSession** (`school_auth_sessions`) | Stateful hashed session store for school accounts (`ARCH-01`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id UUID NOT NULL`, `ENABLE/FORCE ROW LEVEL SECURITY`). | `tenant_id`, `user_id UUID`, `token_hash CHAR(64)`, `expires_at TIMESTAMPTZ`, `created_at` | `revoked_at TIMESTAMPTZ`, `last_seen_at TIMESTAMPTZ`, `revoke_reason VARCHAR(120)` | Composite FK `(tenant_id, user_id) -> users(tenant_id, id) ON DELETE CASCADE`. **UQ**: `(token_hash)`, `(tenant_id, id)`. **IDX**: `(tenant_id, user_id, revoked_at, expires_at)`. | Resolved **only** after trusted domain lookup establishes `tenantId` (`ARCH-05`); revoked immediately on logout, disable, suspend, or password reset; expired rows purged via scheduled TTL job. |
| **SchoolPasswordResetToken** (`school_password_reset_tokens`) | Separate Tier 3 single-use SHA-256 password reset tokens for eligible `ACTIVE` school users (`SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT` per `E1`–`E3`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id UUID NOT NULL`, `ENABLE/FORCE ROW LEVEL SECURITY`). | `tenant_id`, `user_id UUID`, `token_hash CHAR(64)`, `expires_at TIMESTAMPTZ` (approved 30-min TTL), `created_at` | `consumed_at TIMESTAMPTZ`, `revoked_at TIMESTAMPTZ`, `revoke_reason VARCHAR(120)`, `requested_ip INET` | Composite FK `(tenant_id, user_id) -> users(tenant_id, id) ON DELETE CASCADE`. **UQ**: `(token_hash)`, `(tenant_id, id)`. **Partial Active IDX**: `(tenant_id, user_id, expires_at) WHERE consumed_at IS NULL AND revoked_at IS NULL`. **CHECK**: `expires_at > created_at`. | Issuance revokes sibling unconsumed reset tokens only (active sessions preserved); successful password-reset completion consumes token (`consumed_at`) and revokes active `school_auth_sessions`; zero raw tokens in `outbox_events`. |

> **Auth Sessions & Password Reset Policy (`ARCH-01`, `E1`–`E3` Approved)**: Authentication uses stateful PostgreSQL-backed sessions (`school_auth_sessions` in Tier 3 under `FORCE ROW LEVEL SECURITY`; `platform_auth_sessions` in Tier 1 global control plane) storing **SHA-256 token hashes** only, paired with host-only `HttpOnly; Secure; SameSite=Lax` cookies, CSRF protection, and strict origin checks. Password reset flows (`platform_password_reset_tokens` for `ACTIVE` `PLATFORM_ADMIN` vs. `school_password_reset_tokens` strictly for `ACTIVE` `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, and `STUDENT` — never Parent/Guardian) enforce a **30-minute TTL**, store **SHA-256 token hashes** only (never raw tokens in durable DB rows or `outbox_events`), revoke **only** sibling unconsumed reset tokens upon token issuance (preserving active sessions), allow single-use consumption (`consumed_at`) paired with immediate revocation of active auth sessions and sibling reset tokens upon successful password-reset completion, return identical non-enumerating status/body responses with timing-difference mitigation, and require independently configurable platform/school cooldown and rate-limit settings prior to endpoint implementation (reset endpoints, rate-limiting middleware, and session-revocation handlers are not yet implemented).

---

### Domain 6 & 7 — Academic Structure, Programs & Courses

| Entity (`table`) | Purpose & PK / Tenant Ownership | Required Fields | Optional / Nullable Fields | Relationships & Constraints | Lifecycle / Deletion Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **AcademicYear** (`academic_years`) | Multi-term school calendar cycle (`ACADEMIC_LIMITS`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `name VARCHAR(100)`, `start_date DATE`, `end_date DATE`, `status` (`PLANNED`\|`ACTIVE`\|`COMPLETED`\|`ARCHIVED`), `created_at`, `updated_at` | `code VARCHAR(30)`, `description VARCHAR(500)`, `activated_at`, `completed_at`, `archived_at` | **UQ**: `(tenant_id, id)`, `(tenant_id, name)`. **CHECK**: `start_date < end_date`. **Mandatory Partial UQ (`uq_academic_year_single_active`, `PROD-03`)**: **`(tenant_id) WHERE status = 'ACTIVE'`** — enforces at most one `ACTIVE` academic year per tenant in PostgreSQL while freely permitting concurrent `PLANNED`, `COMPLETED`, and `ARCHIVED` years (distinct from `school_settings.default_academic_year_id`). | Delete blocked if referenced by terms, offerings, or enrollments (`ON DELETE RESTRICT`). |
| **AcademicTerm** (`academic_terms`) | Term/semester inside an academic year. **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `academic_year_id UUID`, `name VARCHAR(100)`, `start_date DATE NOT NULL`, `end_date DATE NOT NULL`, `display_order INT`, `status` (`PLANNED`\|`ACTIVE`\|`COMPLETED`\|`ARCHIVED`), `created_at`, `updated_at` | `code VARCHAR(30)`, `description VARCHAR(500)` | Composite FK `(tenant_id, academic_year_id) -> academic_years(tenant_id, id)`. **UQ**: `(tenant_id, id)`, **`(tenant_id, academic_year_id, id)`**, `(tenant_id, academic_year_id, name)`. **CHECK**: **`start_date < end_date`**. **GiST Exclusion** (see §3): `EXCLUDE USING gist (tenant_id WITH =, academic_year_id WITH =, daterange(start_date, end_date, '[]') WITH &&)`. | Delete blocked if `ACTIVE` or referenced by offerings/settings (`ON DELETE RESTRICT`). |
| **AcademicClass** (`academic_classes`) | Grade level (`Grade 9`, `Grade 10`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `name VARCHAR(100)`, `display_order INT`, `status` (`ACTIVE`\|`INACTIVE`), `created_at`, `updated_at` | `code VARCHAR(30)`, `description VARCHAR(500)` | **UQ**: `(tenant_id, id)`, `(tenant_id, name)`. | Delete blocked if sections, programs, or enrollments exist (`ON DELETE RESTRICT`). |
| **AcademicSection** (`academic_sections`) | Homeroom/cohort division under a class (`Section A`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `academic_class_id UUID`, `name VARCHAR(80)`, `status` (`ACTIVE`\|`INACTIVE`), `created_at`, `updated_at` | `code VARCHAR(30)`, `capacity INT CHECK (capacity IS NULL OR (capacity >= 1 AND capacity <= 1000))` | Composite FK `(tenant_id, academic_class_id) -> academic_classes(tenant_id, id)`. **UQ**: `(tenant_id, id)`, **`(tenant_id, academic_class_id, id)`**, `(tenant_id, academic_class_id, name)`. **Transactional Capacity Lock (`PROD-06`)**: Section row locked via `SELECT ... FOR UPDATE` before reserving seats (`COUNT(*) WHERE section_id = $1 AND status IN ('PENDING', 'ACTIVE') <= capacity`) or reducing `capacity`. | Delete blocked if referenced by enrollments, section transfers, or offerings (`ON DELETE RESTRICT`). |
| **Program** (`programs`) | `GRADE_BASED` or `SKILL_BASED` program (`CATALOG_LIMITS`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `name VARCHAR(120)`, `program_type` (`GRADE_BASED`\|`SKILL_BASED`), `status` (`ACTIVE`\|`ARCHIVED`), `created_at`, `updated_at` | `code VARCHAR(30)`, `description VARCHAR(1000)`, `academic_class_id UUID` | Composite FK `(tenant_id, academic_class_id) -> academic_classes(tenant_id, id)`. **CHECK**: `(program_type = 'GRADE_BASED' AND academic_class_id IS NOT NULL) OR (program_type = 'SKILL_BASED' AND academic_class_id IS NULL)`. **UQ**: `(tenant_id, id)`, `(tenant_id, name)`. | Delete blocked if `program_courses`, `course_offerings`, or `student_enrollments` reference it (`ON DELETE RESTRICT`); archive instead. |
| **Course** (`courses`) | Reusable curriculum subject (`Mathematics`, `Web Dev`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `title VARCHAR(150)`, `allow_standalone BOOLEAN DEFAULT false`, `status` (`ACTIVE`\|`ARCHIVED`), `created_at`, `updated_at` | `code VARCHAR(30)`, `description VARCHAR(1000)`, `credit_hours NUMERIC(6,2)` (`0.5`–`1000.00`) | **UQ**: `(tenant_id, id)`, **Partial UQ**: `(tenant_id, code) WHERE code IS NOT NULL`. | Delete blocked if linked to programs, offerings, or standalone enrollments (`ON DELETE RESTRICT`). |
| **ProgramCourse** (`program_courses`) | Ordered curriculum course mapping inside a Program. **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `program_id UUID`, `course_id UUID`, `is_required BOOLEAN DEFAULT true`, `display_order INT DEFAULT 1`, `created_at`, `updated_at` | `notes VARCHAR(500)` | Composite FKs `(tenant_id, program_id)` and `(tenant_id, course_id)`. **UQ**: `(tenant_id, id)`, **`(tenant_id, program_id, course_id, id)`**, `(tenant_id, program_id, course_id)`. | Blocked from removal once historical offerings/grades reference `program_course_id` (`ON DELETE RESTRICT`). |

---

### Domain 8 — Course Offerings & Instructor Membership (Task 5 Deep Dive)

| Entity (`table`) | Purpose & PK / Tenant Ownership | Required Fields | Optional / Nullable Fields | Relationships & Constraints | Lifecycle / Deletion Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **CourseOffering** (`course_offerings`) | **Canonical teaching offering** (`offeringId`) shared by co-instructors and students. **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `scope` (`PROGRAM_COURSE`\|`STANDALONE_COURSE`), `course_id UUID`, `status` (`ACTIVE`\|`INACTIVE`\|`ARCHIVED`), `created_at`, `updated_at` | `program_id UUID`, `program_course_id UUID`, `section_id UUID`, `academic_year_id UUID`, `term_id UUID`, `cohort_label VARCHAR(80)` | Composite FKs: `(tenant_id, course_id)`, `(tenant_id, program_id, course_id, program_course_id) -> program_courses(tenant_id, program_id, course_id, id)`, `(tenant_id, section_id) -> academic_sections(tenant_id, id)`, `(tenant_id, academic_year_id) -> academic_years(tenant_id, id)`, and **`(tenant_id, academic_year_id, term_id) -> academic_terms(tenant_id, academic_year_id, id)`**. **CHECK**: `(term_id IS NULL OR academic_year_id IS NOT NULL)` AND `((scope = 'PROGRAM_COURSE' AND program_id IS NOT NULL AND program_course_id IS NOT NULL) OR (scope = 'STANDALONE_COURSE' AND program_id IS NULL AND program_course_id IS NULL AND section_id IS NULL))`. **UQ**: `(tenant_id, id)`. *See §1.4 & below for parallel-cohort uniqueness rules.* | Never hard-deleted once instructors, assignments, assessments, attendance, or announcements exist (`ARCHIVED` preferred). |
| **OfferingInstructor** (`offering_instructors`) | Individual teacher assignment to a `CourseOffering` (`teacherAssignmentId`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `offering_id UUID`, `teacher_id UUID`, `is_primary_instructor BOOLEAN DEFAULT false`, `status` (`ACTIVE`\|`INACTIVE`), `assigned_at TIMESTAMPTZ`, `created_at`, `updated_at` | `assigned_by_user_id UUID`, `unassigned_at TIMESTAMPTZ`, `unassigned_by_user_id UUID` | Composite FKs `(tenant_id, offering_id) -> course_offerings(tenant_id, id)` and `(tenant_id, teacher_id) -> teacher_profiles(tenant_id, id)`. **UQ**: `(tenant_id, id)`. **Partial UQ**: `(tenant_id, offering_id, teacher_id) WHERE status = 'ACTIVE'`. | Preserved via `status = 'INACTIVE'` on unassignment so past authorship (`created_by_teacher_id`) and historical audit remain intact! |

#### Task 5 Architectural Design Decisions on Course Offerings & Co-Instructors
1. **Shared Co-Instructor Collaboration Without ID Fragmentation**: Multiple teachers assigned to one `CourseOffering` each own their own `OfferingInstructor` membership record (`teacherAssignmentId`), while all instructional resources (`coursework_assignments`, `assessments`, `attendance_sessions`, `course_announcements`) key strictly on `(tenant_id, offering_id)`. Any teacher with an active `OfferingInstructor` row on `offeringId` (plus module permissions) sees and edits shared coursework uniformly without legacy `teacherAssignmentId` ownership silos.
2. **Preserving Teacher Attribution**: Every authored LMS record (`coursework_assignments`, `assessments`, `attendance_sessions`, `course_announcements`, `assessment_grade_revisions`) carries `created_by_teacher_id` / `updated_by_teacher_id` (composite FK to `teacher_profiles(tenant_id, id)`) as audit metadata — completely separate from authorization ownership! Note that Teacher DTOs project attribution (`createdByTeacherId`, `updatedByTeacherId`), while Student DTOs strip all teacher attribution fields.
3. **Why We Avoid a Blind Global Unique Index on `CourseOffering` Tuples**: In PostgreSQL, placing `UNIQUE NULLS NOT DISTINCT (tenant_id, scope, program_id, course_id, academic_year_id, term_id, section_id)` would accidentally **ban legitimate parallel cohorts/groups** of `STANDALONE_COURSE` or un-sectioned `SKILL_BASED` programs running in the same course/term! Instead:
   - For `PROGRAM_COURSE` with concrete section binding (`section_id IS NOT NULL`), a partial unique index `UNIQUE (tenant_id, program_course_id, section_id, academic_year_id, term_id) WHERE scope = 'PROGRAM_COURSE' AND section_id IS NOT NULL AND term_id IS NOT NULL` (or plus an index without `term_id` where year-long) prevents duplicate section offerings while **allowing** parallel cohorts when distinguished by `cohort_label` or `section_id`!
   - Parallel standalone/skill-based cohorts remain supported either cleanly via distinct `CourseOffering.id` records or optional `cohort_label` (`groups` module future hook).
4. **Student Access Derivation Rule (`PROD-05` Enforced)**: A Student NEVER queries `offering_instructors`. A Student is authorized for an `offeringId` **only when** their `users.account_status === 'ACTIVE'` (`SUSPENDED` / `REJECTED` accounts are blocked from ALL current AND historical student endpoints, even if `COMPLETED` enrollments exist!) **AND** they own an eligible `StudentEnrollment` (`ACTIVE` for read/write in `ACTIVE` period; `COMPLETED` for historical read-only per Decision F when `users.account_status === 'ACTIVE'`) whose placement matches the `CourseOffering` scope inside the same `tenant_id` *(authorized school staff retain historical record access per RBAC even when the student account is `SUSPENDED`)*:
   - `GRADE_BASED_PROGRAM`: `enrollment.program_id = offering.program_id` AND `enrollment.academic_year_id = offering.academic_year_id` AND `(offering.section_id IS NULL OR enrollment.section_id = offering.section_id)`.
   - `SKILL_BASED_PROGRAM`: `enrollment.program_id = offering.program_id` AND `(offering.academic_year_id IS NULL OR enrollment.academic_year_id = offering.academic_year_id)` *(plus cohort matching if introduced)*.
   - `STANDALONE_COURSE`: `enrollment.course_id = offering.course_id` AND `offering.scope = 'STANDALONE_COURSE'` AND `(offering.academic_year_id IS NULL OR enrollment.academic_year_id = offering.academic_year_id)`.

---

### Domain 9 — Enrollments & Placement Transfers (Task 6 Deep Dive)

| Entity (`table`) | Purpose & PK / Tenant Ownership | Required Fields | Optional / Nullable Fields | Relationships & Constraints | Lifecycle / Deletion Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **StudentEnrollment** (`student_enrollments`) | Student academic/program/course registration & historical record (`EnrollmentDTO`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `student_id UUID`, `enrollment_type` (`GRADE_BASED_PROGRAM`\|`SKILL_BASED_PROGRAM`\|`STANDALONE_COURSE`), `status` (`PENDING`\|`ACTIVE`\|`SUSPENDED`\|`COMPLETED`\|`WITHDRAWN`\|`REJECTED`), `enrolled_at TIMESTAMPTZ`, `created_at`, `updated_at` | `program_id UUID`, `course_id UUID`, `academic_year_id UUID`, `term_id UUID`, `academic_class_id UUID`, `section_id UUID`, `replaces_enrollment_id UUID`, `completed_at`, `withdrawn_at`, `notes VARCHAR(500)`, `status_reason VARCHAR(500)` | Composite FKs: `(tenant_id, student_id) -> students(tenant_id, id)`, `(tenant_id, program_id)`, `(tenant_id, course_id)`, **`(tenant_id, academic_year_id) -> academic_years(tenant_id, id)`**, **`(tenant_id, academic_year_id, term_id) -> academic_terms(tenant_id, academic_year_id, id)`**, **`(tenant_id, academic_class_id) -> academic_classes(tenant_id, id)`**, **`(tenant_id, academic_class_id, section_id) -> academic_sections(tenant_id, academic_class_id, id)`**, and self-FK `(tenant_id, student_id, replaces_enrollment_id)`. **CHECK**: `(term_id IS NULL OR academic_year_id IS NOT NULL)` AND `(section_id IS NULL OR academic_class_id IS NOT NULL)` AND `(replaces_enrollment_id IS NULL OR replaces_enrollment_id <> id)` AND track exclusivity invariants below (`academic_year_id` & `term_id` optional for `SKILL_BASED_PROGRAM`/`STANDALONE_COURSE`; `section_id` optional for `GRADE_BASED_PROGRAM`). **UQ**: `(tenant_id, id)`, **`(tenant_id, student_id, id)`**. **Partial UQ (`PROD-06`)**: `(tenant_id, student_id, academic_year_id) WHERE enrollment_type = 'GRADE_BASED_PROGRAM' AND status = 'ACTIVE'`. **Section Capacity Lock (`PROD-06`)**: Section capacity is shared across `status IN ('PENDING', 'ACTIVE')` via covering index `(tenant_id, section_id) WHERE section_id IS NOT NULL AND status IN ('PENDING', 'ACTIVE')` and **`academic_sections FOR UPDATE`** row locks (see Task 6 rules below!). | **Never hard-deleted** once created; terminal outcomes (`COMPLETED`, `WITHDRAWN`, `REJECTED`) lock row immutable. |
| **EnrollmentSectionTransfer** (`enrollment_section_transfers`) | Immutable audit history of section moves preserving same `enrollment_id`. **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `enrollment_id UUID`, `from_section_id UUID`, `to_section_id UUID`, `reason VARCHAR(500)`, `transferred_by_user_id UUID`, `transferred_at TIMESTAMPTZ` | — | Composite FKs to `student_enrollments`, `academic_sections` (from/to), and `users`. **CHECK**: `from_section_id <> to_section_id`. | Append-only Class 1 immutable record (`REVOKE UPDATE, DELETE`, `ON DELETE RESTRICT`). |
| **ProgramChangeRequest** (`program_change_requests`) | Workflow for transitioning `GRADE_BASED_PROGRAM` within an academic year. **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `student_id UUID`, `academic_year_id UUID`, `current_enrollment_id UUID`, `requested_program_id UUID`, `reason VARCHAR(500)`, `status` (`PENDING`\|`APPROVED`\|`REJECTED`), `requested_by_user_id UUID`, `created_at`, `updated_at` | `requested_section_id UUID`, `resulting_enrollment_id UUID`, `decision_note VARCHAR(500)`, `decided_by_user_id UUID`, `decided_at TIMESTAMPTZ` | Composite FKs: `(tenant_id, student_id) -> students(tenant_id, id)`, `(tenant_id, student_id, current_enrollment_id)`, `(tenant_id, student_id, resulting_enrollment_id)`, `academic_years`, `programs`, `academic_sections`, `users`. **CHECK**: `resulting_enrollment_id IS NULL OR resulting_enrollment_id <> current_enrollment_id` AND `((status = 'APPROVED' AND resulting_enrollment_id IS NOT NULL) OR (status IN ('PENDING', 'REJECTED') AND resulting_enrollment_id IS NULL))`. **Partial UQ**: `(tenant_id, student_id, academic_year_id) WHERE status = 'PENDING'`. | Immutable once `APPROVED` or `REJECTED`; `APPROVE` runs in one ACID transaction updating source `WITHDRAWN`, inserting new `ACTIVE` linked via `replaces_enrollment_id`. |

#### Task 6 Track Exclusivity & Lifecycle `CHECK` Invariants
PostgreSQL enforces structural track purity directly inside `student_enrollments`:
```sql
CHECK (
  (enrollment_type = 'GRADE_BASED_PROGRAM'
    AND program_id IS NOT NULL
    AND course_id IS NULL
    AND academic_year_id IS NOT NULL
    AND academic_class_id IS NOT NULL)
  OR
  (enrollment_type = 'SKILL_BASED_PROGRAM'
    AND program_id IS NOT NULL
    AND course_id IS NULL
    AND academic_class_id IS NULL
    AND section_id IS NULL)
  OR
  (enrollment_type = 'STANDALONE_COURSE'
    AND course_id IS NOT NULL
    AND program_id IS NULL
    AND academic_class_id IS NULL
    AND section_id IS NULL)
)
```
Transactional service logic additionally validates:
1. `program.program_type` matches `enrollment_type` (`GRADE_BASED` <-> `GRADE_BASED_PROGRAM`, `SKILL_BASED` <-> `SKILL_BASED_PROGRAM`), and `academic_class_id` matches `program.academic_class_id` and `section.academic_class_id`.
2. If `term_id` is supplied on `SKILL_BASED_PROGRAM` or `STANDALONE_COURSE`, `academic_year_id` MUST also be supplied (`CHECK (term_id IS NULL OR academic_year_id IS NOT NULL)`) and `(tenant_id, academic_year_id, term_id)` validates against `academic_terms` (`UNIQUE (tenant_id, academic_year_id, id)`). Both `academic_year_id` and `term_id` remain freely optional (`NULL`) for rolling/untied skill or standalone enrollments.
3. Creating or activating an enrollment, section transfer, or program change requires the associated `academic_year` / `academic_term` (when bound) NOT to be `COMPLETED` or `ARCHIVED`.
4. **Section Capacity Reservation & Concurrency Enforcement (`PROD-06`)**: Because a partial unique index on `(tenant_id, student_id, academic_year_id)` prevents duplicate enrollments per student-year rather than limiting section seats across students, every operation touching section occupancy executes inside `withTenantTransaction` under row locks:
   - **New Reservation (`PENDING` or `ACTIVE` creation with `section_id IS NOT NULL`)**: Lock target section via `SELECT id, capacity, status FROM academic_sections WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, verify `status = 'ACTIVE'`, count `reserved = SELECT COUNT(*)::int FROM student_enrollments WHERE tenant_id = $1 AND section_id = $2 AND status IN ('PENDING', 'ACTIVE')` (using `idx_enrollments_section_capacity`), and reject `409 Conflict` if `capacity IS NOT NULL AND reserved >= capacity`. Concurrent requests serialize on the section lock cleanly, preventing race oversubscription.
   - **In-Place Approval (`PENDING -> ACTIVE` without Double-Counting)**: Lock target enrollment row (`FOR UPDATE`, confirming `status = 'PENDING'`) and convert its existing row `status = 'ACTIVE'` in place when `section_id` is unchanged — consuming the **exact same single slot** inside `status IN ('PENDING', 'ACTIVE')` with zero double-counting! *(If approving a previously sectionless `PENDING` enrollment while assigning a section, lock that target section `FOR UPDATE` and validate `reserved < capacity` first.)*
   - **Capacity Release**: Rejecting (`PENDING -> REJECTED`), cancelling/withdrawing (`-> WITHDRAWN`), or expiring a pending request immediately removes it from `status IN ('PENDING', 'ACTIVE')`, freeing the reserved seat while keeping history immutable.
   - **Section Transfers & `capacity` Edits**: Transfers lock both source and destination `academic_sections` rows in deterministic **`id ASC`** order (`ORDER BY id ASC FOR UPDATE`) to prevent deadlocks before moving `section_id`; shrinking `academic_sections.capacity` locks the section `FOR UPDATE` and fails `409 Conflict` if `new_capacity < reserved`.
5. `Enrollment.status` remains orthogonal to `AcademicYear.status` and `AcademicTerm.status` (Decision F): archiving/completing a period does **not** overwrite `Enrollment.status` silently, and `COMPLETED` enrollments continue to authorize Student historical read-only learning views (`isHistoricalReadOnly = true`) **strictly when `users.account_status === 'ACTIVE'` (`PROD-05`)**.

---

### Domains 10, 11, 12 & 13 — LMS Instructional & Student Learning Entities

| Entity (`table`) | Purpose & PK / Tenant Ownership | Required Fields | Optional / Nullable Fields | Relationships & Constraints | Lifecycle / Deletion Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **CourseworkAssignment** (`coursework_assignments`) | Teacher-authored assignment on a `CourseOffering` (`AssignmentDTO`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `offering_id UUID`, `title VARCHAR(150)`, `status` (`DRAFT`\|`PUBLISHED`\|`CLOSED`), `created_by_teacher_id UUID`, `created_at`, `updated_at` | `description VARCHAR(4000)`, `due_at TIMESTAMPTZ`, `max_score NUMERIC(7,2)`, `updated_by_teacher_id UUID`, `published_at TIMESTAMPTZ`, `closed_at TIMESTAMPTZ` | Composite FKs `(tenant_id, offering_id) -> course_offerings`, `(tenant_id, created_by_teacher_id) -> teacher_profiles`. **CHECK**: `max_score IS NULL OR (max_score > 0 AND max_score <= 10000)`. **UQ**: `(tenant_id, id)`, **`(tenant_id, offering_id, id)`**. | Hard-delete restricted to `DRAFT` assignments with zero submissions; `PUBLISHED`/`CLOSED` retained permanently. |
| **AssignmentSubmission** (`assignment_submissions`) | Student plain-text response & optional grading (`SubmissionDTO`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `assignment_id UUID`, `offering_id UUID`, `student_id UUID`, `enrollment_id UUID`, `text_response VARCHAR(10000)`, `status` (`SUBMITTED`\|`LATE`\|`GRADED`\|`RETURNED`), `is_grade_published BOOLEAN DEFAULT false`, `submitted_at TIMESTAMPTZ`, `updated_at` | `score NUMERIC(7,2)`, `feedback VARCHAR(1000)`, `graded_at TIMESTAMPTZ`, `graded_by_teacher_id UUID` | Composite FKs: **`(tenant_id, offering_id, assignment_id) -> coursework_assignments(tenant_id, offering_id, id)`**, **`(tenant_id, student_id, enrollment_id) -> student_enrollments(tenant_id, student_id, id)`**, `teacher_profiles`. **UQ**: `(tenant_id, id)`, `(tenant_id, assignment_id, student_id)`. **CHECK**: `score IS NULL OR score >= 0`. | Retained permanently once submitted (`ON DELETE RESTRICT`); immutable after grading/period closure; `score`/`feedback` redacted when `!is_grade_published` for Students. |
| **Assessment** (`assessments`) | Quiz/exam/project definition with gradebook publication latch (`AssessmentDTO`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `offering_id UUID`, `title VARCHAR(150)`, `kind` (`QUIZ`\|`EXAM`\|`TEST`\|`PROJECT`\|`PRACTICAL`), `status` (`DRAFT`\|`PUBLISHED`\|`CLOSED`\|`CANCELLED`), `max_score NUMERIC(7,2)`, `results_published BOOLEAN DEFAULT false`, `has_results_ever_been_published BOOLEAN DEFAULT false`, `created_by_teacher_id UUID`, `created_at`, `updated_at` | `description VARCHAR(4000)`, `scheduled_date DATE`, `results_published_at TIMESTAMPTZ`, `results_published_by_teacher_id UUID`, `updated_by_teacher_id UUID` | Composite FKs to `course_offerings`, `teacher_profiles`. **CHECK**: `max_score > 0 AND max_score <= 10000` AND `(results_published = false OR has_results_ever_been_published = true)`. **UQ**: `(tenant_id, id)`, **`(tenant_id, offering_id, id)`**. | Hard-delete allowed **only** when `status = 'DRAFT' AND has_results_ever_been_published = false` AND zero scored entries exist. |
| **AssessmentResult** (`assessment_results`) | Individual student grade entry (`AssessmentResultDTO`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `assessment_id UUID`, `offering_id UUID`, `student_id UUID`, `entry_status` (`UNGRADED`\|`SCORED`\|`ABSENT`\|`EXEMPT`), `recorded_by_teacher_id UUID`, `recorded_at TIMESTAMPTZ`, `updated_at` | `enrollment_id UUID`, `score NUMERIC(7,2)`, `remarks VARCHAR(500)`, `last_correction_reason VARCHAR(300)` | Composite FKs: **`(tenant_id, student_id) -> students(tenant_id, id)`** *(required so nullable `enrollment_id` never skips student/tenant validation under `MATCH SIMPLE`!)*, **`(tenant_id, offering_id, assessment_id) -> assessments(tenant_id, offering_id, id)`**, **`(tenant_id, student_id, enrollment_id) -> student_enrollments(tenant_id, student_id, id)`**, `teacher_profiles`. **UQ**: `(tenant_id, id)`, `(tenant_id, assessment_id, student_id)`. **CHECK**: `(entry_status = 'SCORED' AND score IS NOT NULL AND score >= 0) OR (entry_status <> 'SCORED' AND score IS NULL)`. | Mutable while period open (`assessment_grade_revisions` mandatory post-publish); Student API returns `NULL` whenever parent `results_published = false`. |
| **AssessmentGradeRevision** (`assessment_grade_revisions`) | Immutable post-publication & grade-edit audit trail (`TeacherAssessmentGradeRevision`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `assessment_id UUID`, `assessment_result_id UUID`, `student_id UUID`, `previous_entry_status`, `new_entry_status`, `was_post_publication_correction BOOLEAN`, `changed_by_teacher_id UUID`, `changed_at TIMESTAMPTZ` | `previous_score NUMERIC(7,2)`, `new_score NUMERIC(7,2)`, `previous_remarks`, `new_remarks`, `correction_reason VARCHAR(300)` | Composite FKs to `assessments`, `assessment_results`, `students`, `teacher_profiles`. **CHECK**: `was_post_publication_correction = false OR char_length(trim(correction_reason)) >= 5`. | Append-only Class 1 immutable table (`REVOKE UPDATE, DELETE`, `ON DELETE RESTRICT`). |
| **AttendanceSession** (`attendance_sessions`) | Per-offering daily attendance header (`AttendanceSessionDTO`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `offering_id UUID`, `attendance_date DATE`, `created_by_teacher_id UUID`, `submitted_at TIMESTAMPTZ`, `created_at`, `updated_at` | `updated_by_teacher_id UUID`, `last_correction_reason VARCHAR(300)` | Composite FKs to `course_offerings`, `teacher_profiles`. **UQ**: `(tenant_id, id)`, **`(tenant_id, offering_id, id)`**, **`(tenant_id, offering_id, attendance_date)`** (prevents duplicate daily sessions on concurrent submit!). | Retained permanently once submitted (`ON DELETE RESTRICT`). Ordinary teacher correction permitted strictly while relevant academic term is `ACTIVE` (with mandatory `correction_reason` + `attendance_revisions` insert); post-completion changes blocked for teachers (`409`), requiring a separate authorized exceptional process (`PROD-04`). |
| **AttendanceRecord** (`attendance_records`) | Individual student daily attendance mark (`AttendanceRecordDTO`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `session_id UUID`, `offering_id UUID`, `student_id UUID`, `enrollment_id UUID`, `attendance_date DATE`, `status` (`PRESENT`\|`ABSENT`\|`LATE`\|`EXCUSED`), `recorded_at TIMESTAMPTZ`, `updated_at` | `note VARCHAR(300)`, `correction_reason VARCHAR(300)` | Composite FKs: **`(tenant_id, offering_id, session_id) -> attendance_sessions(tenant_id, offering_id, id)`**, **`(tenant_id, student_id, enrollment_id) -> student_enrollments(tenant_id, student_id, id)`**. **UQ**: `(tenant_id, id)`, **`(tenant_id, session_id, id)`**, `(tenant_id, session_id, student_id)`. | Mutable only inside `ACTIVE` term with mandatory `AttendanceRevision` audit insert, or via authorized post-completion exceptional process (`PROD-04`). `note` & `correction_reason` withheld from Student DTOs per current contract. |
| **AttendanceRevision** (`attendance_revisions`) | **Mandatory** immutable audit trail of every attendance correction (`PROD-04`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `offering_id UUID`, `session_id UUID`, `attendance_record_id UUID`, `student_id UUID`, `previous_status` (`PRESENT`\|`ABSENT`\|`LATE`\|`EXCUSED`), `new_status` (`PRESENT`\|`ABSENT`\|`LATE`\|`EXCUSED`), `correction_mode` (`ACTIVE_TERM_TEACHER`\|`POST_COMPLETION_EXCEPTION`), `correction_reason VARCHAR(300)`, `changed_by_user_id UUID`, `changed_at TIMESTAMPTZ` | `previous_note VARCHAR(300)`, `new_note VARCHAR(300)` | Composite FKs: **`(tenant_id, offering_id, session_id) -> attendance_sessions(tenant_id, offering_id, id)`**, **`(tenant_id, session_id, attendance_record_id) -> attendance_records(tenant_id, session_id, id)`**, `(tenant_id, student_id) -> students(tenant_id, id)`, `(tenant_id, changed_by_user_id) -> users(tenant_id, id)`. **CHECK**: `char_length(trim(correction_reason)) >= 5`. **UQ**: `(tenant_id, id)`. | **Class 1 Strictly Append-Only** (`REVOKE UPDATE, DELETE`, `ON DELETE RESTRICT`). Every `PATCH` during an `ACTIVE` term (`ACTIVE_TERM_TEACHER`) and any post-completion exception (`POST_COMPLETION_EXCEPTION`) inserts 1 revision row per modified student record atomically inside the same `$transaction`. |
| **CourseAnnouncement** (`course_announcements`) | Offering announcement with lifecycle & edit indicator (`AnnouncementDTO`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `offering_id UUID`, `title VARCHAR(150)`, `body VARCHAR(5000)`, `status` (`DRAFT`\|`PUBLISHED`\|`ARCHIVED`), `is_edited BOOLEAN DEFAULT false`, `created_by_teacher_id UUID`, `created_at`, `updated_at` | `published_at TIMESTAMPTZ`, `published_by_teacher_id UUID`, `archived_at TIMESTAMPTZ`, `archived_by_teacher_id UUID`, `updated_by_teacher_id UUID` | Composite FKs to `course_offerings`, `teacher_profiles`. **UQ**: `(tenant_id, id)`. | Hard-delete `DRAFT` only; editing `PUBLISHED` enforces `is_edited = true` and appends `AnnouncementRevision`. |
| **AnnouncementRevision** (`announcement_revisions`) | Immutable history of published announcement edits (`supportsRevisionHistory`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `announcement_id UUID`, `title VARCHAR(150)`, `body VARCHAR(5000)`, `edited_by_teacher_id UUID`, `edited_at TIMESTAMPTZ` | — | Composite FKs `(tenant_id, announcement_id)` and `(tenant_id, edited_by_teacher_id)`. | Append-only immutable table. |

---

### Domains 14 & 15 — Financial Ledger, Idempotency & Receipt Storage Metadata (Task 7 Deep Dive)

| Entity (`table`) | Purpose & PK / Tenant Ownership | Required Fields | Optional / Nullable Fields | Relationships & Constraints | Lifecycle / Deletion Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **FeeAssignment** (`fee_assignments`) | Student fee obligation in integer minor units (`FeeAssignmentDTO`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `student_id UUID`, `category` (`PROGRAM_TUITION`\|`COURSE_FEE`\|`REGISTRATION_FEE`\|`EXAM_FEE`\|`OTHER`), `title VARCHAR(150)`, `total_amount_minor BIGINT`, `currency CHAR(3)`, `allow_partial_payments BOOLEAN DEFAULT true`, `status` (`UNPAID`\|`PARTIALLY_PAID`\|`PAID`\|`WAIVED`), `created_by_user_id UUID`, `created_at`, `updated_at` | `description VARCHAR(500)`, `enrollment_id UUID`, `program_id UUID`, `course_id UUID`, `academic_year_id UUID`, `due_date DATE` | Composite FKs: `students`, **`(tenant_id, student_id, enrollment_id) -> student_enrollments(tenant_id, student_id, id)`**, `programs`, `courses`, `academic_years`, `users`. **CHECK**: `total_amount_minor > 0 AND currency ~ '^[A-Z]{3}$'`. **UQ**: `(tenant_id, id)`, **`(tenant_id, student_id, id)`**. | Status is a transactionally maintained, reconcilable projection of verified payments; `OVERDUE` derived dynamically when `due_date < school_today` while remaining balance > 0 & not `WAIVED`. |
| **Payment** (`payments`) | Submitted payment fact (`PaymentDTO`) created exclusively as `PENDING_VERIFICATION`. **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `student_id UUID`, `amount_minor BIGINT`, `currency CHAR(3)`, `payment_method` (`TELEBIRR`\|`CBE_BIRR`\|`PAGUME`\|`CASH`\|`BANK_TRANSFER`), `status` (`PENDING_VERIFICATION`\|`VERIFIED`\|`REJECTED`), `payment_date DATE`, `submitted_at TIMESTAMPTZ DEFAULT now()`, `created_by_user_id UUID`, `created_at`, `updated_at` | `fee_assignment_id UUID`, `enrollment_id UUID`, `transaction_reference VARCHAR(100)`, `notes VARCHAR(500)` | Composite FKs: **`(tenant_id, student_id) -> students(tenant_id, id)`**, **`(tenant_id, student_id, fee_assignment_id) -> fee_assignments(tenant_id, student_id, id)`**, **`(tenant_id, student_id, enrollment_id) -> student_enrollments(tenant_id, student_id, id)`**, `users`. **CHECK**: `amount_minor > 0 AND currency ~ '^[A-Z]{3}$'`. **UQ**: `(tenant_id, id)`. | Financial terms immutable on creation (`BEFORE UPDATE` trigger); single controlled status transition `PENDING_VERIFICATION -> VERIFIED \| REJECTED`, then strictly immutable per approved **`PROD-09`** Release 1 baseline (Option 1: `REJECTED` requires new replacement `POST /finance/payments`). |
| **PaymentVerification** (`payment_verifications`) | Append-only settlement decision event (`APPROVE`\|`REJECT`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `payment_id UUID`, `decision` (`APPROVE`\|`REJECT`), `reviewed_by_user_id UUID`, `reviewed_at TIMESTAMPTZ DEFAULT now()`, `created_at` | `decision_note VARCHAR(500)`, `rejection_reason VARCHAR(500)` | Composite FKs `(tenant_id, payment_id) -> payments` and `(tenant_id, reviewed_by_user_id) -> users`. **UQ**: **`(tenant_id, payment_id)`** (`1:1` final settlement per approved **`PROD-09`** Release 1 baseline). **CHECK**: `decision <> 'REJECT' OR char_length(trim(rejection_reason)) >= 1`. | **Class 1 Strictly Append-Only** (`REVOKE UPDATE, DELETE`, `ON DELETE RESTRICT`). **Never joined by `STUDENT` or cashier `payments.create` endpoints.** |
| **ReceiptMetadata** (`payment_receipts`) | Internal private storage metadata for payment receipt attachment (`1:0..1` per payment, private S3/MinIO bucket per `ARCH-03`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `payment_id UUID`, `original_file_name VARCHAR(255)`, `mime_type VARCHAR(60)`, `file_size_bytes INT`, `evidence_reference VARCHAR(120)`, `storage_bucket VARCHAR(120)`, `storage_object_key VARCHAR(512)`, `checksum_sha256 CHAR(64)`, `uploaded_by_user_id UUID`, `uploaded_at TIMESTAMPTZ` | — | Composite FKs `(tenant_id, payment_id) -> payments`, `(tenant_id, uploaded_by_user_id) -> users`. **UQ**: `(tenant_id, payment_id)`, `(tenant_id, evidence_reference)`. **CHECK**: `mime_type IN ('image/jpeg','image/png','image/webp','application/pdf') AND file_size_bytes > 0 AND file_size_bytes <= 10485760`. | **Class 2 Immutable Upon Settlement**: Attachable strictly while `payment.status = 'PENDING_VERIFICATION'`; locked permanently once settled (`VERIFIED` or `REJECTED`); private bucket keys NEVER exposed to clients (`ARCH-03`). |
| **IdempotencyRecord** (`idempotency_records`) | Replay-safe deduplication for critical write operations (`POST /finance/payments`, `POST /student/assignments/:id/submissions`). **PK**: `id UUID`. **Tenant**: Tier 3 (`tenant_id`). | `tenant_id`, `actor_user_id UUID`, `endpoint_key VARCHAR(120)`, `idempotency_key VARCHAR(128)`, `request_hash CHAR(64)`, `response_status INT`, `response_body JSONB`, `expires_at TIMESTAMPTZ`, `created_at` | `resource_id UUID` | Composite FK `(tenant_id, actor_user_id) -> users`. **UQ**: `(tenant_id, actor_user_id, endpoint_key, idempotency_key)`. **CHECK**: `char_length(idempotency_key) BETWEEN 8 AND 128`. | Cleaned up asynchronously strictly after `expires_at` (`>= 24h` retention). |

---

### Domains 16 & 17 — Audit History, Support & Outbox/AI Foundations

| Entity (`table`) | Purpose & PK / Tenant Ownership | Required Fields | Optional / Nullable Fields | Relationships & Constraints | Lifecycle / Deletion Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **PlatformAuditLog** (`platform_audit_logs`) | Immutable security & governance event log for platform control plane (`PlatformAuditLog`). **PK**: `id UUID`. **Tenant**: Bridged (`target_tenant_id UUID NULL`). | `action VARCHAR(100)`, `category VARCHAR(40)`, `outcome` (`SUCCESS`\|`FAILURE`\|`DENIED`), `actor_type` (`PLATFORM_ADMIN`\|`SYSTEM`), `occurred_at TIMESTAMPTZ DEFAULT now()` | `actor_id UUID`, `actor_email`, `target_tenant_id UUID`, `target_entity_type`, `target_entity_id UUID`, `request_id`, `ip_address INET`, `metadata JSONB` | Optional FK `target_tenant_id -> tenants(id)`. No credential/secret keys allowed inside `metadata` JSONB! | Append-only immutable (`NO UPDATE / NO DELETE` by app DB role). |
| **SupportTicket** (`support_tickets`) | Cross-role school support ticket managed by Platform Admin (`PlatformSupportTicket`). **PK**: `id UUID`. **Tenant**: Bridged (`tenant_id UUID NOT NULL`). | `tenant_id`, `reference_number VARCHAR(40)`, `subject VARCHAR(200)`, `category VARCHAR(40)`, `priority` (`LOW`\|`MEDIUM`\|`HIGH`\|`URGENT`), `status` (`OPEN`\|`IN_PROGRESS`\|`AWAITING_SCHOOL`\|`RESOLVED`\|`CLOSED` per `C1`), `created_at`, `updated_at` | `description TEXT`, `assigned_admin_id UUID`, `submitted_by_user_id UUID`, `submitted_by_name`, `submitted_by_email`, `closed_at` | FK `tenant_id -> tenants(id)`; FK `assigned_admin_id -> platform_admins(id)`. **UQ**: `(reference_number)`, `(tenant_id, id)`. | Preserved for SLA & dispute records (`CLOSED` status instead of hard delete). |
| **SupportTicketMessage** (`support_ticket_messages`) | Conversation replies on a support ticket. **PK**: `id UUID`. **Tenant**: Bridged (`tenant_id UUID NOT NULL`). | `tenant_id`, `ticket_id UUID`, `author_type` (`PLATFORM_ADMIN`\|`SCHOOL_STAFF`\|`SYSTEM`), `body VARCHAR(4000)`, `created_at` | `author_id UUID`, `author_name`, `author_role_label` | Composite FK `(tenant_id, ticket_id) -> support_tickets(tenant_id, id)`. | Append-only immutable conversation log. |
| **OutboxEvent** (`outbox_events`) | Consolidated Release 1 transactional outbox & async job queue (`background_jobs` merged here per `ARCH-04`; polled via `edu_worker_runtime` using `FOR UPDATE SKIP LOCKED`). **PK**: `id UUID`. **Tenant**: Bridged (`tenant_id UUID NULL`). | `event_type VARCHAR(120)`, `aggregate_type VARCHAR(80)`, `aggregate_id UUID`, `payload JSONB`, `status` (`PENDING`\|`PROCESSING`\|`PROCESSED`\|`FAILED`\|`DEAD_LETTER`), `attempts INT DEFAULT 0`, `next_attempt_at TIMESTAMPTZ`, `created_at` | `tenant_id UUID`, `processed_at TIMESTAMPTZ`, `last_error TEXT` | FK `tenant_id -> tenants(id)` when school-scoped; mandatory `tenant_id` for all Tier 3 events so workers restore `withTenantTransaction(event.tenantId)`; HTTP `edu_school_runtime` holds `INSERT`-only access; **no sensitive PII or financial data in `payload JSONB`!** | Purged only after retention period (`PROCESSED` > N days). |

---

## 3. Deep Dive: Academic Term Date-Overlap Exclusion Constraint (Correction B)

### 3.1 Exact Scope and `btree_gist` Exclusion Key
`academic_terms` requires PostgreSQL extension **`btree_gist`** (`PostgreSQL 10+`, which includes `gist_uuid_ops` for indexing `UUID` equality `WITH =` alongside GiST `daterange` overlap `WITH &&`):

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE public.academic_terms
    ADD CONSTRAINT chk_academic_terms_valid_dates
        CHECK (start_date < end_date),
    ADD CONSTRAINT ex_academic_terms_no_sibling_overlap
        EXCLUDE USING gist (
            tenant_id WITH =,
            academic_year_id WITH =,
            daterange(start_date, end_date, '[]') WITH &&
        );
```

### 3.2 Scope, Boundary & Nullable Analysis
| Boundary Dimension | Database / Design Behavior | Why Required |
| :--- | :--- | :--- |
| **Must include `tenant_id` AND `academic_year_id`?** | **BOTH are mandatory** in the GiST key. | Excluding `academic_year_id` would wrongly block terms belonging to different Academic Years within the same school! Excluding `tenant_id` violates tenant-first indexing and defense-in-depth separation. |
| **Same tenant + same `academic_year_id`** | **Overlap strictly blocked** (`23P01 exclusion_violation` -> HTTP `409 Conflict`). | Enforces atomic concurrency-safe non-overlap among sibling terms in a single school's academic year. |
| **Same tenant + different `academic_year_id`** | **Allowed freely** (independent date scopes). | Different academic years inside one school (historical/overlapping cohorts) never block each other. |
| **Different schools (`tenant_id A` vs `tenant_id B`)** | **Completely isolated**. | Different tenants never conflict on academic calendars. |
| **Inclusive `'[]'` vs. half-open `'[)'` bounds** | **Inclusive `'[]'` (`start_date` and `end_date` both inclusive)**. | Directly matches `academic-structure-schema.ts` `doDateRangesOverlap` (`aStart <= bEnd && aEnd >= bStart`): if Term 1 is `2026-09-01..2026-12-31`, Term 2 cannot share `2026-12-31` and must begin `>= 2027-01-01`. Note `start_date < end_date` is also enforced (`CHECK`), matching `endDate must be later than startDate`. |
| **Open-ended or nullable dates?** | **Not permitted** (`start_date DATE NOT NULL`, `end_date DATE NOT NULL`). | Academic structure requires bounded non-null calendar intervals (`YYYY-MM-DD`); nullable bounds are excluded by schema. |
| **Database constraint vs. Transactional Lifecycle Validation** | **Two distinct responsibilities**: DB `EXCLUDE` blocks sibling overlap only. Backend `$transaction` (`SELECT ... FOR UPDATE` on parent `academic_years`) enforces **cross-table** containment (`term.start_date >= year.start_date AND term.end_date <= year.end_date`), parent year lifecycle (`COMPLETED`/`ARCHIVED` blocks adding/activating terms), and shrinking `AcademicYear` bounds outside existing child terms. | PostgreSQL `EXCLUDE` & `CHECK` operate on a single table's columns and cannot compare child term dates against a parent `academic_years` row without triggers or parent-row transactions. |

---

## 4. Deep Dive: Financial Integrity, Derived Balances & Concurrency Model (Correction D)

### 4.1 Exact Entity Relationships & Authoritative Ledger Semantics
- **`FeeAssignment` (`fee_assignments`)**: Financial obligation (`total_amount_minor BIGINT > 0`, `currency CHAR(3)`). `FeeAssignment.status` (`UNPAID | PARTIALLY_PAID | PAID | WAIVED`) is a **reconcilable derived status projection** recomputed transactionally from verified payments (`OVERDUE` derived dynamically at read time relative to `due_date < school_today`), NOT a standalone source of financial truth.
- **`Payment` (`payments`)**: Financial submission record. On creation, core monetary and attribution facts (`tenant_id`, `student_id`, `fee_assignment_id`, `enrollment_id`, `amount_minor`, `currency`, `payment_date`, `payment_method`, `created_by_user_id`, `submitted_at`) are locked immutable. `payments.status` starts strictly as `PENDING_VERIFICATION` and permits **at most one controlled transition** (`PENDING_VERIFICATION -> VERIFIED | REJECTED`), locking all fields permanently thereafter per the approved **`PROD-09`** Release 1 baseline.
- **`PaymentVerification` (`payment_verifications`)**: Strictly **append-only Class 1 settlement event record** (`REVOKE UPDATE, DELETE`) separated `1:1` from `payments` (`UNIQUE (tenant_id, payment_id)` per approved `PROD-09` Option 1), recording `decision` (`APPROVE | REJECT`), `reviewed_by_user_id`, `reviewed_at`, `decision_note`, and mandatory `rejection_reason` for `REJECT`.
- **`PaymentReceipt` (`payment_receipts`)**: `1:0..1` private evidence metadata row storing S3/MinIO keys (`storage_bucket`, `storage_object_key`, `checksum_sha256` per `ARCH-03`). Attachable strictly while `payment.status = 'PENDING_VERIFICATION'`; locked permanently once settled (`VERIFIED | REJECTED`).
- **`StudentBalanceSummary` (Authoritative Dynamic Query Projection)**: **NOT a mutable cached column or separate ledger table.** Balances (`totalAssignedFeesMinor`, `totalVerifiedPaymentsMinor`, `totalPendingPaymentsMinor`, `totalRejectedPaymentsMinor`, `outstandingBalanceMinor`) are computed directly inside the RLS transaction from authoritative committed `fee_assignments` and `payments` rows (`GREATEST(0, totalAssignedFeesMinor - totalVerifiedPaymentsMinor)`), ensuring zero cache drift.

### 4.2 Explicit Answers to the Eight Financial Integrity Questions & Rejected-Payment Policy Alternatives (Clarification B)

| # | Integrity Question | Authoritative Architectural Design |
| :--- | :--- | :--- |
| **1** | **Are payment creation and payment verification separate immutable events?** | **Yes.** `INSERT INTO payments` captures immutable monetary submission facts in `PENDING_VERIFICATION`. Verification (`INSERT INTO payment_verifications`) is a separate, strictly **append-only (`REVOKE UPDATE, DELETE`)** decision event recorded by an authorized reviewer (`payments.verify` / `payments.reject`), paired atomically with the `PENDING_VERIFICATION -> VERIFIED \| REJECTED` status transition. |
| **2** | **How are rejected payments represented?** | Preserved permanently on `payments` with `status = 'REJECTED'` paired with an append-only `payment_verifications` row (`decision = 'REJECT'`, mandatory `rejection_reason` 1–500 chars, `reviewed_by_user_id`, `reviewed_at`). Counted solely toward `totalRejectedPaymentsMinor`; contributes `0` to verified totals or fee reduction. |
| **3** | **Can a rejected payment be resubmitted in place, or must the user create a replacement payment?** | **`REJECTED` is terminal (`PROD-09` Approved Release 1 Baseline — Option 1).** A rejected payment cannot be edited or reopened in place (`BEFORE UPDATE` trigger locks all fields after settlement); correction requires submitting a **new replacement `POST /finance/payments`** with a fresh `Idempotency-Key` *(Option 2 controlled resubmission remains deferred/inactive unless explicitly elected via future change request)*. |
| **4** | **How is a concurrent payment creation race handled for the same student and fee assignment?** | Inside `withTenantTransaction`, acquire locks in compatible topological financial lock order (`students(tenant_id, student_id) FOR UPDATE` -> `fee_assignments ORDER BY id ASC FOR UPDATE`) before validating student/fee ownership, `allow_partial_payments`, and current verified balance (`PROD-01` rejects overpayments `400`/`409`). Because Decision B keeps pending payments from reducing balance until `VERIFIED`, separate `PENDING_VERIFICATION` entries may co-exist prior to verification, while verification serialization (§4.3) prevents settling past unpaid limits. |
| **5** | **How does verification serialize against other verification attempts?** | Concurrent `POST /finance/payments/:id/verification` requests run inside `withTenantTransaction` using the **13-step locking sequence (`§4.3`)**: non-authoritative relationship lookup -> lock **`students` -> `fee_assignments (id ASC)` -> `payments (id ASC)`** -> re-read and revalidate `status === 'PENDING_VERIFICATION'` and relationships -> insert verification & update status -> commit. A losing concurrent verifier wakes up, sees `status !== 'PENDING_VERIFICATION'`, and fails with `409 Conflict` (`UNIQUE (tenant_id, payment_id)` acts as an independent DB settlement fence). |
| **6** | **How are verified balances derived consistently?** | Computed authoritatively from SQL aggregates over `fee_assignments WHERE status <> 'WAIVED'` minus `payments WHERE status = 'VERIFIED'` (`COALESCE(SUM(amount_minor), 0)` covered by `idx_payments_verified_balance`). `FeeAssignment.status` (`UNPAID \| PARTIALLY_PAID \| PAID`) is recalculated transactionally upon `APPROVE` and stays deterministically reconcilable against committed `VERIFIED` payments. **No mutable cached balance column is trusted as ledger truth.** |
| **7** | **How are duplicate `POST` requests prevented with `Idempotency-Key`?** | Checked atomically inside the same `withTenantTransaction` via `idempotency_records` (`UNIQUE (tenant_id, actor_user_id, endpoint_key, idempotency_key)`). Same key + matching SHA-256 `request_hash` returns the committed `201` response payload; mismatched hash returns `409 Conflict`; failed validation rolls back BOTH `payments` and `idempotency_records` cleanly so corrected retries succeed. |
| **8** | **How are transaction rollback and audit consistency guaranteed?** | Payment creation + `idempotency_records` commit atomically; payment verification (`payment_verifications` insert + `payments.status` update + `fee_assignments.status` update + `outbox_events` audit insertion) executes in one single ACID transaction (§4.3 Steps 1–13). Any exception rolls back all writes together cleanly. Overpayments are rejected (`PROD-01`: `amount_minor <= remaining_minor`). |

#### Rejected Payment Baseline & Financial Invariants (`PROD-09` Approved)
- **Fixed Financial Integrity Invariants**: (1) `REJECTED` payments never reduce `outstandingBalanceMinor` or `FeeAssignment` paid totals; (2) every `APPROVE`/`REJECT` decision stays permanently auditable in Class 1 `payment_verifications`; (3) duplicate requests are deduplicated atomically via `Idempotency-Key`; (4) initial submission facts and prior verification decisions are never silently overwritten; and (5) concurrent settlement attempts serialize under §4.3 locks.
- **Approved `PROD-09` Option 1 Schema Enforcement**: Enforces `1:1` `UNIQUE (tenant_id, payment_id)` on `payment_verifications`, `1:0..1` `UNIQUE (tenant_id, payment_id)` on `payment_receipts`, and a `BEFORE UPDATE` immutability trigger locking settled `payments` once `VERIFIED` or `REJECTED` *(note: if a future Phase 2 product revision ever adopts controlled resubmission, that evolution would require converting `payment_verifications`/`payment_receipts` to `1:N` `attempt_number` keys and adding append-only `payment_submission_revisions`)*.

### 4.3 Payment Verification Transaction & Deterministic Lock Ordering (Clarification C)
Every `POST /finance/payments/:paymentId/verification` (`APPROVE` or `REJECT`) executes strictly inside `edu_school_runtime` **`withTenantTransaction(session.tenantId)`**, adhering to the cross-transaction financial lock hierarchy **`students -> fee_assignments (id ASC) -> payments (id ASC)`**:

1. **Begin tenant-scoped transaction**: Open `schoolPrisma.$transaction` (`READ COMMITTED`) and immediately execute parameterized `SELECT set_config('app.current_tenant_id', $tenantId, true)` so PostgreSQL `FORCE ROW LEVEL SECURITY` scopes every read and write to `session.tenantId`.
2. **Non-authoritative lookup of identifying relationships**: Execute an unlocked `SELECT id, tenant_id, student_id, fee_assignment_id FROM payments WHERE id = $paymentId` to discover which parent `student_id` and nullable `fee_assignment_id` must be locked first *(if zero rows return, fail cleanly with `404 Not Found`)*.
3. **Validate current-tenant ownership**: Verify `row.tenant_id === session.tenantId` explicitly as defense-in-depth alongside RLS (cross-tenant IDs return `404 Not Found`, never leaking existence).
4. **Acquire the student row lock (`Level 1`)**: Execute `SELECT id FROM students WHERE tenant_id = $tenantId AND id = $discoveredStudentId FOR UPDATE`.
5. **Acquire the relevant fee-assignment row lock(s) (`Level 2`)**: If `fee_assignment_id IS NOT NULL`, lock that row (`SELECT id, status, total_amount_minor, currency FROM fee_assignments WHERE tenant_id = $tenantId AND student_id = $discoveredStudentId AND id = $discoveredFeeAssignmentId FOR UPDATE`). *(If a future multi-fee verification/allocation workflow must lock multiple fee assignments, acquire them in a single deterministic statement sorted by UUID: `SELECT ... FROM fee_assignments WHERE tenant_id = $tenantId AND id = ANY($feeIds) ORDER BY id ASC FOR UPDATE`.)*
6. **Acquire the payment row lock (`Level 3`)**: Execute `SELECT * FROM payments WHERE tenant_id = $tenantId AND id = $paymentId FOR UPDATE`.
7. **Re-read and revalidate all relationships and status after acquiring locks**: Inspect the freshly locked `payments`, `students`, and `fee_assignments` snapshots (plus aggregate `VERIFIED` sum on the locked fee/student) to confirm `lockedPayment.student_id === lockedStudent.id`, `lockedPayment.fee_assignment_id` still equals the locked fee ID (or both remain `NULL`), `lockedPayment.currency === lockedFee.currency`, and no parent fee assignment was `WAIVED` or modified in the window between Step 2 and Step 6! *(If relationships changed or disappeared before locks were acquired, roll back and either retry lookup on mismatch or fail cleanly with `409 Conflict` / `404`.)*
8. **Verify decision eligibility**: Confirm `lockedPayment.status === 'PENDING_VERIFICATION'` (and for `APPROVE`: verify remaining balance invariants `amount_minor <= remaining_minor` and `<= student_outstanding_minor` unless `PROD-01` changes overpayment policy; for `REJECT`: verify trimmed `rejection_reason` 1–500 chars and `payments.reject` permission). If already `VERIFIED` or `REJECTED`, immediately abort with `409 Conflict`.
9. **Insert the immutable verification record**: `INSERT INTO payment_verifications` (`tenant_id`, `payment_id`, `decision`, `reviewed_by_user_id`, `reviewed_at`, `decision_note`, `rejection_reason` [, `attempt_number` if Option 2 approved]).
10. **Apply the permitted payment status transition**: `UPDATE payments SET status = $nextStatus, updated_at = now() WHERE tenant_id = $tenantId AND id = $paymentId AND status = 'PENDING_VERIFICATION'` (`VERIFIED` or `REJECTED`).
11. **Update transactionally maintained projections**: When `APPROVE`, recompute total `VERIFIED` payments against the locked `fee_assignment_id` (covered by `idx_payments_verified_balance`) and update `fee_assignments.status` (`PARTIALLY_PAID` or `PAID`, `updated_at = now()`). Never update a separate mutable student balance cache.
12. **Write required audit / outbox events**: Insert notification & financial audit event rows into `outbox_events` (`tenant_id = $tenantId`, referencing only safe IDs `paymentId`, `studentId`, `decision`, `reviewedByUserId` — never receipt storage keys).
13. **Commit atomically**: Release row locks, commit all writes in one ACID boundary, and clear `app.current_tenant_id` automatically on transaction exit.

#### Concurrency, Failure & Retry Guarantees of the 13-Step Sequence
- **Why Step 2 lookup is non-authoritative**: Reading without `FOR UPDATE` before acquiring `students` and `fee_assignments` locks reflects pre-lock committed state (`READ COMMITTED`); before locks arrive, another transaction could change linked fee status, settle the payment, or alter relationships. Step 2 only identifies lock targets — Step 7 post-lock revalidation is the sole authoritative authorization gate.
- **How deleted, moved, or changed relationships are detected**: Step 7 compares the locked `payments` row values (`student_id`, `fee_assignment_id`, `currency`, `amount_minor`) against the locked `students` / `fee_assignments` rows (checking deleted rows, `WAIVED` status transitions, or reassigned relationships) inside the atomic lock window and aborts before any state change if any mismatch exists.
- **How two simultaneous verification attempts serialize**: Request A acquires `students -> fee_assignments -> payments FOR UPDATE`, settles the payment, inserts `payment_verifications`, updates `payments.status`, and commits. Request B blocks waiting on Request A's lock (`Step 4`, `Step 5`, or `Step 6`); upon waking, Step 7 reads the newly committed row, sees `status !== 'PENDING_VERIFICATION'`, and returns **`409 Conflict`** immediately.
- **How `UNIQUE (tenant_id, payment_id)` participates**: Under approved `PROD-09` Option 1 (`1:1`), even if lock acquisition were misordered or bypassed in a future code path, PostgreSQL rejects a duplicate settlement insert into `payment_verifications` with SQLSTATE `23505` (`unique_violation`), mapped to **`409 Conflict`** and full rollback.
- **Already `VERIFIED` or `REJECTED` outcome**: Step 8 rejects any write (`409 Conflict`) without creating duplicate verification rows, altering fee status, or appending redundant financial audit actions.
- **Transaction rollback guarantees**: Any constraint failure (`23505`, `23514`, trigger guard, DB timeout) or application exception rolls back the entire `$transaction` atomically — zero orphan `payment_verifications`, zero partial `fee_assignments` status flips, and zero orphan `outbox_events`.
- **Deadlocks, `40P01` / `40001` bounded retries & compatible lock-order caveat**: Adopting `students -> fee_assignments (id ASC) -> payments (id ASC)` avoids lock-order inversion **only provided that every financial transaction touching these three tables** (`POST /finance/payments`, receipt upload linking, fee assignment updates/waivers, future adjustments) uses the exact same compatible topological lock order! Because external operational paths, multi-index FK checks, or future `REPEATABLE READ`/`SERIALIZABLE` paths can still experience transient lock conflicts, `withTenantTransaction` retries only safe pre-commit transient database failures — specifically PostgreSQL **`40P01` (`deadlock_detected`)** and **`40001` (`serialization_failure`)** — up to a strict bounded retry count (e.g., 3 attempts with jitter) after confirming full rollback of the failed transaction. Deterministic business rejections (`409 Conflict` when already settled, validation errors) are **never** retried.

### 4.4 Monetary Storage & Safe Integer Boundaries (`Decision B`)
- All persisted monetary amounts (`fee_assignments.total_amount_minor`, `payments.amount_minor`) use PostgreSQL `BIGINT` paired with `currency CHAR(3) CHECK (currency ~ '^[A-Z]{3}$')` (`'ETB'` initially, 2 decimals).
- Serialized JSON `number` values in v1 DTOs are strictly bounds-checked against `Number.MAX_SAFE_INTEGER` (`9,007,199,254,740,991` minor units; `FINANCE_LIMITS.AMOUNT_MAX = 10_000_000` -> `1_000_000_000` minor units fits cleanly), with an internal `500` safety check preventing silent floating-point truncation if overflow is approached.
- **Cashier `payments.create` Isolation (`Decision C`)**: `GET /finance/payment-entry/students/:studentId/fee-options` queries strictly `(users + students)` + `(fee_assignments LEFT JOIN verified_payment_sums_per_fee)` under RLS — **never** joining `payment_verifications`, `payment_receipts`, `payments.notes`, or individual pending/rejected payment rows.

---

## 5. Conceptual ER Diagrams (Task 12)

### 5.1 Diagram 1 — Cross-Domain Backbone Overview
```mermaid
erDiagram
    TENANT ||--o{ DOMAIN : "binds routing"
    TENANT ||--o{ PRIMARY_ADMIN_INVITATION : "onboards"
    TENANT ||--|| SCHOOL_ONBOARDING_STATE : "tracks milestones"
    TENANT ||--|| SCHOOL_PROFILE : "owns"
    TENANT ||--|| SCHOOL_SETTING : "owns"
    TENANT ||--|| SCHOOL_WEBSITE : "owns"
    TENANT ||--o{ SCHOOL_MEDIA_ASSET : "stores branding assets"
    TENANT ||--o{ USER : "isolates school identity"
    TENANT ||--o{ ACADEMIC_YEAR : "isolates calendar"
    TENANT ||--o{ PROGRAM : "isolates programs"
    TENANT ||--o{ COURSE : "isolates courses"
    TENANT ||--o{ COURSE_OFFERING : "isolates offerings"
    TENANT ||--o{ FEE_ASSIGNMENT : "isolates fees"
    TENANT ||--o{ SUPPORT_TICKET : "receives support"

    PLATFORM_ADMIN ||--o{ SUPPORT_TICKET : "assigned to"
    USER ||--o| TEACHER_PROFILE : "extends as teacher"
    USER ||--o| STUDENT : "extends as student"

    COURSE_OFFERING ||--o{ OFFERING_INSTRUCTOR : "shared by co-instructors"
    TEACHER_PROFILE ||--o{ OFFERING_INSTRUCTOR : "teaches"

    STUDENT ||--o{ STUDENT_ENROLLMENT : "enrolls via"
    COURSE_OFFERING ||--o{ COURSEWORK_ASSIGNMENT : "hosts"
    COURSE_OFFERING ||--o{ ASSESSMENT : "hosts"
    COURSE_OFFERING ||--o{ ATTENDANCE_SESSION : "hosts"
    COURSE_OFFERING ||--o{ COURSE_ANNOUNCEMENT : "hosts"

    STUDENT ||--o{ FEE_ASSIGNMENT : "owes"
    FEE_ASSIGNMENT ||--o{ PAYMENT : "settles"
    PAYMENT ||--o| PAYMENT_VERIFICATION : "reviewed once by"
    PAYMENT ||--o| PAYMENT_RECEIPT : "stores evidence in"
```

### 5.2 Diagram 2 — Platform Control Plane, Tenant Routing & School Identity / Auth
```mermaid
erDiagram
    PLATFORM_ADMIN {
        uuid id PK
        string email_normalized UK
        boolean is_super_admin
        string status
    }
    PLATFORM_ADMIN_CREDENTIAL {
        uuid platform_admin_id PK "FK"
        string password_hash
        int failed_attempts
    }
    PLATFORM_ADMIN_RESTRICTED_PERMISSION {
        uuid id PK
        uuid platform_admin_id FK
        string permission_key
    }
    PLATFORM_ADMIN_INVITATION {
        uuid id PK
        string email_normalized
        string token_hash UK
        string status
        uuid invited_by_admin_id FK
    }
    PLATFORM_SETTINGS {
        smallint id PK
        string platform_display_name
        boolean maintenance_mode_enabled
    }
    PLATFORM_AUTH_SESSION {
        uuid id PK
        uuid platform_admin_id FK
        string token_hash UK
        timestamp expires_at
    }
    SCHOOL_MEDIA_ASSET {
        uuid id PK
        uuid tenant_id FK
        string asset_kind
        string storage_object_key UK
    }
    SCHOOL_AUTH_SESSION {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK
        string token_hash UK
        timestamp expires_at
    }
    TENANT {
        uuid id PK
        string slug UK
        string name
        string status
    }
    DOMAIN {
        uuid id PK
        uuid tenant_id FK
        string hostname_normalized UK
        string classification
        string operational_status
        boolean is_primary
    }
    SCHOOL_ONBOARDING_STATE {
        uuid tenant_id PK "FK"
        string onboarding_status
        string current_stage
        boolean has_school_profile
        boolean has_academic_setup
    }
    USER {
        uuid id PK
        uuid tenant_id FK
        string email_normalized
        string account_status
        boolean is_primary_admin
    }
    USER_CREDENTIAL {
        uuid user_id PK "FK"
        uuid tenant_id FK
        string password_hash
    }
    USER_ROLE {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK
        string role_key
    }
    USER_PERMISSION {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK
        string permission_key
    }
    TEACHER_PROFILE {
        uuid id PK "FK -> USER"
        uuid tenant_id FK
        string employee_code
        string specialization
    }
    STUDENT {
        uuid id PK "FK -> USER"
        uuid tenant_id FK
        string student_code
        string registration_source
    }

    PLATFORM_ADMIN ||--|| PLATFORM_ADMIN_CREDENTIAL : "secures"
    PLATFORM_ADMIN ||--o{ PLATFORM_ADMIN_RESTRICTED_PERMISSION : "denies"
    PLATFORM_ADMIN ||--o{ PLATFORM_ADMIN_INVITATION : "invites"
    PLATFORM_ADMIN ||--o{ PLATFORM_AUTH_SESSION : "maintains"
    TENANT ||--o{ DOMAIN : "routes via"
    TENANT ||--|| SCHOOL_ONBOARDING_STATE : "tracks milestones"
    TENANT ||--o{ SCHOOL_MEDIA_ASSET : "publishes branding"
    TENANT ||--o{ USER : "contains"
    USER ||--|| USER_CREDENTIAL : "authenticates via"
    USER ||--o{ SCHOOL_AUTH_SESSION : "authenticates via"
    USER ||--o{ USER_ROLE : "holds"
    USER ||--o{ USER_PERMISSION : "granted"
    USER ||--o| TEACHER_PROFILE : "subtype"
    USER ||--o| STUDENT : "subtype"
```

### 5.3 Diagram 3 — Academic Structure, Course Offerings & Enrollment Model
```mermaid
erDiagram
    ACADEMIC_YEAR ||--o{ ACADEMIC_TERM : "contains non-overlapping"
    ACADEMIC_CLASS ||--o{ ACADEMIC_SECTION : "contains"
    ACADEMIC_CLASS ||--o{ PROGRAM : "required for GRADE_BASED"
    PROGRAM ||--o{ PROGRAM_COURSE : "defines curriculum"
    COURSE ||--o{ PROGRAM_COURSE : "included in"

    COURSE ||--o{ COURSE_OFFERING : "delivered as"
    PROGRAM ||--o{ COURSE_OFFERING : "scoped to"
    PROGRAM_COURSE ||--o{ COURSE_OFFERING : "instantiates"
    ACADEMIC_SECTION ||--o{ COURSE_OFFERING : "assigned section"
    ACADEMIC_YEAR ||--o{ COURSE_OFFERING : "optional for skill/standalone"
    ACADEMIC_TERM ||--o{ COURSE_OFFERING : "optional term"

    COURSE_OFFERING ||--o{ OFFERING_INSTRUCTOR : "shared by"
    TEACHER_PROFILE ||--o{ OFFERING_INSTRUCTOR : "membership (teacherAssignmentId)"

    STUDENT ||--o{ STUDENT_ENROLLMENT : "enrolls"
    PROGRAM ||--o{ STUDENT_ENROLLMENT : "program track"
    COURSE ||--o{ STUDENT_ENROLLMENT : "standalone track"
    ACADEMIC_YEAR ||--o{ STUDENT_ENROLLMENT : "optional for skill/standalone"
    ACADEMIC_TERM ||--o{ STUDENT_ENROLLMENT : "optional term"
    ACADEMIC_CLASS ||--o{ STUDENT_ENROLLMENT : "grade class"
    ACADEMIC_SECTION ||--o{ STUDENT_ENROLLMENT : "grade section"

    STUDENT_ENROLLMENT ||--o{ ENROLLMENT_SECTION_TRANSFER : "records moves"
    STUDENT ||--o{ PROGRAM_CHANGE_REQUEST : "requests transfer"
    STUDENT_ENROLLMENT ||--o{ PROGRAM_CHANGE_REQUEST : "from/to linked"
```

### 5.4 Diagram 4 — LMS Teaching, Assessments, Attendance & Announcements
```mermaid
erDiagram
    COURSE_OFFERING {
        uuid id PK "Canonical offeringId"
        uuid tenant_id FK
        string scope
        uuid course_id FK
        string status
    }
    COURSEWORK_ASSIGNMENT {
        uuid id PK
        uuid tenant_id FK
        uuid offering_id FK
        string status
        uuid created_by_teacher_id FK
    }
    ASSIGNMENT_SUBMISSION {
        uuid id PK
        uuid tenant_id FK
        uuid assignment_id FK
        uuid offering_id FK
        uuid student_id FK
        uuid enrollment_id FK
        string status
        boolean is_grade_published
    }
    ASSESSMENT {
        uuid id PK
        uuid tenant_id FK
        uuid offering_id FK
        string kind
        string status
        boolean results_published
        boolean has_results_ever_been_published
    }
    ASSESSMENT_RESULT {
        uuid id PK
        uuid tenant_id FK
        uuid assessment_id FK
        uuid offering_id FK
        uuid student_id FK
        uuid enrollment_id FK
        string entry_status
        numeric score
    }
    ASSESSMENT_GRADE_REVISION {
        uuid id PK
        uuid tenant_id FK
        uuid assessment_id FK
        uuid assessment_result_id FK
        boolean was_post_publication_correction
        string correction_reason
        uuid changed_by_teacher_id FK
    }
    ATTENDANCE_SESSION {
        uuid id PK
        uuid tenant_id FK
        uuid offering_id FK
        date attendance_date
        uuid created_by_teacher_id FK
    }
    ATTENDANCE_RECORD {
        uuid id PK
        uuid tenant_id FK
        uuid session_id FK
        uuid offering_id FK
        uuid student_id FK
        uuid enrollment_id FK
        string status
    }
    ATTENDANCE_REVISION {
        uuid id PK
        uuid tenant_id FK
        uuid session_id FK
        uuid attendance_record_id FK
        string correction_mode
        string correction_reason
        uuid changed_by_user_id FK
    }
    COURSE_ANNOUNCEMENT {
        uuid id PK
        uuid tenant_id FK
        uuid offering_id FK
        string status
        boolean is_edited
    }
    ANNOUNCEMENT_REVISION {
        uuid id PK
        uuid tenant_id FK
        uuid announcement_id FK
        uuid edited_by_teacher_id FK
    }

    COURSE_OFFERING ||--o{ COURSEWORK_ASSIGNMENT : "owns"
    COURSEWORK_ASSIGNMENT ||--o{ ASSIGNMENT_SUBMISSION : "collects"
    STUDENT_ENROLLMENT ||--o{ ASSIGNMENT_SUBMISSION : "authorizes"
    COURSE_OFFERING ||--o{ ASSESSMENT : "owns"
    ASSESSMENT ||--o{ ASSESSMENT_RESULT : "grades"
    ASSESSMENT_RESULT ||--o{ ASSESSMENT_GRADE_REVISION : "audits edits"
    COURSE_OFFERING ||--o{ ATTENDANCE_SESSION : "daily sheet"
    ATTENDANCE_SESSION ||--o{ ATTENDANCE_RECORD : "marks"
    ATTENDANCE_RECORD ||--o{ ATTENDANCE_REVISION : "audits corrections"
    STUDENT_ENROLLMENT ||--o{ ATTENDANCE_RECORD : "authorizes"
    COURSE_OFFERING ||--o{ COURSE_ANNOUNCEMENT : "broadcasts"
    COURSE_ANNOUNCEMENT ||--o{ ANNOUNCEMENT_REVISION : "logs edits"
```

### 5.5 Diagram 5 — Finance, Receipts, Idempotency & Cross-Role Support
```mermaid
erDiagram
    STUDENT ||--o{ FEE_ASSIGNMENT : "assigned"
    STUDENT_ENROLLMENT ||--o{ FEE_ASSIGNMENT : "optional origin"
    FEE_ASSIGNMENT ||--o{ PAYMENT : "paid against"
    STUDENT ||--o{ PAYMENT : "submits/attributed to"
    USER ||--o{ PAYMENT : "created_by_user_id"
    PAYMENT ||--o| PAYMENT_VERIFICATION : "settled once by"
    USER ||--o{ PAYMENT_VERIFICATION : "reviewed_by_user_id"
    PAYMENT ||--o| PAYMENT_RECEIPT : "stores internal key"
    USER ||--o{ IDEMPOTENCY_RECORD : "deduplicates writes"
    TENANT ||--o{ SUPPORT_TICKET : "scoped ticket"
    PLATFORM_ADMIN ||--o{ SUPPORT_TICKET : "assigned operator"
    SUPPORT_TICKET ||--o{ SUPPORT_TICKET_MESSAGE : "threads"
    TENANT ||--o{ OUTBOX_EVENT : "emits async jobs"

    FEE_ASSIGNMENT {
        uuid id PK
        uuid tenant_id FK
        uuid student_id FK
        bigint total_amount_minor
        char currency
        string status
    }
    PAYMENT {
        uuid id PK
        uuid tenant_id FK
        uuid student_id FK
        uuid fee_assignment_id FK
        bigint amount_minor
        char currency
        string payment_method
        string status
    }
    PAYMENT_VERIFICATION {
        uuid id PK
        uuid tenant_id FK
        uuid payment_id FK
        string decision
        uuid reviewed_by_user_id FK
        string rejection_reason
    }
    PAYMENT_RECEIPT {
        uuid id PK
        uuid tenant_id FK
        uuid payment_id FK
        string mime_type
        int file_size_bytes
        string storage_object_key
    }
```

---

## 6. Deferred Release 2 Scope

All Release 1 architecture (`ARCH-01`–`ARCH-07`) and product (`PROD-01`–`PROD-09`) decisions are recorded as **APPROVED** with full technical parity in [database-architecture-decisions-and-readiness.md](./database-architecture-decisions-and-readiness.md). Release 2 design scope remains intentionally excluded from Release 1 DDL:
1. **Release 2 AI Retrieval Specifications (`PROD-08` / `ARCH-07`)**: Embedding model selection, vector dimensions (`vector(N)`), and PostgreSQL `pgvector` AI tables/functions are deferred to Release 2 design (zero AI tables/functions in Release 1).
2. **Reserved Phase 2 Modules & Uncontracted Extension Workflows (`PROD-04`, `PROD-06`, `PROD-08`)**: `live-classes`, `recordings`, `report-cards`, `invoices`, `notifications`, `analytics`, `groups`, `school_audit_logs`, student self-pay/refund workflows, the elevated post-completion exceptional attendance correction UI/permission contract (`PROD-04`), and self-enrollment `PENDING` request expiration workflows (`PROD-06` / `PROD-08`) remain deferred until explicitly contracted before adding external routes (without delaying Release 1 `attendance_revisions` or `academic_sections` capacity-locking foundations).
