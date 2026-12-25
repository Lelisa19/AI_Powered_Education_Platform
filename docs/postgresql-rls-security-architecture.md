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
- **Approved Decisions Incorporated**: Decision E (Server-derived tenant identity, same-origin reverse proxy per `ARCH-05`, `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`, transaction-scoped `set_config(..., true)`, non-`BYPASSRLS` roles `edu_school_runtime`, `edu_platform_service`, `edu_worker_runtime`, `NOLOGIN` `edu_support_rpc_owner`, strictly audited `platform_rpc.*` without trusting client-set GUCs), `ARCH-01` (stateful SHA-256 cookie sessions with Tier 3 RLS on `school_auth_sessions`), `ARCH-02`–`ARCH-07`, and `PROD-01`–`PROD-09`.
- **Unresolved / Deferred Scope**: Only Release 2 AI embedding model & vector dimension selection (`ARCH-07` per approved `PROD-08`; zero AI tables or functions in Release 1).
- **Revision Status**: Step 8.6D Stage 1.3.1.3 Verified Specification (`2026-12-25`). Completed Step 8.6C decisions (`PROD-01`–`PROD-09`, `ARCH-01`–`ARCH-07`) and Stage 1.2–1.3.1.3 Prisma `7.10.1` schema (`backend/prisma/schema.prisma`, `55` Release 1 models), toolchain/config, generated client capability, and schema/TS checks; Stage 2 SQL migrations, PostgreSQL bootstrap, roles/grants, RLS policies, DB constraints/triggers, `SECURITY DEFINER` RPCs, and Express backend services remain unimplemented.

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

### 2.3 Nullable Composite FK Defense, Auth/Media Coverage & Immutable Audit Privileges
- All Tier 3 tables — explicitly including `school_auth_sessions` (`ARCH-01`), `school_media_assets` (`ARCH-03`), and `attendance_revisions` (`PROD-04`) — enforce `tenant_id UUID NOT NULL` + `UNIQUE (tenant_id, id)` + `ENABLE`/`FORCE ROW LEVEL SECURITY`, pairing **independent required/parent FKs** (`(tenant_id, student_id)`, `(tenant_id, academic_year_id)`, `(tenant_id, academic_class_id)`) with hierarchical compound child FKs and explicit `CHECK` rules on nullable optional columns so `MATCH SIMPLE` cannot skip parent validation (documented in [database-entity-relationship-design.md](./database-entity-relationship-design.md) Section 1.2 & Section 1.4).
- Dual-mode Tier 2 tables (`support_tickets`, `support_ticket_messages`, and **`school_onboarding_states` per `ARCH-06`**) ALSO enforce `ENABLE`/`FORCE ROW LEVEL SECURITY` with explicit `AS PERMISSIVE` tenant and role policies so `edu_school_runtime` can never read or mutate cross-tenant state.
- Append-only Class 1 tables (`platform_audit_logs`, `payment_verifications`, `assessment_grade_revisions`, `attendance_revisions`, `announcement_revisions`, `enrollment_section_transfers`, plus future `school_audit_logs`) combine tenant RLS with `REVOKE UPDATE, DELETE` at the PostgreSQL role layer.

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
HTTP Request (School Domain via Same-Origin Reverse Proxy / Vite Dev Proxy - ARCH-05)
  -> 1. Domain Resolution Middleware: extracts Host / trusted edge X-Forwarded-Host behind strict proxy IP/CIDR allowlist (NEVER trust proxy = true; X-Requested-Tenant-Domain is untrusted hint only); verifies `domains` row is VERIFIED + ACTIVE (`edu_school_runtime` read-only lookup)
  -> 2. Auth & CSRF Middleware (ARCH-01): validates CSRF token & Origin; extracts host-only `HttpOnly; Secure; SameSite=Lax` session cookie -> hashes token (SHA-256)
  -> 3. Tenant-Scoped Session Validation (`school_auth_sessions` under Tier 3 RLS): enters `withTenantTransaction(resolvedTenantId)` AFTER trusted domain check to verify session token_hash is unrevoked, unexpired, active user holds `accountType === 'SCHOOL'`, and `session.tenantId === resolvedTenantId`
  -> 4. Authorization Middleware: verifies exact PERMISSIONS.* key & active staff/student status
  -> 5. Service executes inside `edu_school_runtime` prisma.$transaction(async (tx) => {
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

Using a **single shared database role** across School HTTP handlers, Platform Admin operations, and asynchronous polling workers creates an inherent privilege boundary flaw: any school-side SQL bug or compromised handler could tamper with cross-tenant onboarding/outbox tables or invoke Platform Admin functions unless PostgreSQL itself isolates connection privileges. We enforce strict **connection-role isolation** across all runtime processes with `NOBYPASSRLS` everywhere:

| Database Role | Privileges & Flags | Intended Usage | Allowed in Express / Worker Runtime? |
| :--- | :--- | :--- | :--- |
| **`postgres` / Managed Superuser** | `SUPERUSER` | Emergency DBA / one-time cluster role & extension bootstrap (`ARCH-02`) only | **NEVER** |
| **`edu_migrator`** | Schema/table owner, DDL privileges (`CREATE`, `ALTER`), `NOBYPASSRLS` | Prisma migrations & custom SQL RLS/constraint/trigger migrations in local dev/CI & ephemeral pre-deploy job (`ARCH-02`) | **NEVER** |
| **`edu_school_runtime`** *(Primary School HTTP Pool)* | `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`; `SELECT, INSERT, UPDATE, DELETE` on Tier 3 operational tables (including `school_auth_sessions` & `school_media_assets`, all under `FORCE ROW LEVEL SECURITY`), read-only `domains` lookup, RLS-scoped `support_tickets` (`tenant_id = current_tenant_id`), RLS-scoped `school_onboarding_states` updates (`tenant_id = current_tenant_id` per `ARCH-06`), and **`INSERT`-only on `outbox_events`** (HTTP runtime CANNOT `SELECT`/`UPDATE` cross-tenant `outbox_events` per `ARCH-04`!). **Zero grants on `platform_*` or `platform_rpc.*`.** | School portal HTTP routes (`SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT`, public school routes) | **YES** (School `DATABASE_URL` HTTP pool) |
| **`edu_worker_runtime`** *(Outbox & Async Worker Role — `ARCH-04`)* | `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`; `SELECT/UPDATE` (`FOR UPDATE SKIP LOCKED` claim & status update) strictly on school-scoped `outbox_events` (`WHERE tenant_id IS NOT NULL`) + read-only `tenants (id, status)`, plus scoped `INSERT/SELECT/UPDATE/DELETE` on Tier 3 operational entities **strictly inside `withTenantTransaction(event.tenantId)` under active `FORCE ROW LEVEL SECURITY`** (or via narrow claim RPC returning IDs only). **Zero grants on `platform_admins*` or `platform_rpc.*`.** | Dedicated asynchronous `outbox_events` worker & 24h orphaned-media sweep process (`ARCH-03` / `ARCH-04`) | **YES** (Dedicated Worker Pool ONLY) |
| **`edu_platform_service`** *(Platform Pool)* | `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`; `SELECT, INSERT, UPDATE, DELETE` on Tier 1 control-plane tables (`tenants`, `platform_admins*`, `platform_auth_sessions`, `platform_settings`) & Tier 2 (`domains`, `primary_admin_invitations`, `school_onboarding_states` via dual RLS policy, `platform_audit_logs` [insert/select only], `outbox_events` [`tenant_id IS NULL` platform events]); `EXECUTE` on narrow `platform_rpc.*` support functions. **Zero direct grants on `users`, `students`, student enrollments, grades, submissions, attendance, payments, or receipts** (`withTargetTenantTransaction` onboarding scaffold limited strictly to non-PII `school_profiles`/`school_settings`/`school_websites`!). | Dedicated authenticated `PLATFORM_ADMIN` routes & platform global workers | **YES** (Separate `PLATFORM_DATABASE_URL` pool) |
| **`edu_support_rpc_owner`** | `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`; owns `platform_rpc` schema functions (`SECURITY DEFINER`) strictly on `public.support_tickets`, `public.support_ticket_messages`, minimal `public.tenants(id, name, slug)`, `public.platform_admins`, `public.platform_auth_sessions` (read-only hash check), and `public.platform_audit_logs` (`INSERT` only). | Internal owner of `SECURITY DEFINER` support functions ONLY (`NOLOGIN`) | **NEVER** (Cannot log in directly) |

> **Critical Immutability Privilege Defense**: On all Class 1 append-only tables (`platform_audit_logs`, `payment_verifications`, `assessment_grade_revisions`, **`attendance_revisions`**, `announcement_revisions`, `enrollment_section_transfers`, plus future `school_audit_logs`), execute `REVOKE UPDATE, DELETE, TRUNCATE` from **`edu_school_runtime`**, **`edu_worker_runtime`**, and **`edu_platform_service`** at the PostgreSQL engine level so even a compromised API handler cannot alter or erase historical records. On `payments`, combine `REVOKE DELETE, TRUNCATE` with a `BEFORE UPDATE` immutability trigger locking monetary submission facts unconditionally on insert and locking all fields once settled (`VERIFIED` or `REJECTED`, aligned with approved `PROD-09` Option 1 baseline).

---

## 6. Platform Admin Cross-Tenant Security Architecture (Correction A — Zero Client-GUC Trust)

### 6.1 Why Custom GUCs (`app.platform_actor_id`) Cannot Prove Identity or Authorization
In PostgreSQL, **any database session** can execute `SELECT set_config('app.platform_actor_id', '<arbitrary-uuid>', true)`. A custom setting is merely session-scoped memory controlled by the database client — **NOT** an authenticated PostgreSQL credential.
- Checking `current_setting('app.platform_actor_id', true)` inside an RLS policy or `SECURITY DEFINER` function provides **zero independent database security**: if `edu_school_runtime` shared the same pool or held `EXECUTE` on a `SECURITY DEFINER` function gated only on `app.platform_actor_id`, a SQL injection or bug in any school request could forge that GUC and cross tenant boundaries.
- **Architectural Rule**: Client-set custom GUCs (`app.platform_actor_id`) MUST NEVER be used as identity or cross-tenant authorization proof in RLS policies or `SECURITY DEFINER` functions.

### 6.2 Option Evaluation for Cross-Tenant Platform Operations

| Architecture Option | How It Works | Verdict |
| :--- | :--- | :--- |
| **Option 1 — Keep Global Control Plane Outside Tier 3 Operational Data** | Place Tier 1 entities (`tenants`, `platform_admins*`, `platform_auth_sessions`, `platform_settings`) and Tier 2 (`domains`, `platform_audit_logs`, `primary_admin_invitations`) under dedicated **`edu_platform_service`** (`NOBYPASSRLS`) behind verified `PLATFORM_ADMIN` HTTP + DB session auth, while putting **`school_onboarding_states`** under **dual-policy `ENABLE + FORCE ROW LEVEL SECURITY`** (`CURRENT_USER = 'edu_platform_service'` OR `tenant_id = current_tenant_id`). | **ADOPTED (`ARCH-06`)** for Domains 1, 2, 16. Zero cross-tenant exposure on `school_onboarding_states` from `edu_school_runtime`, and zero `edu_platform_service` grants on `users`, `students`, grades, submissions, payments, or receipts! |
| **Option 2 — Narrowly Scoped `SECURITY DEFINER` Functions With Trustworthy DB Role Authorization** | Keep `support_tickets` & `support_ticket_messages` under `FORCE ROW LEVEL SECURITY` (`tenant_id = current_tenant_id` for future school use) and expose ONLY operation-specific functions in `platform_rpc.*` owned by non-login **`edu_support_rpc_owner`**, whose `EXECUTE` is granted **strictly to `edu_platform_service`** (`REVOKE ALL FROM PUBLIC`, zero grant to `edu_school_runtime` or `edu_worker_runtime`). RLS checks PostgreSQL-authenticated **`CURRENT_USER = 'edu_support_rpc_owner'`**, NOT any GUC! | **ADOPTED STRICTLY (`ARCH-06`)** for `support_tickets` / `support_ticket_messages` dual-plane access (`GET /platform/support/tickets*`, `POST .../messages`, `PATCH .../status|priority|assignment`). |
| **Option 3 — Separate Non-`BYPASSRLS` Role Pools + Targeted Single-Tenant `set_config`** | Maintain `edu_school_runtime` (`NOBYPASSRLS`), `edu_platform_service` (`NOBYPASSRLS`), and `edu_worker_runtime` (`NOBYPASSRLS`) on isolated pools. When Platform Onboarding activates/scaffolds ONE school's non-PII starter rows (`school_profiles`, `school_settings`, `school_websites`), open `withTargetTenantTransaction(targetTenantId)` setting `set_config('app.current_tenant_id', targetTenantId, true)` under active RLS (`users` primary admin account created on school runtime when accepting `PrimaryAdminInvitation`). | **ADOPTED (`ARCH-06`)** alongside Options 1 & 2. Preserves `NOBYPASSRLS` across 100% of runtime DB roles with zero unnecessary `users` grants on `edu_platform_service`! |

### 6.3 Authoritative Policies on Dual-Mode Tier 2 Tables (`support_tickets*` & `school_onboarding_states`)
Instead of `BYPASSRLS` or untrusted GUCs, PostgreSQL enforces dual access strictly via **`CURRENT_USER`** or transactional `app.current_tenant_id`:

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

-- School Onboarding States (`ARCH-06`): protects cross-tenant onboarding projection from school runtime bugs!
ALTER TABLE public.school_onboarding_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_onboarding_states FORCE ROW LEVEL SECURITY;

CREATE POLICY school_onboarding_tenant_policy ON public.school_onboarding_states
    AS PERMISSIVE
    USING (
        CURRENT_USER = 'edu_platform_service'
        OR (
            NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
            AND tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
        )
    )
    WITH CHECK (
        CURRENT_USER = 'edu_platform_service'
        OR (
            NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL
            AND tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
        )
    );
```

### 6.4 Mandatory Hardening Specification for Every `SECURITY DEFINER` Function
Every function placed in schema `platform_rpc` (e.g., `platform_rpc.list_support_tickets`, `platform_rpc.get_support_ticket_detail`, `platform_rpc.post_platform_support_reply`, `platform_rpc.transition_support_ticket_status`, `platform_rpc.assign_support_ticket`) MUST satisfy all 14 controls:

| Control | Mandatory Specification |
| :--- | :--- |
| **1. Dedicated Function Owner** | Owned by dedicated **`NOLOGIN`** role `edu_support_rpc_owner` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) — **never** `postgres` superuser and never `edu_migrator` or runtime roles. |
| **2. Owner Privileges & RLS Implications** | `edu_support_rpc_owner` has `NOBYPASSRLS` and holds `SELECT/INSERT/UPDATE` privileges **exclusively** on `public.support_tickets`, `public.support_ticket_messages`, `public.tenants (id, name, slug)`, `public.platform_admins`, `public.platform_admin_restricted_permissions`, `public.platform_auth_sessions` (`SELECT` hash verification per `ARCH-01`), and `INSERT` on `public.platform_audit_logs`. It has **ZERO table grants** on `users`, `students`, `student_enrollments`, `assessment_results`, `assignment_submissions`, `attendance_records`, `fee_assignments`, `payments`, or `payment_receipts`! Even a bug inside `edu_support_rpc_owner` functions cannot read student or financial rows. |
| **3. Fixed Secure `search_path`** | Every `CREATE FUNCTION` header declares `SECURITY DEFINER SET search_path = pg_catalog` (preventing search-path object shadowing / trojan operator attacks). |
| **4. Explicit Schema-Qualified References** | Inside function bodies, all table, type, and helper calls are explicitly schema-qualified (`public.support_tickets`, `public.support_ticket_messages`, `public.platform_admins`, `pg_catalog.now()`, `pg_catalog.upper(...)`). |
| **5. Restricted `EXECUTE` Grants** | `GRANT USAGE ON SCHEMA platform_rpc TO edu_platform_service;` and `GRANT EXECUTE ON FUNCTION platform_rpc.<specific_fn>(...) TO edu_platform_service;` ONLY. **`edu_school_runtime` holds zero schema/execute grants.** |
| **6. `PUBLIC EXECUTE` Revocation** | Execute `REVOKE ALL ON SCHEMA platform_rpc FROM PUBLIC; REVOKE ALL ON FUNCTION platform_rpc.<specific_fn>(...) FROM PUBLIC;` (note PostgreSQL grants `EXECUTE` on new functions to `PUBLIC` by default unless explicitly revoked!). Also `ALTER DEFAULT PRIVILEGES IN SCHEMA platform_rpc REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;`. |
| **7. Strict Input Validation** | Validate and clamp all parameters at entry: `p_limit BETWEEN 1 AND 100`, `p_offset >= 0`, trimmed non-empty text bounds (`p_body` `1..4000` chars), enumerated status/priority allowlists, valid UUID arguments. |
| **8. No Unsafe Dynamic SQL** | Strictly static parameterized PL/pgSQL (`EXECUTE format(...)` forbidden). Deterministic sorting uses whitelisted `CASE` / explicit branches with mandatory `, t.id ASC` tie-breaker. |
| **9. Operation-Specific Authorization** | One narrow function per operation — **never** a generic `query_table(text)` / `run_cross_tenant_sql(text)` helper! Each function verifies `p_actor_admin_id` is `ACTIVE` in `public.platform_admins` AND holds `'platform.support.manage'` (i.e., `is_super_admin = true` OR `NOT EXISTS` matching row in `public.platform_admin_restricted_permissions`). Assignment RPC additionally verifies target `p_assignee_id` is an active support-eligible `PLATFORM_ADMIN`. |
| **10. Trusted Actor Verification & Express Boundary** | Under approved `ARCH-01`, `platform_rpc.*` validates both `p_actor_admin_id` (`ACTIVE` in `public.platform_admins`) **and** the caller's SHA-256 session token hash against `public.platform_auth_sessions` (`revoked_at IS NULL AND expires_at > now()`), reducing Express spoofing reliance while still never trusting client-set custom GUCs! |
| **11. Tenant Scope Validation** | Any optional `p_tenant_id` filter validates existence in `public.tenants(id)`. Ticket queries never join school PII tables, returning only safe ticket/school summary columns. |
| **12. Mandatory Audit Logging** | Mutation RPCs (`post_platform_support_reply`, `transition_support_ticket_status`, `update_support_ticket_priority`, `assign_support_ticket`) atomically insert into `public.platform_audit_logs` inside the same database function transaction (`p_request_id` included); audit failure rolls back the ticket mutation. |
| **13. Protection Against Direct Invocation** | `edu_school_runtime` cannot execute `platform_rpc.*` nor `SET ROLE edu_support_rpc_owner`. Only the isolated `edu_platform_service` pool holds `EXECUTE`, and direct `SELECT` on `support_tickets` without `app.current_tenant_id` fails closed even for `edu_platform_service`. |
| **14. Bounded Data Access Guarantee** | Function return types use explicit narrow `RETURNS TABLE (...)` projections excluding password hashes, internal DB keys, or unrelated tenant operational data. |

### 6.5 Explicit Remaining Trusted-Service Boundary (`ARCH-01` + `ARCH-06`)
Even with separate pools (`edu_platform_service` vs `edu_school_runtime` vs `edu_worker_runtime`), PostgreSQL authenticates **application database roles** — not end-user browser sockets directly:
- **PostgreSQL Enforces**: No school HTTP endpoint (`edu_school_runtime`) can read Tier 1 platform tables, call `platform_rpc.*`, read cross-tenant `outbox_events`, or read/write another tenant's `school_onboarding_states`; `edu_platform_service` holds zero `BYPASSRLS` and zero grants on `users`, `students`, `payments`, `assessment_results`, `assignment_submissions`, or `payment_receipts`; and `support_tickets` writes require valid `platform_admins` permission state, active `platform_auth_sessions` session hash verification (`ARCH-01`), and atomic `platform_audit_logs`.
- **Trusted Express Service Boundary**: The `PLATFORM_ADMIN` Express middleware holding `edu_platform_service` is trusted to validate the host-only `HttpOnly` cookie, CSRF token, reverse-proxy `Host`/`X-Forwarded-Host` classification (`ARCH-05`), and pass the authenticated `p_session_token_hash` & `p_actor_admin_id` into queries and `platform_rpc.*` calls — never trusting client-set custom GUCs.

---

## 7. Background Jobs, Consolidated Transactional Outbox & Release 2 AI Retrieval Isolation

### 7.1 Background Workers & Consolidated `outbox_events` (`ARCH-04` Approved)
1. **Atomic Event Emission (No Duplicate `background_jobs` System)**: For Release 1, `background_jobs` is consolidated cleanly into **`outbox_events`**. Domain transactions (Payment Verified, Assignment Published, Enrollment Approved, Onboarding Milestone) insert non-PII routing events into `outbox_events` (`tenant_id` mandatory `NOT NULL` for all school events; `NULL` only for platform-global events; zero sensitive PII or financial secrets in `payload JSONB`) inside the **same DB transaction**. HTTP `edu_school_runtime` holds `INSERT`-only access on `outbox_events` and cannot poll or read cross-tenant outbox rows!
2. **Dedicated Worker Claim & Tenant Restoration (`edu_worker_runtime`)**:
   - School async workers connect using dedicated **`edu_worker_runtime`** (`NOBYPASSRLS`) and poll `WHERE tenant_id IS NOT NULL AND status IN ('PENDING', 'FAILED') AND next_attempt_at <= now()` using **`SELECT ... FOR UPDATE SKIP LOCKED`** (clean `EventBus`/`OutboxProcessor` abstraction supporting future Redis/BullMQ scaling in Phase 2 without changing domain emitters). Platform-global events (`WHERE tenant_id IS NULL`) run strictly under `edu_platform_service`.
   - For every claimed school job (`event.tenant_id IS NOT NULL`), the worker verifies `tenants.status = 'ACTIVE'`, opens a fresh `withTenantTransaction(event.tenantId)`, sets `set_config('app.current_tenant_id', event.tenantId, true)` under active `FORCE ROW LEVEL SECURITY`, and queries authoritative state cleanly before dispatching notifications or executing 24h orphaned-media sweeps (`ARCH-03`).

### 7.2 AI Assistant & `pgvector` Retrieval Isolation (`ARCH-07` & `PROD-08` Approved — Release 2 Scope)
Per approved **`PROD-08`** and **`ARCH-07`**, **zero AI tables or functions are implemented in Release 1**, while hosting-provider `pgvector` support is verified upfront for Release 2 (embedding model & vector dimensions to be finalized in Release 2 design):
1. When introduced in Release 2, every AI table (`ai_knowledge_documents`, `ai_document_chunks`, `ai_conversations`, `ai_messages`) MUST be a **Tier 3 table** carrying `tenant_id UUID NOT NULL`, composite tenant FKs, and `ENABLE` + `FORCE ROW LEVEL SECURITY` in PostgreSQL using **`pgvector`**.
2. **Intra-Tenant ACL Pre-Filtering Prior to Vector Similarity Ranking**: Even inside a single tenant, RLS alone does not distinguish Student from Teacher or Accountant. Every AI chunk MUST carry `source_domain`, nullable `offering_id` -> `course_offerings(tenant_id, id)`, and `required_visibility_scope`. Every similarity query MUST execute inside `withTenantTransaction(session.tenantId)` (`edu_school_runtime`) with `WHERE` ACL predicates (`OfferingInstructor` membership for Teachers, active/completed `StudentEnrollment` + `status = 'PUBLISHED'` for Students) evaluated **prior to top-K similarity ordering (`<=>`)**, never indexing `DRAFT` items, unpublished grades, peer submissions, or financial/receipt data for Student RAG contexts!

---

## 8. Where PostgreSQL RLS Alone Is Insufficient (Mandatory Server-Side Enforcement)

RLS proves **tenant isolation** (`tenant_id`), **NOT user/role authorization or workflow invariants**. Even with airtight PostgreSQL RLS and split DB roles, the Node/Express service layer MUST transactionally enforce:

| Security Control | Why PostgreSQL Tenant RLS Cannot Enforce It | Required Server-Side & DB Check |
| :--- | :--- | :--- |
| **1. Course Offering Membership (`TEACHER`)** | Teacher A and Teacher B belong to the same `tenant_id`. Tenant RLS allows seeing all Tenant rows. | Every Teacher query/mutation verifies an `ACTIVE` `OfferingInstructor` record `(tenant_id, offering_id, actor.id)` + exact `PERMISSIONS.*`. |
| **2. Co-Instructor Shared Edit & Attribution** | Both co-instructors sit inside the same `tenant_id`. | Allow edits by any active `OfferingInstructor` on `offering_id`; stamp `updated_by_teacher_id = actor.id`. |
| **3. Student Account Gate (`PROD-05`), Enrollment Derivation & Self-Scope** | Student A and Student B share `tenant_id`, and `COMPLETED` enrollments stay in DB. | Enforce fresh DB `users.account_status === 'ACTIVE'` on every request (**`SUSPENDED` account denies ALL platform routes AND ALL current & historical student endpoints with `403`, revoking sessions cleanly regardless of `COMPLETED` enrollments**, while authorized school staff keep full permission-gated historical access). When `account_status === 'ACTIVE'`, restrict `student_id = session.user.id` and `ACTIVE`/`COMPLETED` `StudentEnrollment` covering `offering_id`. |
| **4. Historical Read-Only & Attendance Term/Audit Gate (`Decision F` / `PROD-04`)** | Tenant RLS cannot block `POST /submissions` on `COMPLETED` enrollments or gate attendance correction modes. | Service + transaction checks verify `enrollment.status === 'ACTIVE'` and `ACTIVE` period before submissions/publishing/grading; ordinary teacher attendance corrections verify `term.status = 'ACTIVE'` under lock + require `correction_reason` + append `attendance_revisions` atomically (post-completion blocked `409` for teachers, requiring separately contracted exceptional process). |
| **5. Unpublished Content & Grade Redaction** | Tenant RLS filters rows by `tenant_id`, not `DRAFT` or `results_published` for Students. | Student queries filter `status <> 'DRAFT'` (Announcements strictly `'PUBLISHED'`) and return `ownResult = null` when `results_published = false`; omit all teacher attribution & correction notes. |
| **6. Cashier `payments.create` Projection (`Decision C`)** | Tenant RLS allows an Accountant to access Tenant Finance tables if `edu_school_runtime` can query them. | Cashier lookup endpoints (`payments.create` only) query strictly minimal columns (`CashierStudentPaymentContextDTO`) and NEVER join `payment_verifications`, `payment_receipts`, or payment history. |
| **7. Read-Only `SCHOOL_ADMIN` Financial Oversight** | Both `SCHOOL_ADMIN` and `SCHOOL_ACCOUNTANT` share `tenant_id`. | Verify `payments.verify` / `payments.reject` / `payments.create` route permissions (`403` for `SCHOOL_ADMIN`) and keep financial mutations Accountant-only. |
| **8. Multi-Role Staff Permission Isolation** | `UserPermission` rows live in one tenant table. | `PUT /school/teachers/:teacherId/permissions` filters mutations strictly against the `TEACHER_FUNCTIONAL_PERMISSION_GROUPS` allowlist, preserving non-teacher grants. |
| **9. `PLATFORM_ADMIN` Authentication & Negative Restrictions** | `edu_platform_service` authenticates the Express platform boundary, not individual HTTP tokens. | Express middleware validates `PLATFORM_ADMIN` HTTP session + domain classification + `isActive`, and computes effective permissions excluding `platform_admin_restricted_permissions` unless `is_super_admin = true` (re-checked inside `platform_rpc.*` for support RPCs). |
| **10. Receipt Object Storage Isolation** | S3/object storage sits outside PostgreSQL RLS. | Key objects strictly by `<tenantId>/receipts/<paymentId>/<uuid>`, authorize via `payments.read` + DB `(tenant_id, payment_id)` check before issuing <=5-min signed URLs or authenticated byte streams, and never persist or return raw bucket paths to unauthorized clients. |
| **11. Section Capacity Reservation Locking (`PROD-06`)** | Tenant RLS cannot prevent two concurrent transactions in the same school from oversubscribing `academic_sections.capacity`. | Acquire `academic_sections` `SELECT ... FOR UPDATE` (`ORDER BY id ASC` on transfers) inside `withTenantTransaction` before validating `COUNT(PENDING + ACTIVE) <= capacity`, promoting `PENDING -> ACTIVE` on the same row without double-counting, or shrinking capacity. |
