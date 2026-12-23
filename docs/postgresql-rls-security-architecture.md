# PostgreSQL Row-Level Security (RLS) & Database Security Architecture

- **Purpose**: Define the authoritative PostgreSQL Row-Level Security (RLS) architecture, transaction-scoped tenant context injection, database role separation, Platform Admin cross-tenant handling, worker/AI isolation, and mandatory server-side authorization boundaries beyond RLS.
- **Scope**: All Tier 1 (Global Control Plane), Tier 2 (Global/Cross-Tenant Bridged), and Tier 3 (Strictly School Tenant-Owned) tables in PostgreSQL, consumed via Express + Prisma `$transaction` workers and HTTP request handlers.
- **Source Files Inspected**:
  - `docs/authorization-and-rls-contract.md`
  - `docs/shared-api-standards.md`
  - `docs/cross-role-endpoint-contracts.md`
  - `docs/shared-domain-and-dto-contracts.md`
  - `docs/database-domain-architecture.md`, `docs/database-entity-relationship-design.md`
  - Empty backend security/DB stubs: `backend/src/database/{database-health,prisma-client,tenant-context,transaction}.ts`, `backend/src/middleware/{authenticate,authorize,tenant-context,tenant-resolution}.middleware.ts`, `backend/src/security/*.ts`, `backend/src/events/*`
  - Frontend tenant & role contracts: `frontend/src/utils/tenant-identity.ts`, `frontend/src/constants/permissions.ts`, `frontend/src/modules/accountants/services/accountant-service.ts`, `frontend/src/modules/teachers/services/teacher-portal-service.ts`, `frontend/src/modules/student-portal/services/student-portal-service.ts`
- **Approved Decisions Incorporated**: Decision E (Server-derived tenant identity, untrusted `X-Requested-Tenant-Domain` hint, `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`, transaction-scoped `set_config(..., true)`, non-`BYPASSRLS` runtime roles `edu_school_runtime` & `edu_platform_service`, strictly audited scoped Platform Admin operations without trusting client-set GUCs) plus Decisions A, B, C, D, and F authorization boundaries.
- **Unresolved Assumptions**: Final authentication transport (session cookie vs. JWT + refresh rotation) and explicit engineering review of the remaining trusted-service boundary for `edu_platform_service` cross-tenant support/monitoring paths remain tracked in Section 6.5 and [database-architecture-decisions-and-readiness.md](./database-architecture-decisions-and-readiness.md).
- **Revision Status**: Step 8.6C.2 — Final Database Integrity Clarifications Draft (Clarifications A–C Applied; Awaiting Architectural & Product Review; Zero SQL/Schema Written).

---

## 1. Core Security Principle: Fail-Closed Authoritative Isolation

Application-layer `WHERE tenant_id = ?` clauses are treated strictly as **defense-in-depth optimization**, never as the authoritative isolation boundary. If an engineer omits a `tenant_id` filter in any Prisma query, repository method, join, or raw SQL report, PostgreSQL RLS MUST prevent reading or mutating any row belonging to another school tenant.

**Non-negotiable invariants**:
1. Never weaken, disable, or bypass RLS to accommodate ORM query syntax.
2. Never trust client-supplied `tenantId` parameters, request bodies, or unverified `X-Requested-Tenant-Domain` headers as authorization proof.
3. Missing, blank, expired, suspended, or ambiguous tenant context MUST fail closed (zero rows returned on reads; permission denied `42501` / HTTP `400`/`401`/`403` before or at DB write).

---

## 2. Canonical RLS Policy Architecture for Tier 3 Tables

Every strictly tenant-owned school table (all Tier 3 entities in [database-entity-relationship-design.md](./database-entity-relationship-design.md)) MUST enable and force RLS:

```sql
ALTER TABLE <table_name> ENABLE ROW LEVEL SECURITY;
ALTER TABLE <table_name> FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON <table_name>
    AS RESTRICTIVE
    USING (
        NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
        AND tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
    )
    WITH CHECK (
        NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
        AND tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
    );
```

### 2.1 Why Both `ENABLE` AND `FORCE ROW LEVEL SECURITY` Are Mandatory
- `ENABLE ROW LEVEL SECURITY` leaves the **table owner** exempt from RLS checks by default in PostgreSQL. If migrations and runtime connections accidentally share the same role, or a local dev/production connection connects as schema owner, RLS silently becomes a no-op!
- `FORCE ROW LEVEL SECURITY` applies policies even to the **table owner** unless the role explicitly holds superuser or `BYPASSRLS`. Pairing `FORCE ROW LEVEL SECURITY` with a non-superuser, `NOBYPASSRLS` application role gives airtight double protection.

### 2.2 Policy Clause Semantics (`USING` + `WITH CHECK`)
- `USING` governs visibility for `SELECT`, `UPDATE`, and `DELETE` target rows.
- `WITH CHECK` validates inserted rows (`INSERT`) and new row images after updates (`UPDATE`), guaranteeing a query inside Tenant A's transaction cannot insert or move a row to Tenant B's `tenant_id`.
- Notice on `AS PERMISSIVE` vs. `AS RESTRICTIVE`: If only a single `tenant_isolation_policy` exists per table, a single policy enforces tenant isolation cleanly. Wait: remember PostgreSQL RLS semantics — **a table with ONLY `RESTRICTIVE` policies and ZERO `PERMISSIVE` policies denies ALL access by default** (`AND`'d against an empty `OR` set = `false`!). Therefore:
  1. Standard single-policy Tier 3 tables declare `tenant_isolation_policy` as **`AS PERMISSIVE`** (default in `CREATE POLICY`), enforcing strict equality with `app.current_tenant_id`.
  2. Dual-mode bridged tables such as `support_tickets` / `support_ticket_messages` declare explicit **`AS PERMISSIVE`** policies whose conditions are verified strictly against **PostgreSQL-authenticated `CURRENT_USER`** or `app.current_tenant_id` (see Section 6.3), never combining permissive tenant rules with unauthenticated custom GUCs.

### 2.3 Nullable Composite FK Defense & Immutable Audit Privilege Alignment
- All Tier 3 tables enforce `tenant_id UUID NOT NULL` + `UNIQUE (tenant_id, id)`, pairing **independent required/parent FKs** (`(tenant_id, student_id)`, `(tenant_id, academic_year_id)`, `(tenant_id, academic_class_id)`) with hierarchical compound child FKs and explicit `CHECK` rules on nullable optional columns so `MATCH SIMPLE` cannot skip parent validation (documented in [database-entity-relationship-design.md](./database-entity-relationship-design.md) Section 1.2 & Section 1.4).
- Append-only Class 1 tables (`platform_audit_logs`, `payment_verifications`, `assessment_grade_revisions`, `announcement_revisions`, `enrollment_section_transfers`, plus future `school_audit_logs`) combine tenant RLS with `REVOKE UPDATE, DELETE` at the PostgreSQL role layer.

---

## 3. Fail-Closed Behavior on Absent, Blank, or Malformed Tenant Context

Let us trace every failure mode of the expression:

```sql
NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
```

| State of `app.current_tenant_id` | Behavior of `current_setting(..., true)` | Expression Evaluation | Database Query Result |
| :--- | :--- | :--- | :--- |
| **Unset** (new connection or outside tenant TX) | Returns `NULL` (does not throw because `missing_ok = true`) | `NULLIF(NULL, '')` -> `NULL` -> `NULL::uuid` -> `NULL` -> `IS NOT NULL` is `FALSE` | `SELECT`: **0 rows** (`[]`). `INSERT`/`UPDATE`/`DELETE`: fails with `42501: new row violates row-level security policy`. |
| **Reset / Empty string `''`** | Returns `''` | `NULLIF('', '')` -> `NULL` -> `IS NOT NULL` is `FALSE` | Same fail-closed **0 rows** / `42501` denial. |
| **Non-UUID / Malformed text** (e.g. `'invalid-tenant'`) | Returns `'invalid-tenant'` | `NULLIF` returns string -> cast `::uuid` throws SQLSTATE `22P02: invalid input syntax for type uuid` | Transaction aborts immediately and fails closed (0 rows leaked!). Application wrapper ALSO validates UUID regex before invoking `set_config`. |
| **Valid UUID for School B while accessing School A row** | Returns School B UUID | `tenant_id = '<school_b_uuid>'` is `FALSE` on all School A rows | Zero School A rows visible; cross-tenant insert/update rejected with `42501`. |

> **Critical Note on PostgreSQL Query Planner Evaluation**: Even though `IS NOT NULL` appears before `::uuid` in SQL text, PostgreSQL does **not** guarantee short-circuit evaluation of `AND` predicates in all query plans! Because `NULLIF(..., '')` safely returns `NULL` for empty strings and `NULL::uuid` evaluates safely to `NULL` without throwing, valid unset/reset contexts never error; and if someone manually sets corrupted non-UUID text, raising `22P02` still fails closed. Even better: the TypeScript DB helper validates `UUID_REGEX.test(tenantId)` strictly before issuing `set_config`.

---

## 4. Transaction-Scoped Context & Prisma `$transaction` Integration

Because PostgreSQL custom GUCs set at **session scope** (`SET app.current_tenant_id = ...` or `set_config(..., false)`) persist across pooled connections and leak into subsequent HTTP requests, **session-level tenant settings are strictly prohibited**.

### 4.1 Safe Parameterized `set_config(..., true)` Pattern
PostgreSQL's DDL-like `SET LOCAL var = 'val'` statement **cannot accept `$1` bind parameters** in prepared statements, which risks SQL injection if string-interpolated. Instead, `backend/src/database/tenant-context.ts` and `transaction.ts` MUST use PostgreSQL's built-in transactional function:

```sql
SELECT set_config('app.current_tenant_id', $1, true);
```

Setting `is_local = true` (the third argument) binds `app.current_tenant_id` **strictly to the current PostgreSQL transaction block**. On `COMMIT` or `ROLLBACK`, PostgreSQL automatically clears the setting back to empty/unset before the connection returns to Prisma's connection pool or PgBouncer!

### 4.2 Conceptual Execution Flow Inside `withTenantTransaction`
```text
HTTP Request (School Domain)
  -> 1. Domain Resolution Middleware: validates Host against trusted `domains` table (via `edu_school_runtime` read-only `SELECT` on `domains`; Tenant = null on failure)
  -> 2. Auth Middleware: validates session & verifies session.accountType === 'SCHOOL' AND session.tenantId === resolvedTenantId
  -> 3. Authorization Middleware: verifies exact PERMISSIONS.* key & active staff/student status
  -> 4. Service enters `edu_school_runtime` prisma.$transaction(async (tx) => {
         a. Validate tenantId is normalized canonical UUID
         b. Execute parameterized: SELECT set_config('app.current_tenant_id', $1, true)
         c. Run all repository queries/mutations via `tx` ONLY (never root `prisma` client!)
         d. On commit/rollback, PostgreSQL automatically clears `app.current_tenant_id`
     })
```

### 4.3 Preventing Connection Pooling Leaks & Root-Client Bypass
- **Transaction Pooling (PgBouncer / Prisma Pool)**: `set_config(..., true)` MUST run inside an explicit `BEGIN ... COMMIT` transaction (`prisma.$transaction`). Issuing `set_config(..., true)` outside an explicit transaction commits immediately in autocommit mode and vanishes before the next query — leaving RLS context unset (causing fail-closed zero rows).
- **Mandatory ESLint / Architectural Guard**: Repository methods handling Tier 3 tables MUST accept a transaction-bound client (`tx: Prisma.TransactionClient`), never importing the global singleton `prisma` directly in request handlers. Calling a Tier 3 query outside `withTenantTransaction` fails closed via RLS automatically!

---

## 5. Database Role Privileges (Split Least-Privilege Roles, Zero `BYPASSRLS` in Runtime)

Using a **single shared database role** for both School Tenant handlers and Platform Admin operations creates an inherent privilege boundary flaw: any school-side SQL bug or compromised handler could set session GUCs (`app.platform_actor_id`) or invoke Platform Admin functions unless PostgreSQL itself separates connection privileges. We enforce strict **connection-role isolation** alongside `NOBYPASSRLS`:

| Database Role | Privileges & Flags | Intended Usage | Allowed in Express Runtime? |
| :--- | :--- | :--- | :--- |
| **`postgres` / Managed Superuser** | `SUPERUSER` | Emergency DBA / initial cluster bootstrap only | **NEVER** |
| **`edu_migrator`** | Schema/table owner, DDL privileges (`CREATE`, `ALTER`), `NOBYPASSRLS` | Prisma migrations & custom SQL RLS/constraint/trigger migrations in CI/deploy | **NEVER** |
| **`edu_school_runtime`** *(Primary School Pool)* | `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`; `SELECT, INSERT, UPDATE, DELETE` on Tier 3 operational tables (subject to `FORCE ROW LEVEL SECURITY`), read-only `domains` lookup, `INSERT/SELECT` on `outbox_events` / `support_tickets` (within own `tenant_id`). **Zero grants on `platform_admins`, `platform_*`, or `platform_rpc.*`.** | School portal HTTP routes (`SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT`, public school routes) & school outbox workers | **YES** (School `DATABASE_URL` pool) |
| **`edu_platform_service`** *(Platform Pool)* | `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`; `SELECT, INSERT, UPDATE, DELETE` on Tier 1 control-plane tables (`tenants`, `platform_admins*`, `platform_settings`) & Tier 2 (`domains`, `primary_admin_invitations`, `school_onboarding_states`, `platform_audit_logs` [insert/select only]); `EXECUTE` on narrow `platform_rpc.*` support functions. **Zero direct grants on student, academic grade/submission, attendance, payment, or receipt tables** (except narrow `withTargetTenantTransaction` onboarding init via Tier 3 scaffold grants on `school_profiles`/`school_settings`/`school_websites`/`users` where explicitly authorized). | Dedicated authenticated `PLATFORM_ADMIN` routes ONLY | **YES** (Separate `PLATFORM_DATABASE_URL` pool) |
| **`edu_support_rpc_owner`** | `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`; owns `platform_rpc` schema functions (`SECURITY DEFINER`) strictly on `public.support_tickets`, `public.support_ticket_messages`, minimal `public.tenants(id, name, slug)`, `public.platform_admins`, and `public.platform_audit_logs` (`INSERT` only). | Internal owner of `SECURITY DEFINER` support functions ONLY (`NOLOGIN`) | **NEVER** (Cannot log in directly) |

> **Critical Immutability Privilege Defense**: On all Class 1 append-only tables (`platform_audit_logs`, `payment_verifications`, `assessment_grade_revisions`, `announcement_revisions`, `enrollment_section_transfers`, plus future `school_audit_logs`), execute `REVOKE UPDATE, DELETE, TRUNCATE` from **`edu_school_runtime`** and **`edu_platform_service`** at the PostgreSQL engine level so even a compromised API handler cannot alter or erase historical records. On `payments`, combine `REVOKE DELETE, TRUNCATE` with a `BEFORE UPDATE` immutability trigger locking monetary submission facts unconditionally on insert and locking `VERIFIED` rows permanently *(while keeping terminal lock vs. controlled resubmission on `REJECTED` aligned with explicit product approval on `PROD-09`)*.

---

## 6. Platform Admin Cross-Tenant Security Architecture (Correction A — Zero Client-GUC Trust)

### 6.1 Why Custom GUCs (`app.platform_actor_id`) Cannot Prove Identity or Authorization
In PostgreSQL, **any database session** can execute `SELECT set_config('app.platform_actor_id', '<arbitrary-uuid>', true)`. A custom setting is merely session-scoped memory controlled by the database client — **NOT** an authenticated PostgreSQL credential.
- Checking `current_setting('app.platform_actor_id', true)` inside an RLS policy or `SECURITY DEFINER` function provides **zero independent database security**: if `edu_school_runtime` shared the same pool or held `EXECUTE` on a `SECURITY DEFINER` function gated only on `app.platform_actor_id`, a SQL injection or bug in any school request could forge that GUC and cross tenant boundaries.
- **Architectural Rule**: Client-set custom GUCs (`app.platform_actor_id`) MUST NEVER be used as identity or cross-tenant authorization proof in RLS policies or `SECURITY DEFINER` functions.

### 6.2 Option Evaluation for Cross-Tenant Platform Operations

| Architecture Option | How It Works | Verdict |
| :--- | :--- | :--- |
| **Option 1 — Keep Cross-Tenant Aggregation Outside Tenant RLS via Trusted Service Boundary** | Place global control-plane entities (`tenants`, `domains`, `platform_admins`, `platform_settings`, `platform_audit_logs`, `primary_admin_invitations`) and a sanitized non-PII **`school_onboarding_states`** summary table in Tiers 1–2 (no school operational RLS). Query strictly via the separate `edu_platform_service` (`NOBYPASSRLS`) pool behind verified `PLATFORM_ADMIN` HTTP auth. | **ADOPTED** for Domains 1, 2, 16 (Onboarding, Tenants, Domains, Admins, Settings, Audit Logs, Dashboard metrics). Zero cross-tenant access to students, grades, submissions, payments, or receipts exists at DB or service level! |
| **Option 2 — Narrowly Scoped `SECURITY DEFINER` Functions With Trustworthy DB Role Authorization** | Keep `support_tickets` & `support_ticket_messages` under `FORCE ROW LEVEL SECURITY` (`tenant_id = current_tenant_id` for future school use) and expose ONLY operation-specific functions in `platform_rpc.*` owned by non-login **`edu_support_rpc_owner`**, whose `EXECUTE` is granted **strictly to `edu_platform_service`** (`REVOKE ALL FROM PUBLIC`, zero grant to `edu_school_runtime`). RLS checks PostgreSQL-authenticated **`CURRENT_USER = 'edu_support_rpc_owner'`**, NOT any GUC! | **ADOPTED STRICTLY** for `support_tickets` / `support_ticket_messages` dual-plane access (`GET /platform/support/tickets*`, `POST .../messages`, `PATCH .../status|priority|assignment`). |
| **Option 3 — Separate Non-`BYPASSRLS` Role Pools + Targeted Single-Tenant `set_config`** | Maintain `edu_school_runtime` (`NOBYPASSRLS`) and `edu_platform_service` (`NOBYPASSRLS`) on separate pools. When Platform Onboarding activates/scaffolds ONE school (`school_profiles`, `school_settings`, `school_websites`, primary admin user), open a `withTargetTenantTransaction(targetTenantId)` setting `set_config('app.current_tenant_id', targetTenantId, true)` under active RLS. | **ADOPTED** alongside Options 1 & 2. Preserves `NOBYPASSRLS` across 100% of runtime DB roles! |

### 6.3 Authoritative Policy on `support_tickets` & `support_ticket_messages`
Instead of `BYPASSRLS` or untrusted GUCs, PostgreSQL enforces authentication using **`CURRENT_USER`**, which PostgreSQL switches atomically *only* when entering a verified `SECURITY DEFINER` function owned by `edu_support_rpc_owner`:

```sql
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets FORCE ROW LEVEL SECURITY;

-- Policy 1 (School Runtime & Single-Tenant Mode): strictly isolated by transaction app.current_tenant_id
CREATE POLICY support_tickets_tenant_policy ON public.support_tickets
    AS PERMISSIVE
    USING (
        NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
        AND tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
    )
    WITH CHECK (
        NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
        AND tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
    );

-- Policy 2 (Platform Support RPC Only): satisfied ONLY inside SECURITY DEFINER functions owned by NOLOGIN edu_support_rpc_owner
-- Never checks client-set GUCs; edu_school_runtime CANNOT log in as or SET ROLE to edu_support_rpc_owner and has ZERO EXECUTE grants on platform_rpc.*
CREATE POLICY support_tickets_platform_rpc_policy ON public.support_tickets
    AS PERMISSIVE
    USING (CURRENT_USER = 'edu_support_rpc_owner')
    WITH CHECK (CURRENT_USER = 'edu_support_rpc_owner');
```

### 6.4 Mandatory Hardening Specification for Every `SECURITY DEFINER` Function
Every function placed in schema `platform_rpc` (e.g., `platform_rpc.list_support_tickets`, `platform_rpc.get_support_ticket_detail`, `platform_rpc.post_platform_support_reply`, `platform_rpc.transition_support_ticket_status`, `platform_rpc.assign_support_ticket`) MUST satisfy all 14 controls:

| Control | Mandatory Specification |
| :--- | :--- |
| **1. Dedicated Function Owner** | Owned by dedicated **`NOLOGIN`** role `edu_support_rpc_owner` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) — **never** `postgres` superuser and never `edu_migrator` or runtime roles. |
| **2. Owner Privileges & RLS Implications** | `edu_support_rpc_owner` has `NOBYPASSRLS` and holds `SELECT/INSERT/UPDATE` privileges **exclusively** on `public.support_tickets`, `public.support_ticket_messages`, `public.tenants (id, name, slug)`, `public.platform_admins`, `public.platform_admin_restricted_permissions`, and `INSERT` on `public.platform_audit_logs`. It has **ZERO table grants** on `students`, `student_enrollments`, `assessment_results`, `assignment_submissions`, `attendance_records`, `fee_assignments`, `payments`, or `payment_receipts`! Even a bug inside `edu_support_rpc_owner` functions cannot read student or financial rows. |
| **3. Fixed Secure `search_path`** | Every `CREATE FUNCTION` header declares `SECURITY DEFINER SET search_path = pg_catalog` (preventing search-path object shadowing / trojan operator attacks). |
| **4. Explicit Schema-Qualified References** | Inside function bodies, all table, type, and helper calls are explicitly schema-qualified (`public.support_tickets`, `public.support_ticket_messages`, `public.platform_admins`, `pg_catalog.now()`, `pg_catalog.upper(...)`). |
| **5. Restricted `EXECUTE` Grants** | `GRANT USAGE ON SCHEMA platform_rpc TO edu_platform_service;` and `GRANT EXECUTE ON FUNCTION platform_rpc.<specific_fn>(...) TO edu_platform_service;` ONLY. **`edu_school_runtime` holds zero schema/execute grants.** |
| **6. `PUBLIC EXECUTE` Revocation** | Execute `REVOKE ALL ON SCHEMA platform_rpc FROM PUBLIC; REVOKE ALL ON FUNCTION platform_rpc.<specific_fn>(...) FROM PUBLIC;` (note PostgreSQL grants `EXECUTE` on new functions to `PUBLIC` by default unless explicitly revoked!). Also `ALTER DEFAULT PRIVILEGES IN SCHEMA platform_rpc REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;`. |
| **7. Strict Input Validation** | Validate and clamp all parameters at entry: `p_limit BETWEEN 1 AND 100`, `p_offset >= 0`, trimmed non-empty text bounds (`p_body` `1..4000` chars), enumerated status/priority allowlists, valid UUID arguments. |
| **8. No Unsafe Dynamic SQL** | Strictly static parameterized PL/pgSQL (`EXECUTE format(...)` forbidden). Deterministic sorting uses whitelisted `CASE` / explicit branches with mandatory `, t.id ASC` tie-breaker. |
| **9. Operation-Specific Authorization** | One narrow function per operation — **never** a generic `query_table(text)` / `run_cross_tenant_sql(text)` helper! Each function verifies `p_actor_admin_id` is `ACTIVE` in `public.platform_admins` AND holds `'platform.support.manage'` (i.e., `is_super_admin = true` OR `NOT EXISTS` matching row in `public.platform_admin_restricted_permissions`). Assignment RPC additionally verifies target `p_assignee_id` is an active support-eligible `PLATFORM_ADMIN`. |
| **10. Trusted Actor Verification & Honest Security Boundary** | See Section 6.5 below: DB verifies `p_actor_admin_id` (and session token hash if `ARCH-01` uses DB-backed platform sessions) against `public.platform_admins`, while **never pretending a passed UUID or custom GUC proves HTTP caller authentication independently of the Express service**. |
| **11. Tenant Scope Validation** | Any optional `p_tenant_id` filter validates existence in `public.tenants(id)`. Ticket queries never join school PII tables, returning only safe ticket/school summary columns. |
| **12. Mandatory Audit Logging** | Mutation RPCs (`post_platform_support_reply`, `transition_support_ticket_status`, `update_support_ticket_priority`, `assign_support_ticket`) atomically insert into `public.platform_audit_logs` inside the same database function transaction (`p_request_id` included); audit failure rolls back the ticket mutation. |
| **13. Protection Against Direct Invocation** | `edu_school_runtime` cannot execute `platform_rpc.*` nor `SET ROLE edu_support_rpc_owner`. Only the isolated `edu_platform_service` pool holds `EXECUTE`, and direct `SELECT` on `support_tickets` without `app.current_tenant_id` fails closed even for `edu_platform_service`. |
| **14. Bounded Data Access Guarantee** | Function return types use explicit narrow `RETURNS TABLE (...)` projections excluding password hashes, internal DB keys, or unrelated tenant operational data. |

### 6.5 Explicit Remaining Trusted-Service Boundary (Security Assumption)
Even with separate pools (`edu_platform_service` vs `edu_school_runtime`), PostgreSQL authenticates **application database roles** — not end-user HTTP sessions directly:
- **PostgreSQL Enforces**: No school endpoint (`edu_school_runtime`) can read Tier 1 platform tables or call `platform_rpc.*`; no Platform Admin endpoint (`edu_platform_service`) holds `BYPASSRLS` or direct grants on `students`, `payments`, `assessment_results`, `assignment_submissions`, or `payment_receipts`; and `support_tickets` writes require valid `platform_admins` permission state plus atomic `platform_audit_logs`.
- **Trusted Express Service Assumption (Remaining Boundary)**: The `PLATFORM_ADMIN` Express middleware/service tier that holds the `edu_platform_service` connection pool is trusted to authenticate the HTTP caller (cookie/JWT verification + domain `'PLATFORM_ADMIN'` classification + fresh DB admin status check) before passing `p_actor_admin_id` into `edu_platform_service` queries or `platform_rpc.*` calls (if `ARCH-01` chooses DB-stored platform session token hashes, passing the active hashed session token for PostgreSQL verification strengthens `p_actor_admin_id` verification further inside `platform_rpc`). Under no circumstance is a client-set custom GUC (`app.platform_actor_id`) treated as proof of identity.

---

## 7. Background Jobs, Transactional Outbox & Future AI/RAG Retrieval Isolation

### 7.1 Background Workers & `outbox_events`
1. **Atomic Event Emission**: When a domain transaction commits (e.g., Payment Verified, Assignment Published, Enrollment Approved), it writes a row into `outbox_events` inside the **same DB transaction**, recording mandatory `tenant_id` (required `NOT NULL` for all Tier 3 events; `NULL` only for platform-global events) and minimal metadata (`aggregate_type`, `aggregate_id`). Also update `school_onboarding_states` atomically inside the same transaction when onboarding milestones trigger!
2. **Worker Claim & Isolation**:
   - School outbox workers connect via `edu_school_runtime` (`NOBYPASSRLS`) and claim school-scoped `outbox_events` (`WHERE tenant_id IS NOT NULL`) using `FOR UPDATE SKIP LOCKED`.
   - For every school-scoped job (`event.tenant_id IS NOT NULL`), the worker MUST verify `tenant.status = 'ACTIVE'`, open a fresh `withTenantTransaction(event.tenantId)` via `edu_school_runtime`, execute `set_config('app.current_tenant_id', event.tenantId, true)`, and load authoritative state inside RLS before sending emails, notifications, or updating indexes. Platform-global events (`event.tenant_id IS NULL`) run only under the dedicated platform worker (`edu_platform_service`).
   - **Never trust stale PII snapshots inside an outbox payload**: store IDs cleanly (`paymentId`, `studentId`) and query inside the RLS transaction so deleted/revoked/redacted access rules are respected at execution time.

### 7.2 AI Assistant & Vector Retrieval Isolation (`backend/src/modules/ai/*`)
1. Every indexed document/chunk (`ai_knowledge_documents`, `ai_document_chunks`) and chat thread (`ai_conversations`, `ai_messages`) MUST be a **Tier 3 table** carrying `tenant_id UUID NOT NULL`, composite tenant FKs, and `ENABLE` + `FORCE ROW LEVEL SECURITY`.
2. **Intra-Tenant ACL Filtering (Pre-Filter Before Top-K Vector Ranking)**:
   Even within a single school tenant, RLS alone does not distinguish a Student from a Teacher or Accountant. Every AI chunk MUST tag:
   - `source_domain` (`COURSEWORK`, `ANNOUNCEMENT`, `SYLLABUS`, `POLICY`, etc.)
   - `offering_id` (nullable UUID pointing to `(tenant_id, course_offerings.id)`)
   - `required_visibility_scope` (`PUBLIC_SCHOOL`, `STAFF_ONLY`, `OFFERING_INSTRUCTOR_ONLY`, `ENROLLED_STUDENT_PUBLISHED`)
   - Vector/lexical queries MUST execute inside the user's `withTenantTransaction(session.tenantId)` (`edu_school_runtime`) AND inject server-verified `offeringId` membership / active+completed enrollment filter + `status = 'PUBLISHED'` predicates **inside the retrieval query (`WHERE`) prior to similarity ranking** — never post-filtering top-K results after vector retrieval, and never indexing `DRAFT` exams, unpublished grades, or financial/receipt data for Student chat contexts!

---

## 8. Where PostgreSQL RLS Alone Is Insufficient (Mandatory Server-Side Enforcement)

RLS proves **tenant isolation** (`tenant_id`), **NOT user/role authorization or workflow invariants**. Even with airtight PostgreSQL RLS and split DB roles, the Node/Express service layer MUST transactionally enforce:

| Security Control | Why PostgreSQL Tenant RLS Cannot Enforce It | Required Server-Side & DB Check |
| :--- | :--- | :--- |
| **1. Course Offering Membership (`TEACHER`)** | Teacher A and Teacher B belong to the same `tenant_id`. Tenant RLS allows seeing all Tenant rows. | Every Teacher query/mutation verifies an `ACTIVE` `OfferingInstructor` record `(tenant_id, offering_id, actor.id)` + exact `PERMISSIONS.*`. |
| **2. Co-Instructor Shared Edit & Attribution** | Both co-instructors sit inside the same `tenant_id`. | Allow edits by any active `OfferingInstructor` on `offering_id`; stamp `updated_by_teacher_id = actor.id`. |
| **3. Student Enrollment Derivation & Self-Scope** | Student A and Student B share `tenant_id`. | Student endpoints enforce `student_id = session.user.id`, account `status = 'ACTIVE'` (except policy-approved `PENDING_*` dashboard), and own `ACTIVE`/`COMPLETED` `StudentEnrollment` covering `offering_id`. |
| **4. Historical Read-Only Enforcement (`Decision F`)** | Tenant RLS cannot block `POST /submissions` on `COMPLETED` enrollments alone. | Service + transaction checks verify `enrollment.status === 'ACTIVE'` AND period `academic_year/term === 'ACTIVE'` before allowing submissions, publishing, grading, or attendance writes. |
| **5. Unpublished Content & Grade Redaction** | Tenant RLS filters rows by `tenant_id`, not `DRAFT` or `results_published` for Students. | Student queries filter `status <> 'DRAFT'` (Announcements strictly `'PUBLISHED'`) and return `ownResult = null` when `results_published = false`; omit all teacher attribution & correction notes. |
| **6. Cashier `payments.create` Projection (`Decision C`)** | Tenant RLS allows an Accountant to access Tenant Finance tables if `edu_school_runtime` can query them. | Cashier lookup endpoints (`payments.create` only) query strictly minimal columns (`CashierStudentPaymentContextDTO`) and NEVER join `payment_verifications`, `payment_receipts`, or payment history. |
| **7. Read-Only `SCHOOL_ADMIN` Financial Oversight** | Both `SCHOOL_ADMIN` and `SCHOOL_ACCOUNTANT` share `tenant_id`. | Verify `payments.verify` / `payments.reject` / `payments.create` route permissions (`403` for `SCHOOL_ADMIN`) and keep financial mutations Accountant-only. |
| **8. Multi-Role Staff Permission Isolation** | `UserPermission` rows live in one tenant table. | `PUT /school/teachers/:teacherId/permissions` filters mutations strictly against the `TEACHER_FUNCTIONAL_PERMISSION_GROUPS` allowlist, preserving non-teacher grants. |
| **9. `PLATFORM_ADMIN` Authentication & Negative Restrictions** | `edu_platform_service` authenticates the Express platform boundary, not individual HTTP tokens. | Express middleware validates `PLATFORM_ADMIN` HTTP session + domain classification + `isActive`, and computes effective permissions excluding `platform_admin_restricted_permissions` unless `is_super_admin = true` (re-checked inside `platform_rpc.*` for support RPCs). |
| **10. Receipt Object Storage Isolation** | S3/object storage sits outside PostgreSQL RLS. | Key objects strictly by `<tenantId>/receipts/<paymentId>/<uuid>`, authorize via `payments.read` + DB `(tenant_id, payment_id)` check before issuing <=5-min signed URLs or authenticated byte streams, and never persist or return raw bucket paths to unauthorized clients. |
