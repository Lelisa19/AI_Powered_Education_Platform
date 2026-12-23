# Prisma Compatibility and Migration Strategy

- **Purpose**: Evaluate Prisma ORM compatibility against every PostgreSQL requirement (composite tenant foreign keys, RLS, partial unique indexes, exclusion constraints, transaction pooling, `BIGINT`, and `JSONB`), and establish a strict two-layer migration strategy that never weakens PostgreSQL security to match Prisma schema syntax limits.
- **Scope**: `backend/prisma/schema.prisma`, future Prisma migrations (`backend/prisma/migrations/*`), `backend/src/database/{prisma-client,tenant-context,transaction}.ts`, and TypeScript serialization boundaries.
- **Source Files Inspected**:
  - `backend/prisma/schema.prisma` (`0B` stub), `backend/src/database/{database-health,prisma-client,tenant-context,transaction}.ts` (`0B` stubs)
  - `docs/authorization-and-rls-contract.md`
  - `docs/shared-api-standards.md`
  - `docs/shared-domain-and-dto-contracts.md`
  - `docs/database-entity-relationship-design.md`, `docs/postgresql-rls-security-architecture.md`
  - `frontend/src/modules/accountants/schemas/accountant-schema.ts`, `frontend/src/modules/student-portal/services/student-portal-service.ts`
- **Approved Decisions Incorporated**: Decisions A–F, especially Decision B (`BIGINT` minor units without unsafe JS conversion), Decision D (deterministic pagination & transactional total counts), and Decision E (non-`BYPASSRLS` split DB roles `edu_school_runtime` & `edu_platform_service`, `ENABLE`/`FORCE ROW LEVEL SECURITY`, hierarchical composite FKs with `MATCH SIMPLE` `CHECK` guards, `btree_gist` term exclusion, and hardened `platform_rpc` `SECURITY DEFINER` support functions).
- **Unresolved Assumptions**: Final database migration execution ownership (CI/CD dedicated `edu_migrator` runner vs. pre-start container hook), choice between connection pooler (`PgBouncer`) vs. direct Prisma pool, rejected-payment replacement vs. controlled resubmission trigger behavior (`PROD-09`), and explicit review of the remaining Express trusted-service boundary for Platform Admin cross-tenant operations remain tracked in [database-architecture-decisions-and-readiness.md](./database-architecture-decisions-and-readiness.md).
- **Revision Status**: Step 8.6C.2 — Final Database Integrity Clarifications Draft (Clarifications A–C Applied; Awaiting Architectural & Product Review; Zero Prisma Schema or SQL Written).

---

## 1. Core Architectural Rule: Database Security Dictates ORM Usage

Prisma is our Node/TypeScript query builder and schema diff baseline — **not** our security boundary. Where PostgreSQL primitives (`ENABLE/FORCE ROW LEVEL SECURITY`, `CREATE POLICY`, partial unique indexes, `EXCLUDE USING gist`, `CHECK` constraints, `REVOKE UPDATE/DELETE`) exceed Prisma Schema Language (PSL) syntax:
- Keep those protections authoritatively in **hand-audited companion SQL inside Prisma migration directories**.
- **Never** remove composite tenant FKs, downgrade RLS, omit `FORCE ROW LEVEL SECURITY`, or grant `BYPASSRLS` merely to simplify Prisma nested writes or `npx prisma studio`.

---

## 2. Prisma Compatibility Matrix

| PostgreSQL Feature | Supported in `schema.prisma` (PSL)? | Authoring Strategy | Runtime Impact / Compromise |
| :--- | :--- | :--- | :--- |
| **Composite `@@unique([tenantId, ...])` + Hierarchical Composite Foreign Keys** | **Yes** | Declare `@id @default(uuid())` + `@@unique([tenantId, id])` AND hierarchical keys where child parents must match (`@@unique([tenantId, academicYearId, id])` on `AcademicTerm`, `@@unique([tenantId, academicClassId, id])` on `AcademicSection`, `@@unique([tenantId, programId, courseId, id])` on `ProgramCourse`, `@@unique([tenantId, studentId, id])` on `StudentEnrollment`/`FeeAssignment`, `@@unique([tenantId, offeringId, id])` on LMS parents). | **Minor write ergonomics caveat**: Prisma relation `connect` requires compound selector keys or explicit scalar FK field assignment (`tenantId`, `studentId`, `academicYearId`, `termId`). Zero security loss; eliminates cross-parent mismatch within a tenant. |
| **Nullable Composite FKs (`MATCH SIMPLE`) + Independent Parent FKs & Pairing `CHECK`s** | **Partial** (PSL supports optional scalar `@relation`, **not** `CHECK`s) | Whenever a child FK is nullable while its parent FK may be non-null (`course_offerings`/`student_enrollments` `year->term`, `student_enrollments` `class->section`, `fee_assignments`/`payments`/`assessment_results` `student->enrollment`), declare **BOTH** an independent parent FK (`(tenant_id, academic_year_id)`, `(tenant_id, academic_class_id)`, `(tenant_id, student_id)`) **AND** the compound child FK (`onDelete: Restrict`), plus companion SQL **`CHECK` constraints** (`CHECK (term_id IS NULL OR academic_year_id IS NOT NULL)`) when parent itself is nullable! | Because `MATCH SIMPLE` skips the compound FK whenever child is `NULL`, `CHECK` alone does **not** prove `parent_id` exists; adding the independent parent FK closes that gap completely while preserving optional year/term on `SKILL_BASED`/`STANDALONE` (Decision F). |
| **`ENABLE` / `FORCE ROW LEVEL SECURITY` & `CREATE POLICY`** | **No** | Custom SQL inside each Prisma migration (`--create-only`) + automated verification script in CI (`pg_class.relrowsecurity` & `relforcerowsecurity`). On dual-mode `support_tickets`, Policy 2 checks **`CURRENT_USER = 'edu_support_rpc_owner'`** inside `SECURITY DEFINER`, never client-set GUCs. | Zero Prisma client friction when school queries run inside `edu_school_runtime` `$transaction` + `set_config` and platform queries run via separate `edu_platform_service` pool. |
| **Narrowly Scoped `SECURITY DEFINER` RPCs (`platform_rpc.*`)** | **No** | Authored in migration SQL owned by `NOLOGIN` `edu_support_rpc_owner` with `SET search_path = pg_catalog`, explicit schema qualification, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO edu_platform_service`, static SQL only, and atomic `platform_audit_logs` writes. Invoked strictly via typed wrapper `$queryRaw` in Platform Support service. | `edu_school_runtime` cannot call `platform_rpc.*`; Prisma schema never exposes raw cross-tenant table queries. |
| **Partial Unique Indexes (`WHERE status = 'ACTIVE'`)** | **No** | Create directly in companion migration SQL (`CREATE UNIQUE INDEX uq_offering_instructor_active ON offering_instructors (tenant_id, offering_id, teacher_id) WHERE status = 'ACTIVE'`). | Prisma Client treats uniqueness transparently; violation surfaces as Prisma error `P2002` (unique constraint failed), mapped cleanly to HTTP `409 Conflict`. |
| **`EXCLUDE USING gist` (Sibling `academic_terms` non-overlap)** | **No** | Require **PostgreSQL 10+** (`btree_gist` provides `gist_uuid_ops`), enable `CREATE EXTENSION IF NOT EXISTS btree_gist;`, enforce `CHECK (start_date < end_date)` and **`EXCLUDE USING gist (tenant_id WITH =, academic_year_id WITH =, daterange(start_date, end_date, '[]') WITH &&)`** (inclusive `'[]'` matching `doDateRangesOverlap`!). | Scoped strictly per `(tenant_id, academic_year_id)` so different years/schools never collide; violation raises SQLSTATE `23P01` (`exclusion_violation`) -> HTTP `409 Conflict`. Parent-year bounds & lifecycle rules remain enforced transactionally in backend! |
| **`CHECK` Constraints & Immutability Triggers** | **No** | Hand-authored in migration SQL: nullable FK pairing checks, enrollment track exclusivity, `amount_minor > 0`, `currency ~ '^[A-Z]{3}$'`, `results_published` latch, and `BEFORE UPDATE` immutability trigger on `payments` locking monetary/submission terms at insert and locking `VERIFIED` rows permanently *(locking `REJECTED` terminally vs. controlled `payment_submission_revisions` follows approved `PROD-09` outcome)*. | Violation raises SQLSTATE `23514` (`check_violation`) or trigger exception (`P0001`/`409`) if service guards are ever bypassed. |
| **Role-Level Immutability (`REVOKE UPDATE, DELETE`)** | **No** | Granted/revoked against **`edu_school_runtime`** and **`edu_platform_service`** in bootstrap/migration SQL on all Class 1 append-only tables (`platform_audit_logs`, `payment_verifications`, `assessment_grade_revisions`, `announcement_revisions`, `enrollment_section_transfers`, future `school_audit_logs`). | Prevents `.update()` / `.delete()` tampering even under application bugs. |
| **PostgreSQL `BIGINT` (`total_amount_minor`, `amount_minor`)** | **Yes** (`BigInt` in PSL) | Maps `BIGINT` -> JS `bigint` cleanly in Prisma. | Requires explicit conversion boundary (`bigintToSafeNumber` or explicit decimal-string strategy — see §5) before JSON serialization! |
| **PostgreSQL `JSONB` (`school_websites`, `audit metadata`)** | **Yes** (`Json` in PSL) | Strict Zod/service validation & secret-key stripping before persistence and after retrieval. | Avoid storing relational IDs inside `JSONB` that require FK/RLS joins; use `JSONB` strictly for self-contained CMS blocks and audit snapshots. |
| **PgBouncer Transaction Pooling (`?pgbouncer=true`)** | **Yes** | Use transaction-local `set_config('app.current_tenant_id', $1, true)` strictly inside `prisma.$transaction`. | Note: `?pgbouncer=true` disables prepared statement caching if PgBouncer is in transaction mode (`<=1.21` without protocol support); safe and compatible with `set_config`. |

---

## 3. Canonical Prisma Composite FK & Self-Containment Pattern

Example illustrating how Prisma models the Tenant-Aware Composite FK pattern without sacrificing clean UUID APIs:

```prisma
// Conceptual PSL illustration (NOT a schema file; implementation deferred to Step 8.6D+)
model Student {
  id        String   @id @default(uuid()) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  // ...

  user         User             @relation(fields: [tenantId, id], references: [tenantId, id], onDelete: Restrict)
  enrollments  StudentEnrollment[]
  feeAssignments FeeAssignment[]

  @@unique([tenantId, id], map: "uq_students_tenant_id")
  @@map("students")
}

model FeeAssignment {
  id               String   @id @default(uuid()) @db.Uuid
  tenantId         String   @map("tenant_id") @db.Uuid
  studentId        String   @map("student_id") @db.Uuid
  enrollmentId     String?  @map("enrollment_id") @db.Uuid
  totalAmountMinor BigInt   @map("total_amount_minor")
  currency         String   @db.Char(3)

  student    Student            @relation(fields: [tenantId, studentId], references: [tenantId, id], onDelete: Restrict)
  enrollment StudentEnrollment? @relation(fields: [tenantId, studentId, enrollmentId], references: [tenantId, studentId, id], onDelete: Restrict)

  @@unique([tenantId, id], map: "uq_fee_assignments_tenant_id")
  @@unique([tenantId, studentId, id], map: "uq_fee_assignments_tenant_student_id")
  @@map("fee_assignments")
}
```

### Prisma Relation Ergonomics Warning
When writing with `FeeAssignment` or `StudentEnrollment` in Prisma TypeScript:
- Because multiple relations share scalar fields (`tenantId`, `studentId`, `academicYearId`, `academicClassId`), Prisma disables implicit nested `.create` on overlapping scalar FKs unless using unchecked scalar field assignment (`data: { tenantId, studentId, enrollmentId, ... }`) OR full compound `connect` keys.
- Notice also for nullable `MATCH SIMPLE` hierarchical FKs (`(tenantId, academicYearId, termId)` on `StudentEnrollment` / `CourseOffering` / `SchoolSetting`, `(tenantId, academicClassId, sectionId)` on `StudentEnrollment`, and `(tenantId, studentId, enrollmentId)` on `AssessmentResult` / `FeeAssignment` / `Payment`): **BOTH** an independent parent FK (`(tenantId, academicYearId)`, `(tenantId, academicClassId)`, `(tenantId, studentId)`) **AND** companion SQL `CHECK`s in `migration.sql` (`term_id IS NULL OR academic_year_id IS NOT NULL`) are required — `CHECK` alone does not verify that `academicYearId` exists when `termId` is `null` because `MATCH SIMPLE` skips the compound FK whenever any column is `NULL`!
- **Standardize Backend Convention**: Prefer **explicit scalar foreign key assignment inside validated DTO -> DB mappers** combined with explicit pre-checks inside `$transaction`. Do NOT rely on deep nested Prisma `.create` trees across composite tenant FKs.

---

## 4. Two-Layer Migration & Drift Detection Strategy

### 4.1 Migration Workflow Rules
1. Never run `prisma db push` in staging or production — `prisma db push` silently ignores or can overwrite custom SQL constraints (`CREATE POLICY`, `FORCE ROW LEVEL SECURITY`, `EXCLUDE`, partial indexes, triggers, privilege grants).
2. Always author schema changes via **customizable migration folders**:
   - Step A: Update `backend/prisma/schema.prisma`.
   - Step B: Run `npx prisma migrate dev --create-only --name <descriptive_change>` to generate `migration.sql` without executing yet.
   - Step C: Append mandatory PostgreSQL-native DDL directly at the bottom of that `migration.sql`:
     - `CREATE EXTENSION IF NOT EXISTS btree_gist;` (initial baseline migration)
     - `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` & `ALTER TABLE ... FORCE ROW LEVEL SECURITY;`
     - `CREATE POLICY ...` (strict `app.current_tenant_id` policy on Tier 3 tables; dual `CURRENT_USER = 'edu_support_rpc_owner'` + tenant policy on `support_tickets*`)
     - `CHECK` constraints (`term_id IS NULL OR academic_year_id IS NOT NULL`, `section_id IS NULL OR academic_class_id IS NOT NULL`, track exclusivity, `start_date < end_date`, `amount_minor > 0`), `EXCLUDE USING gist` on `academic_terms`, partial unique indexes, `BEFORE UPDATE` immutability trigger on `payments` (unconditionally locking monetary terms + `VERIFIED`; `REJECTED` behavior aligned to approved `PROD-09` choice), and hardened `platform_rpc.*` `SECURITY DEFINER` definitions
     - Explicit `REVOKE ALL` / `GRANT` privilege matrix for `edu_school_runtime`, `edu_platform_service`, and `edu_support_rpc_owner` (plus `REVOKE UPDATE, DELETE` on Class 1 append-only tables!)
   - Step D: Review generated + custom SQL in PR, then apply cleanly using `npx prisma migrate deploy` under `edu_migrator`.

### 4.2 CI Drift & Security Gate
Because Prisma cannot inspect RLS policies or custom constraints when running `prisma migrate diff`:
1. Every PR affecting `backend/prisma/` MUST pass an automated **RLS & Security Verification Query** against a freshly migrated PostgreSQL test database:
   - Assert **100% of Tier 3 tables** (every table holding `tenant_id` excluding explicitly allowlisted Tier 2 bridged tables `domains`, `primary_admin_invitations`, `school_onboarding_states`, `platform_audit_logs`, `outbox_events`, `background_jobs`; note `support_tickets` and `support_ticket_messages` MUST ALSO have `relrowsecurity = true` and `relforcerowsecurity = true`!) have active RLS+FORCE enabled and policy checking `app.current_tenant_id`.
   - Assert **`pg_roles`**: `edu_school_runtime`, `edu_platform_service`, and `edu_support_rpc_owner` all have `rolsuper = false` and `rolbypassrls = false`.
   - Assert **Role Privilege Isolation**: `edu_school_runtime` holds ZERO grants on Tier 1 `platform_*` tables or `platform_rpc.*`; `edu_platform_service` holds ZERO direct grants on `students`, `student_enrollments`, `assessment_results`, `assignment_submissions`, `attendance_records`, `fee_assignments`, `payments`, or `payment_receipts`; and neither holds `UPDATE`/`DELETE` on Class 1 append-only tables.
   - Assert **`pg_proc` `SECURITY DEFINER` Hardening**: Every `prosecdef = true` function in `platform_rpc` is owned by `edu_support_rpc_owner`, declares `search_path=pg_catalog`, has `PUBLIC` execute revoked, and grants `EXECUTE` strictly to `edu_platform_service`.
2. Never run `npx prisma migrate reset` against non-local environments, and ensure `seed/*.ts` uses dedicated test fixtures or strictly `edu_migrator` only where seeding global defaults (never bypassing RLS silently in runtime code).

---

## 5. Transaction Wrapper, Split Role Pools, PgBouncer & `BIGINT` / `JSONB` Runtime Rules

### 5.1 Split Prisma Clients & Tenant Transaction Helper (`backend/src/database/transaction.ts`)
- Maintain strictly **two isolated runtime Prisma client pools** in `backend/src/database/prisma-client.ts`:
  - `schoolPrisma` connected as **`edu_school_runtime`** (`DATABASE_URL`, `NOBYPASSRLS`) for all school routes, public domain checks, and school workers.
  - `platformPrisma` connected as **`edu_platform_service`** (`PLATFORM_DATABASE_URL`, `NOBYPASSRLS`) strictly for authenticated `PLATFORM_ADMIN` routes.
- Every school-scoped request runs inside `withTenantTransaction(tenantId, async (tx) => ...)` on `schoolPrisma`:
  1. Validates `UUID_V4_PATTERN.test(tenantId)`.
  2. Executes `schoolPrisma.$transaction(async (tx) => { ... }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 5000, timeout: 10000 })` — for financial creation/verification, executing the 13-step verification sequence (`database-entity-relationship-design.md` §4.3: non-authoritative target lookup -> `students -> fee_assignments ASC -> payments ASC` `FOR UPDATE` locks -> post-lock re-read/revalidation -> insert verification & update status -> outbox -> commit). Deadlock prevention requires every transaction touching these tables to observe compatible lock order, and `withTenantTransaction` applies bounded retries after full rollback strictly for transient SQLSTATE `40P01` (`deadlock_detected`) and `40001` (`serialization_failure`) — never retrying `409 Conflict` business rejections or pre-`Idempotency-Key` failures.
  3. Runs `await tx.$executeRaw\`SELECT set_config('app.current_tenant_id', ${tenantId}, true)\`;` as its very first statement.
  4. Never retries non-idempotent writes blindly (`Idempotency-Key` enforces replay safety on `POST /finance/payments` and student submissions).
- **Deterministic Total Count & List Execution (`Decision D`)**: Inside `withTenantTransaction`, execute `tx.<model>.findMany(...)` and `tx.<model>.count(...)` inside the **same transaction** with identical `where` filters and deterministic `orderBy: [{ <primarySort>: 'desc' }, { id: 'asc' }]` so `items` and `pagination.total` observe one consistent RLS & snapshot boundary!

### 5.2 PostgreSQL `BIGINT` -> TypeScript/JSON Handling (`Decision B`)
Prisma returns PostgreSQL `BIGINT` columns (`fee_assignments.total_amount_minor`, `payments.amount_minor`, `SUM(amount_minor)`) as JavaScript `bigint` primitives:
1. Standard `JSON.stringify` throws `TypeError` on raw `bigint`. Do **NOT** monkey-patch global `BigInt.prototype.toJSON` blindly without bounds checking!
2. Define an explicit central monetary serializer (`backend/src/modules/finance/` shared utility):
   - Verify `typeof value === 'bigint'`.
   - For current v1 API compatibility (`totalAmountMinor: number`, `amountMinor: number`, `FINANCE_LIMITS.AMOUNT_MAX = 10_000_000` -> `10^9` minor units): assert `value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER)` (`9_007_199_254_740_991n`) and explicitly convert `Number(value)` — throwing an internal `500` integrity exception if a corrupted or out-of-range value ever approaches `MAX_SAFE_INTEGER` (preventing silent IEEE-754 rounding!).
   - Document forward compatibility: if future multi-currency expansion requires minor-unit balances exceeding `2^53 - 1`, endpoints must transition to canonical decimal integer-string serialization (`value.toString()`, e.g., `"9007199254740992"`) across frontend/backend DTOs synchronously.

### 5.3 PostgreSQL `JSONB` Rules (`school_websites`, `platform_audit_logs.metadata`, `idempotency_records.response_body`)
1. Always validate inbound JSON payloads against strict TypeScript/Zod allowlists before passing to Prisma (`Json` skips deep structural validation in DB).
2. Strip forbidden keys (`__proto__`, `constructor`, `prototype`) and recursively run forbidden-secret guards (`FORBIDDEN_SECRET_KEYS`) on `platform_audit_logs.metadata` before writing AND before returning from API controllers.
3. Enforce PostgreSQL payload size safety (either application-level byte limits or `CHECK (pg_column_size(metadata) <= 65536)`) to protect database WAL/TOAST performance.
