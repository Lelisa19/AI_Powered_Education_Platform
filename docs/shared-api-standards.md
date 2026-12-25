# Shared API Standards Specification

**Document ID**: `Step-8.6B / Doc-1`  
**Purpose**: Define the authoritative, cross-role REST API protocol, transport, envelope, error, pagination, temporal, monetary, concurrency, idempotency, and file-handling standards for the multi-tenant AI-Powered Educational Management & Learning Platform prior to backend and Prisma implementation.  
**Scope**: All REST API interactions consumed by the React/TypeScript frontend (`PLATFORM_ADMIN`, `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT`, and public unauthenticated school registration/invitation/website routes) and served by the planned Node.js/Express/TypeScript/PostgreSQL/Prisma backend.  
**Revision Status**: Step 8.6D Stage 1.3.1.3 Aligned Specification (`2026-12-25`). Stage 1.3 `backend/prisma/schema.prisma` (`55` models) and Prisma `7.10.1` toolchain/config are authored and verified (`E1`–`E3`, `C1`–`C4`, `ARCH-01`–`ARCH-07`, `PROD-01`–`PROD-09`), while `backend/src/*` runtime implementation stubs (excluding gitignored generated Prisma client), Stage 2 SQL migrations, PostgreSQL bootstrap, roles/grants, RLS policies, DB constraints/triggers, `SECURITY DEFINER` RPCs, and Express backend services remain unimplemented.

---

## 1. Source Files Inspected

- `frontend/src/config/env.ts`
- `frontend/src/config/app-config.ts`
- `frontend/src/services/api/api-client.ts`
- `frontend/src/services/api/api-error.ts`
- `frontend/src/services/api/api-endpoints.ts`
- `frontend/src/services/api/upload-client.ts`
- `frontend/src/services/api/tenant-service.ts`
- `frontend/src/services/auth-service.ts`
- `frontend/src/types/api.types.ts`
- `frontend/src/types/auth.ts`
- `frontend/src/types/tenant.types.ts`
- `frontend/src/types/school.types.ts`
- `frontend/src/constants/permissions.ts`
- `frontend/src/utils/tenant-identity.ts`
- `frontend/src/modules/accountants/schemas/accountant-schema.ts`
- `frontend/src/modules/accountants/services/accountant-service.ts`
- `frontend/src/modules/student-portal/schemas/student-portal-schema.ts`
- `frontend/src/modules/student-portal/services/student-portal-service.ts`
- `frontend/src/modules/teachers/schemas/teacher-portal-schema.ts`
- `frontend/src/modules/teachers/services/teacher-portal-service.ts`
- `README.md`

---

## 2. Approved Decisions & Deferred Release 2 Scope

| Area | Status | Rule Applied in This Document |
| :--- | :--- | :--- |
| **A. Offering Identity** | Approved & Locked | Canonical `offeringId` across LMS coursework, attendance, assessments, announcements, and student courses; `teacherAssignmentId` is instructor-assignment metadata only. |
| **B. Finance Minor Units** | Approved & Locked | Integer minor units (`*Minor`) + explicit ISO-4217 `currency` code; zero floating-point major amounts in API payloads; PostgreSQL `BIGINT` strategy defined; overpayment/advance credit preserved as unresolved. |
| **C. Payment Permission Split** | Approved & Locked | `payments.create` independent from `payments.read`; dedicated minimal student/fee lookup for create-authorized cashiers. |
| **D. Pagination Envelope** | Approved & Locked | `{ items: T[], pagination: { page, limit, total, totalPages } }` only (`totalPages = 1` when `total === 0`); no competing `data` list wrapper. |
| **E. Server-Derived Tenant & RLS** | Approved & Locked | `X-Requested-Tenant-Domain` is an untrusted routing hint; server resolves & enforces tenant identity + PostgreSQL `ENABLE`/`FORCE ROW LEVEL SECURITY`. |
| **F. Period & Enrollment Lifecycles** | Approved & Locked | `PLANNED` permits LMS drafts only; `ACTIVE` required for publishing, attendance, and student submissions; completed student enrollments retain read-only historical learning access. |
| **Auth Transport (`ARCH-01`)** | **Approved** | Stateful PostgreSQL-backed sessions (`platform_auth_sessions` / `school_auth_sessions` with SHA-256 token hashes), host-only `HttpOnly; Secure; SameSite=Lax` cookies, CSRF + strict origin check, immediate revocation; frontend Axios clients require `withCredentials: true` + CSRF wiring prior to integration. |
| **Overpayment (`PROD-01`)** | **Approved** | Release 1 strictly rejects `amountMinor > outstandingBalanceMinor` and `> selectedFee.remainingMinor` (`400`/`409`); no advance-credit wallet in Release 1. *(Future `0`/`3`-decimal currency exponents remain a Release 2 extension.)* |

---

## 3. URL, Base Path & Versioning Conventions

### 3.1 Existing Baseline vs. Canonical Target
- **Existing Frontend Baseline**: `env.API_BASE_URL` defaults to `http://localhost:5000/api` (`frontend/src/config/env.ts`). Route constants in `frontend/src/services/api/api-endpoints.ts` use unversioned prefixes directly under `/api`:
  - `/auth/*`, `/public/*`, `/tenants/*`, `/domains/*`, `/onboarding/*`
  - `/platform/*` (`PLATFORM_ADMIN`)
  - `/school/*` (`SCHOOL_ADMIN` tenant management)
  - `/academic/*` (academic calendar, classes, sections, programs, courses, offerings, instructor assignments)
  - `/finance/*` (accountant & school admin read-only oversight)
  - `/teacher/*` & `/lms/*` (instructor teaching & LMS operations)
  - `/student/*` (self-scoped student portal)
  - `/notifications/*` (reserved school notifications)
- **Canonical Versioning Strategy**:
  1. Treat current `/api/*` as **Contract v1**. When breaking changes are introduced post-v1 launch, support explicit URI versioning via `/api/v2/*` (configured via `VITE_API_BASE_URL`) or explicit `X-API-Version` deprecation headers without breaking in-flight v1 clients.
  2. Do **not** mix `/api/v1` and `/api` inconsistently within v1 unless `VITE_API_BASE_URL` points to `.../api/v1`. Every path in `cross-role-endpoint-contracts.md` uses the path relative to `API_BASE_URL` (e.g., `/finance/payments`).

### 3.2 Resource Naming & Parameter Conventions
- Plural kebab-case nouns for resource collections: `/academic-years`, `/fee-assignments`, `/audit-logs`, `/program-change-requests`.
- Action sub-resources for explicit state transitions requiring audit reasons or complex validation: `/status`, `/verification`, `/publish`, `/archive`, `/publish-results`, `/section-transfer`, `/decision`, `/resend`, `/revoke`.
- Path parameters must be URL-encoded (`encodeURIComponent`) and validated server-side as non-blank canonical identifiers (UUID strings preferred) before hitting database queries. Invalid path ID formats return `400` or `404` fail-closed.

---

## 4. HTTP Method Conventions

| Method | Semantics | Rules |
| :--- | :--- | :--- |
| `GET` | Safe, idempotent read | Never mutates state; obeys query pagination/filtering; never trusts query `tenantId` for school-scoped authorization. |
| `POST` | Create resource or invoke non-idempotent state action | Used for entity creation (`201 Created` or `200 OK`), verification decisions, invites/resends/revokes, workflow approvals, and multipart receipt/brand uploads. Must support `Idempotency-Key` on payment & student submission creation. |
| `PUT` | Full replacement of resource or singleton config | Used for School Profile, Branding, Settings, Platform Settings, Website Draft, Academic entity edits, Course/Program edits, Program course reorder, Assessment Gradebook snapshot save, and Teacher Functional Permissions replacement. |
| `PATCH` | Partial update or targeted lifecycle transition | Used for status updates, coursework/assessment/announcement partial metadata edits, attendance corrections, and admin restriction updates. Immutable ownership fields (`tenantId`, `offeringId`, `studentId`) are rejected/ignored. |
| `DELETE` | Permanent deletion of eligible unreferenced/draft entities | Restricted to unused Academic entities, unused Catalog entities, Course-Program unlink, Teacher/Instructor unassignment, Draft assessments, and Draft announcements. Never deletes active financial, audit, attendance, or submitted student records. |

---

## 5. Request & Response Envelope Conventions

### 5.1 Canonical List Envelope (`PaginatedResponse<T>`)
Per Approved Decision D and `frontend/src/types/api.types.ts`:

```json
{
  "items": [
    { "id": "rec_01", "...": "..." }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 42,
    "totalPages": 3
  }
}
```

- **Prohibited Competing Envelopes**: Backend endpoints MUST NOT introduce a competing generic `{ data: T[], pagination }` wrapper, MUST NOT omit `pagination` on paginated endpoints, and MUST NOT return domain-specific aliases (`payments`, `records`, `assignments`, `balances`) without migrating clients or preserving exact `items` alignment.
- **Unpaginated Reference Lists**: Small bounded administrative lookups explicitly modeled without pagination (e.g., `GET /academic/academic-years`, `GET /lms/*/offerings` when unpaginated—or paginated if converted to bounded context) MUST still return an object envelope (`{ items: [...] }`) rather than bare JSON arrays unless explicitly documented for v1 compatibility.

### 5.2 Single-Resource & Mutation Envelopes
Existing frontend services unwrap primary named properties (e.g., `{ tenant }`, `{ payment, balanceSummary, message }`, `{ assignment, message }`, `{ enrollment, transfer, message }`) with fallback to root object or `{ data }` during transition. New v1 backend responses MUST consistently return:

```json
{
  "payment": { "id": "pay_01", "...": "..." },
  "balanceSummary": { "...": "..." },
  "message": "Payment recorded with status PENDING_VERIFICATION."
}
```

- Avoid wrapping single objects in generic `{ data: { ... } }` envelopes on new/implemented controllers; use explicit resource property names matching the endpoint contract (`message?: string` optional for UX toast/banner context).

---

## 6. Error & Validation Error Contract (`ApiErrorDTO`)

Inspecting `frontend/src/services/api/api-error.ts` confirms the frontend expects HTTP error bodies (`4xx`/`5xx`) with:

- `message: string` (required non-empty human-readable message; fallback `error?: string` checked by parser).
- `errors?: Record<string, string[]>` (preferred; `validationErrors` also accepted by frontend parser).
- Recommended canonical `code: string` machine-readable error code for structured debugging and test assertions.

```json
{
  "code": "VALIDATION_ERROR",
  "message": "One or more fields failed validation.",
  "errors": {
    "amountMinor": ["Payment amount exceeds the student's outstanding balance."],
    "paymentDate": ["Enter a valid calendar date in YYYY-MM-DD format."]
  },
  "requestId": "req_01J...",
  "timestamp": "2026-12-19T14:00:00.000Z"
}
```

### Standard HTTP Status Semantics
| Status | Usage |
| :--- | :--- |
| `400 Bad Request` | Malformed JSON, missing/invalid path/query format, schema/field validation errors (`errors` map), malformed `Idempotency-Key`. |
| `401 Unauthorized` | Missing, expired, revoked, or malformed authentication session; cross-tenant login rejection where policy avoids tenant enumeration (or `403`). |
| `403 Forbidden` | Authenticated actor lacks role/permission, lacks offering membership / enrollment ownership, is non-`ACTIVE` Student/Staff, or attempts cross-tenant access / domain mismatch. |
| `404 Not Found` | Resource ID does not exist within the actor's RLS tenant scope (preferred over leaking cross-tenant existence). |
| `409 Conflict` | Lifecycle state violation (closed academic period, terminal enrollment, already verified payment, graded submission lock, duplicate slug/code/active grade enrollment, `Idempotency-Key` payload mismatch). |
| `413 Payload Too Large` | Uploaded file exceeds limit (`10 MB` receipt, `2 MB` logo, `512 KB` favicon). |
| `415 Unsupported Media Type` | Disallowed MIME type or magic-byte mismatch on multipart upload. |
| `422 Unprocessable Entity` | Business-rule rejection on syntactically valid payload (normalized into `ApiError` identically to `400`). |
| `500` / `503` | Unexpected failure or unavailable downstream service (must sanitize internal stack traces, SQL errors, connection strings, and storage paths). |

---

## 7. Authentication & Tenant Context Derivation

### 7.1 Authentication Expectations (`ARCH-01` Approved)
- **Current Frontend Client Baseline (`api-client.ts` & `upload-client.ts`)**:
  - `apiClient` and `uploadApiClient` attach `X-Requested-Tenant-Domain` and do not store tokens in `localStorage`/`sessionStorage`, and currently do **not** yet set `withCredentials: true`.
  - Session lifecycle routes are `POST /auth/login`, `POST /auth/register`, `POST /auth/logout`, and `GET /auth/me`.
  - Frontend `logout()` clears local state even if `POST /auth/logout` fails remotely.
- **Approved Backend & Client Integration Contract (`ARCH-01`)**:
  - Stateful PostgreSQL sessions stored separately in `platform_auth_sessions` (Tier 1) and `school_auth_sessions` (Tier 3 under `ENABLE/FORCE ROW LEVEL SECURITY`) keeping **SHA-256 session-token hashes** only (never raw tokens).
  - Transport uses **host-only `HttpOnly; Secure; SameSite=Lax` cookies** (no wildcard `Domain` attribute), paired with **CSRF token protection and strict `Origin` validation** on state-changing requests.
  - Resolve verified tenant domain **before** opening `withTenantTransaction` to look up `school_auth_sessions`.
  - Revoke sessions immediately on logout, staff `INACTIVE`, student `SUSPENDED`, or successful password-reset completion.
  - Prior to backend integration (`Stage 9`), `apiClient` & `uploadApiClient` must enable `withCredentials: true` and send the agreed CSRF token header.

### 7.2 Server-Derived Tenant Context (`ARCH-05` Approved)
- **Mandatory Backend & Proxy Rules**:
  1. Deploy behind a **same-origin edge reverse proxy** forwarding authoritative `Host` or edge-overwritten `X-Forwarded-Host` validated strictly via a **proxy IP/CIDR `trust proxy` allowlist** (**never use `app.set('trust proxy', true)`**). Use Vite `/api` proxy for local development so cookies remain same-origin (`SameSite=Lax`).
  2. Treat client-sent `X-Requested-Tenant-Domain` strictly as an **untrusted routing hint** — never as authorization authority. Resolve only `verification_status === 'VERIFIED' && operational_status === 'ACTIVE'` domains from PostgreSQL `domains` (plus active tenant check).
  3. Never accept `tenantId` from request body, query string, or client headers as authorization for `SCHOOL_*`, `TEACHER`, or `STUDENT` requests. Verify `session.tenantId === resolvedDomain.tenantId` (`403` fail-closed on mismatch) and bind PostgreSQL `set_config('app.current_tenant_id', $1, true)` inside `$transaction`.
  4. Require `accountType === 'PLATFORM' && tenantId === null` for `PLATFORM_ADMIN` operations and verify `platform_auth_sessions`; audit all cross-tenant platform mutations in `platform_audit_logs`.

### 7.3 Password Reset Policy & Configuration Contract (Approved `E1`–`E3`)
*(Policy & schema baseline only — reset endpoints, email delivery, and rate-limiting middleware are intentionally deferred until authentication implementation stage).*

- **Strict Platform vs. School Separation (`E1`, `E2`)**:
  - **Platform Admin Reset (`platform_password_reset_tokens`)**: Tier 1 global flow scoped exclusively to `PLATFORM_ADMIN` accounts with `status === 'ACTIVE'` on verified platform admin domains (`tenantId === null`).
  - **School Self-Service Password Reset (`school_password_reset_tokens`)**: Tier 3 RLS-protected flow scoped exclusively to verified school tenants (`tenant_id`) for `account_status === 'ACTIVE'` accounts holding one or more of the **four approved school roles**: **`SCHOOL_ADMIN`**, **`SCHOOL_ACCOUNTANT`**, **`TEACHER`**, and **`STUDENT`** (do **not** add Parent/Guardian or other uncontracted roles).
- **Cryptographic Token & Revocation Guarantees (`E1`)**:
  - Approved token TTL: **30 minutes** (`expires_at = created_at + 30 min`, `CHECK (expires_at > created_at)`).
  - Persist **SHA-256 token hashes** only (`token_hash CHAR(64)`). Never persist or log raw reset tokens in database tables or `outbox_events` payloads.
  - **On Reset Token Issuance (Request)**: Atomically revoke **only sibling unconsumed reset tokens** (`revoked_at`) for that account. Do **NOT** revoke active authentication sessions (`platform_auth_sessions` / `school_auth_sessions`) when issuing a reset token, so unauthenticated reset requests cannot force-logout active users.
  - **On Successful Password-Reset Completion**: Enforce **one-time consumption** (`consumed_at` timestamp; replay rejected), revoke any remaining sibling unconsumed reset tokens (`revoked_at`), and **immediately revoke all active authentication sessions** (`platform_auth_sessions` or `school_auth_sessions`) for that account inside the same atomic transaction.
- **Anti-Enumeration & Configurable Throttling (`E3`)**:
  - All externally observable reset request responses MUST return an identical HTTP status and generic acknowledgment body regardless of whether the submitted email exists, is registered under that tenant, is `ACTIVE`, or is inactive/suspended/unactivated/ineligible.
  - Handlers MUST also equalize response timing and dispatch mail asynchronously via `outbox_events` so timing differences do not disclose account existence or eligibility.
  - Cooldown and rate limits MUST be **independently configurable** for Platform vs. School reset flows. Numerical cooldown durations, request caps, and window durations remain unapproved and require explicit production configuration prior to runtime implementation (password-reset endpoints, rate-limiting middleware, and session-revocation handlers are not yet implemented).

| Configuration | Purpose | Scope | Value status |
| :--- | :--- | :--- | :--- |
| Request cooldown | Minimum interval between requests | Platform / School *(independently configurable)* | Requires configuration |
| Request rate limit | Maximum requests per defined window | Platform / School *(independently configurable)* | Requires configuration |
| Rate-limit window | Period over which request counts are evaluated | Platform / School *(independently configurable)* | Requires configuration |
| Token TTL | Reset token lifetime | Platform / School *(separate systems)* | Approved: 30 minutes |

---

## 8. Pagination, Sorting, Filtering & Search Standards

### 8.1 Parameter Validation & Metadata Rules
- Query parameters: `page` (integer `>= 1`, default `1`), `limit` (integer `>= 1`, default `15` or `20`, hard server cap `100` for user tables and `50`–`100` for bounded context endpoints). Reject non-integers or `< 1` with `400`.
- `totalPages = Math.max(1, Math.ceil(total / limit))`. Thus, when `total === 0`, `page: 1`, `total: 0`, and **`totalPages: 1`**.
- Counts (`total`) and rows (`items`) MUST be computed inside the **same** RLS transaction and permission/ownership predicate.
- **Deterministic Ordering**: Every paginated query MUST append a unique tie-breaker (`ORDER BY <sortColumn> <DIR>, id ASC`) so items never duplicate or shift across page fetches.

### 8.2 User-Facing Pagination vs. Bounded Authorization Context Retrieval
| Retrieval Mode | Consumer Endpoints | Strict Contract Behavior |
| :--- | :--- | :--- |
| **User-Facing Paginated List** | Directories, payment queues, submissions, attendance history, assessments, announcements, audit logs, support tickets | Server validates `page`, `limit`; if `page > totalPages` and `total > 0`, returns `{ items: [], pagination }` (never silent wrong page). Frontend renders pagination controls. |
| **Bounded Authorization Context Retrieval** | `/student/enrollments` & `/student/courses` (multi-page walk up to `10` pages x `limit 50` in `student-portal-service.ts`), `/lms/*/offerings`, school academic reference dropdowns | Backend MUST return exact `PaginationMeta` matching `page === requestedPage`, `limit <= requestedLimit`, consistent `limit`/`total`/`totalPages` across pages, zero duplicate IDs, and no empty intermediate pages (`page < totalPages && items.length === 0` forbidden). Frontend `collectBoundedContextPages` fails closed (`502`/`503`) on any violation. |

### 8.3 Search & Filtering
- Trim `search` strings; ignore empty whitespace searches; escape SQL `LIKE`/`ILIKE` wildcards (`%`, `_`, `\`) cleanly or use parameterized Prisma `contains` (`mode: 'insensitive'`).
- Whitelist `sortBy` and `sortOrder` (`asc` | `desc`) via Zod enums; reject invalid enum filters (`status`, `kind`, `category`, `scope`) with `400`.

---

## 9. Date, Time & Timezone Representation

Inspected across `teacher-portal.types.ts`, `student-portal.types.ts`, `accountant.types.ts`, `academic-structure.types.ts`, and `school-settings.types.ts`:
- **Timestamps (Instants)**: ISO-8601 UTC strings with `Z` or offset (e.g., `"2026-12-19T14:00:00.000Z"`), stored in PostgreSQL as `TIMESTAMPTZ` (e.g., `createdAt`, `updatedAt`, `submittedAt`, `publishedAt`, `dueAt`).
- **School Calendar Dates (Date-Only)**: Strict `YYYY-MM-DD` strings validated against real Gregorian calendar dates (never UTC-shifted midnights that jump days across timezones), stored in PostgreSQL as `DATE` (`academicYears.startDate`/`endDate`, `terms.startDate`/`endDate`, `payments.paymentDate`, `fees.dueDate`, `attendance.attendanceDate`, `assessments.scheduledDate`, `students.dateOfBirth`).
- **School Authoritative Clock & Timezone**: LMS attendance and assignment deadlines return `schoolTimezone` (IANA name from `SchoolSettings.general.timezone`, e.g., `'Africa/Addis_Ababa'`) and `schoolToday` (`YYYY-MM-DD`) computed strictly from server clock + school timezone, preventing client clock spoofing.

---

## 10. Monetary Representation & BIGINT Serialization Strategy

Per Approved Decision B:
- All persisted monetary columns use signed/unsigned integer minor units (`BIGINT` in PostgreSQL) paired with an uppercase 3-letter ISO-4217 `currency` code (`CHAR(3)`), with **zero** floating-point major values (`amount`, `totalAmount`, `outstandingBalance`) on API DTOs.
- **Canonical Field Naming**: Suffix all monetary integer fields with `Minor` (`amountMinor`, `totalAmountMinor`, `paidVerifiedMinor`, `totalAssignedFeesMinor`, `totalVerifiedPaymentsMinor`, `totalPendingPaymentsMinor`, `totalRejectedPaymentsMinor`, `outstandingBalanceMinor`, `totalCollectedVerifiedMinor`, `totalPendingVerificationMinor`, `totalOutstandingBalancesMinor`, `collectionsByMethodMinor`).
- **PostgreSQL `BIGINT` -> JSON Serialization Strategy**:
  1. JavaScript `number` safely represents integers up to `Number.MAX_SAFE_INTEGER` (`9,007,199,254,740,991` ≈ `90 trillion ETB` in santim).
  2. Existing frontend platform limits bound individual payment and fee validation to `FINANCE_LIMITS.AMOUNT_MAX = 10_000_000` (`1,000,000,000` minor units; `FINANCE_AMOUNT_MAX_MINOR` in `student-portal-schema.ts`).
  3. **Canonical Safe-Integer Contract for v1**: API DTOs serialize `*Minor` as JSON `number` **strictly guarded** by server and client `Number.isSafeInteger(val) && val >= 0 && val <= PLATFORM_FINANCE_AGGREGATE_MAX_MINOR` (recommended platform cap `<= Number.MAX_SAFE_INTEGER`, single transaction cap `1_000_000_000` minor units). If any future institutional aggregate risks exceeding `Number.MAX_SAFE_INTEGER`, a separate explicit `bigintDecimalString` (`*MinorStr?: string`) field migration via v2 is required rather than silent precision loss.
  4. **Multi-Currency Assumption (Unresolved Product Extension)**: Existing formatters scale by `100` (2 decimal places for `ETB`). Future support for `0`-decimal (`JPY`) or `3`-decimal (`KWD`) currencies requires an authoritative server currency-exponent table rather than dividing by `100`.
  5. **Overpayment & Advance Credit (`PROD-01` Approved)**: Release 1 strictly rejects `amountMinor > outstandingBalanceMinor` and `amountMinor > selectedFee.remainingMinor` (`400`/`409`), keeping advance-credit wallets out of Release 1. *(Non-2-decimal currency exponent support remains a Release 2 extension.)*

---

## 11. Idempotency, Concurrency, Cancellation & Audit Metadata

### 11.1 Idempotency (`Idempotency-Key`)
- **Existing Student Submission Contract**: `submitPlainTextAssignment` (`student-portal-service.ts:3841-3939`) sends header `Idempotency-Key` (`8–128` characters, `[A-Za-z0-9._-]+`).
- **Required Target Standard**: Enforce `Idempotency-Key` on:
  - `POST /student/assignments/:assignmentId/submissions` (existing frontend support)
  - `POST /finance/payments` (resolves `PaymentCreationModal.tsx:1245` documented missing idempotency gap)
- Backend stores `(tenant_id, actor_user_id, endpoint, idempotency_key)` + request SHA-256 hash inside a PostgreSQL idempotency table:
  - Same key + identical hash -> return cached `200`/`201` response without re-executing side effects.
  - Same key + different request hash -> return `409 Conflict`.

### 11.2 Concurrency & Optimistic Locking
- Transactional DB locking (`SELECT ... FOR UPDATE` / serializable isolation) is mandatory for:
  - Payment creation & payment verification/rejection (13-step deterministic financial lock sequence preventing double-verification or concurrent over-payment).
  - Academic year single-`ACTIVE`-year enforcement (`uq_academic_year_single_active` per `PROD-03`) alongside `PLANNED` year creation.
  - Section capacity reservation (`academic_sections FOR UPDATE` across `PENDING` + `ACTIVE` enrollments per `PROD-06`), grade-based enrollment activation (`max 1 ACTIVE per academic year`), and Program Change Request decisions.
  - Attendance initial session creation (`UNIQUE (tenant_id, offering_id, attendance_date)` returning `409 Conflict` if already created) and `ACTIVE`-term corrections appending `attendance_revisions` (`PROD-04`).
- Recommend adding `version` / `updatedAt` preconditions (`If-Match` or expected version) on concurrent co-instructor gradebook/assessment/website edits to avoid silent lost updates.

### 11.3 Cancellation Behavior
- Read endpoints and safe idempotent `GET` lookups MUST accept and propagate request abort / client socket close (`req.on('close')` -> cancel/avoid committing partial work). Normalized Axios aborts (`ApiError` with `isCancellation === true`) are silently ignored by hook callers without displaying user error banners.

### 11.4 Standard Audit Metadata
- Sensitive mutations (`Academic`, `Enrollment`, `Staff`, `Teachers`, `Students`, `Payments`, `AssessmentGradeRevision`, `Attendance`, `Announcements`, `Settings`, `Website`, `PlatformAdmin`) persist server-derived `createdByUserId`, `updatedByUserId`, `createdAt`, `updatedAt`, and immutable revision/audit logs (`PlatformAuditLog`, `TeacherAssessmentGradeRevision`, `EnrollmentSectionTransferRecord`, `ProgramChangeRequestRecord`) using structured summaries `{ id, name, email }`. Never accept actor IDs or timestamps from client bodies.

---

## 12. File Uploads & Receipt Handling

- **Private S3-Compatible Storage Separation (`ARCH-03` Approved)**: Private payment receipts (`payment_receipts`) and intentionally public branding files (`school_media_assets`) use separate S3/MinIO buckets/ACLs (`MinIO` in local dev) storing internal storage keys strictly in PostgreSQL. Verify tenant ownership & permissions before receipt access and serve via short-lived `https:` signed URLs (`<= 5 min`) or authenticated download streams without exposing `FORBIDDEN_RECEIPT_STORAGE_KEYS`.
- **Multipart Client**: `uploadFile` (`upload-client.ts`) uses `multipart/form-data` (`timeout: 60000`) with `withCredentials: true` + CSRF support (`ARCH-01`) and `X-Requested-Tenant-Domain` (untrusted hint).
- **Upload Limits & Types**:
  - Payment Receipts (`POST /finance/payments/:paymentId/receipt`): max `10 MB`, strictly `image/jpeg`, `image/png`, `image/webp`, `application/pdf` (extension + magic-byte signature validation on server; filename sanitized).
  - School Branding Logo (`POST /school/branding/logo`): max `2 MB`, strictly safe raster image MIME types (`png`/`jpeg`/`webp`; reject inline `svg+xml` unless explicitly sanitized to prevent stored XSS).
  - School Branding Favicon (`POST /school/branding/favicon`): max `512 KB`, strictly safe icon/image types.
- **Receipt Retrieval Isolation (`GET /finance/payments/:paymentId/receipt`)**:
  - Never expose internal storage paths, S3/GCS bucket names, object keys, SAS signatures, or filesystem locations (`FORBIDDEN_RECEIPT_STORAGE_KEYS`: `storagePath`, `filePath`, `bucket`, `bucketName`, `objectKey`, etc.).
  - Return either `{ kind?: 'signed-url', url: 'https://...', mimeType, fileName, expiresAt }` (strictly short-lived HTTPS URL, disallowing HTML/JS/SVG executables) or direct authorized binary stream (`Content-Disposition: attachment` or `inline` scoped to safe MIME types, `X-Content-Type-Options: nosniff`).
- **CSV Exports**: `FinancialReports` CSV export generates RFC 4180 CSV client-side (gated by `reports.export`) with formula-injection prefix escaping (`=`, `+`, `-`, `@`, `\t`, `\r`); if future server-side CSV export endpoints are added, they MUST apply identical formula neutralization and `reports.export` permission enforcement.

---

## 13. API Compatibility & Evolution Rules

1. **Additive-First Changes within v1**: New optional response properties may be added non-breakingly; removing/renaming existing fields, switching unit scales (`amount` -> `amountMinor`), or swapping `teacherAssignmentId` -> `offeringId` requires synchronized frontend schema migration prior to live backend cutover (`Step 8.6C+`).
2. **Strict Response Parsing**: Frontend runtime parsers throw `502` on unexpected shapes, missing `tenantId`, forbidden secret/storage/admin fields, or contract mismatches. Backend responses MUST adhere strictly to documented field names, non-blank strings, and enum sets.
