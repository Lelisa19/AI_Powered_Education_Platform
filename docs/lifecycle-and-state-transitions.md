# Lifecycle & State Transition Contracts

**Document ID**: `Step-8.6B / Doc-5`  
**Purpose**: Specify authoritative status enums, permitted transitions, preconditions, role/permission requirements, reversibility, audit mandates, and historical preservation invariants across all calendar, academic, enrollment, LMS, and financial entities.  
**Scope**: All five platform roles (`PLATFORM_ADMIN`, `SCHOOL_ADMIN`, `SCHOOL_ACCOUNTANT`, `TEACHER`, `STUDENT`).  
**Revision Status**: Step 8.6D Stage 1.3.1.3 Aligned Specification (`2026-12-25`). Distinct status enums preserved intentionally; Step 8.6C (`PROD-01`–`PROD-09`, `ARCH-01`–`ARCH-07`) and Stage 1.2–1.3.1.3 (`schema.prisma` `55` Release 1 models, `C1`–`C4`, `E1`–`E3`) applied cleanly and Phase 2 extensions labeled clearly (`Release 2 Deferred`); Stage 2 SQL migrations, PostgreSQL bootstrap, roles/grants, RLS policies, DB constraints/triggers, `SECURITY DEFINER` RPCs, and Express runtime services remain unimplemented.

---

## 1. Source Files Inspected

- `frontend/src/modules/academic/types/academic-structure.types.ts`
- `frontend/src/modules/academic/schemas/academic-structure-schema.ts`
- `frontend/src/modules/programs-courses/types/programs-courses.types.ts`
- `frontend/src/modules/programs-courses/schemas/programs-courses-schema.ts`
- `frontend/src/modules/enrollment/types/enrollment.types.ts`
- `frontend/src/modules/enrollment/schemas/enrollment-schema.ts`
- `frontend/src/modules/teachers/types/teacher-portal.types.ts`
- `frontend/src/modules/teachers/schemas/teacher-portal-schema.ts`
- `frontend/src/modules/student-portal/types/student-portal.types.ts`
- `frontend/src/modules/student-portal/schemas/student-portal-schema.ts`
- `frontend/src/modules/student-portal/services/student-portal-service.ts`
- `frontend/src/modules/accountants/types/accountant.types.ts`
- `frontend/src/modules/accountants/schemas/accountant-schema.ts`

---

## 2. Approved Decisions & Deferred Release 2 Scope

- **Decision A**: LMS entity lifecycles operate on canonical `offeringId`; instructor membership changes do not delete or invalidate LMS artifacts.
- **Decision B**: Only `PENDING_VERIFICATION -> VERIFIED` payments reduce outstanding balances; fee assignment statuses recompute atomically from verified payments.
- **Decision E**: All transitions execute inside transaction-scoped PostgreSQL RLS contexts and check tenant ownership prior to state mutation.
- **Decision F**:
  - `COMPLETED`/`ARCHIVED` academic years block new enrollments and instructional edits.
  - `COMPLETED`/`ARCHIVED` academic terms block instructional edits.
  - Archiving an academic year while `ACTIVE` child terms exist is prohibited without an explicit closure procedure.
  - Reopening a completed/archived period requires authorized administrative action and mandatory audit history.
  - `PLANNED` periods allow draft preparation (`DRAFT` coursework, assessments, announcements), while prohibiting publishing, attendance recording, and student submissions until `ACTIVE`.
  - Historical Student records on `COMPLETED` enrollments stay accessible read-only while blocking mutations (`POST` submission / status writes).
  - Enrollment lifecycle (`EnrollmentLifecycleStatus`) and academic period (`AcademicCalendarStatus`) are strictly independent dimensions.
- **Release 1 Approved Rules (`PROD-01`–`PROD-09`)**: Overpayments blocked (`PROD-01`); archiving/completing an `AcademicYear` with `ACTIVE` child terms blocked `409` (`PROD-02`); DB-enforced single `ACTIVE` academic year per school while concurrent `PLANNED` years are permitted (`PROD-03`); attendance corrections permitted for teachers during `ACTIVE` term with mandatory reason + immutable audit history (`attendance_revisions`), and blocked for teachers post-completion requiring an authorized exceptional process (`PROD-04`); `SUSPENDED` student account denied across ALL current & historical records (`COMPLETED` never overrides suspension) while staff keep authorized history (`PROD-05`); `PENDING` + `ACTIVE` enrollments reserve section capacity under `FOR UPDATE` (`PENDING -> ACTIVE` converts without double counting; rejected/cancelled/expired release capacity) (`PROD-06`); `REJECTED` payments terminal requiring replacement `POST` (`PROD-09`).
- **Release 2 Extensions (`Release 2 Deferred`)**: Self-service `PENDING` enrollment UI & expiration workflow (`PROD-08`), future payment `refund` / `waiver` workflows (`Decision Required` for Release 2), elevated post-completion attendance exception workflow contract (`PROD-04`), and year-completion batch cascade.

---

## 3. Academic Years (`AcademicCalendarStatus`)

**Enum**: `'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED'`  
**Existing Schema Baseline**: `academic-structure-schema.ts:48-55` (`CALENDAR_STATUS_TRANSITIONS`).

| Transition | Actor & Permission | Preconditions | Reversible? | Audit Required? | Historical Preservation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(new)` -> `PLANNED` \| `ACTIVE` | `SCHOOL_ADMIN` (`academic_years.create`) | `startDate < endDate`, unique normalized `name`. **`PROD-03`**: DB partial unique `uq_academic_year_single_active` permits creating `PLANNED` freely alongside an `ACTIVE` year, while rejecting a second `ACTIVE` year (`409` unless prior active transitions respecting `PROD-02`; independent of `school_settings.default_academic_year_id`) | Yes | Yes (`updatedBy` + audit log) | Record persisted |
| `PLANNED` -> `ACTIVE` | `SCHOOL_ADMIN` (`academic_years.activate`) | Valid dates; **`PROD-03` DB partial unique** rejects concurrent second `ACTIVE` year (`409` until previous `ACTIVE` year transitions via `COMPLETED`/`ARCHIVED`) | Yes (`-> COMPLETED/ARCHIVED`) | Yes | Terms/offerings ready to activate |
| `PLANNED` -> `ARCHIVED` | `SCHOOL_ADMIN` (`academic_years.activate`) | **Decision F Rule**: No `ACTIVE` child terms exist (`409` otherwise) | Yes (`ARCHIVED -> PLANNED`) | Yes | Unused draft years may later be deleted only if `0` child terms/enrollments/offerings |
| `ACTIVE` -> `COMPLETED` | `SCHOOL_ADMIN` (`academic_years.activate`) | **`PROD-02` Approved**: Blocks completion (`409 Conflict`) while `ACTIVE` child terms remain (complete/close terms first) | Yes (`COMPLETED -> ACTIVE` reopen) | Yes (**mandatory audit reason recommended**) | Locks new enrollments, transfers, program changes, & LMS instructional writes; student/teacher history preserved read-only |
| `ACTIVE` \| `COMPLETED` -> `ARCHIVED` | `SCHOOL_ADMIN` (`academic_years.activate`) | **Decision F Mandatory**: Zero `ACTIVE` child terms remain (must complete/archive terms first via explicit closure workflow or `409`) | Yes (`ARCHIVED -> PLANNED` only via reopen) | Yes (**mandatory audit reason + record**) | Strictly immutable historical read-only archive |
| `COMPLETED` -> `ACTIVE` *(Reopen)* | Authorized `SCHOOL_ADMIN` (`academic_years.activate` + **Decision Required** on elevated/audit rule) | Explicitly authorized reopen action; **`uq_academic_year_single_active` (`PROD-03`)** blocks reopening to `ACTIVE` (`409`) if another year is currently `ACTIVE` | Yes | **Mandatory Audit Log + reason** | Preserves all historical IDs & revisions |
| `ARCHIVED` -> `PLANNED` *(Unarchive / Reopen)* | Authorized `SCHOOL_ADMIN` (`academic_years.activate`) | Explicit reopen action (`academic-structure-schema.ts:54`) | Yes | **Mandatory Audit Log + reason** | Historical links intact |
| Deletion (`DELETE`) | `SCHOOL_ADMIN` (`academic_years.delete`) | Not `ACTIVE`; zero child terms, offerings, enrollments, or fee links (`evaluateAcademicYearDeleteEligibility`) | No (Hard delete of unused stub) | Yes | N/A (only unused records eligible) |

---

## 4. Academic Terms (`AcademicCalendarStatus`)

**Enum**: `'PLANNED' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED'`  
**Existing Schema Baseline**: `academic-structure-schema.ts:48-55`, `programs-courses-schema.ts:756-774`, `teacher-portal-schema.ts:305-316`.

| Transition | Actor & Permission | Preconditions | Reversible? | Audit Required? | Historical Preservation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(new)` -> `PLANNED` \| `ACTIVE` | `SCHOOL_ADMIN` (`terms.create`) | Parent `AcademicYear` exists; dates strictly inside year & non-overlapping with sibling terms. Cannot create `ACTIVE` term under `COMPLETED`/`ARCHIVED` (or `PLANNED`? *Decision Required*) parent year | Yes | Yes | Preserved |
| `PLANNED` -> `ACTIVE` | `SCHOOL_ADMIN` (`terms.activate`) | Parent `AcademicYear.status === 'ACTIVE'` (`409` if parent year `COMPLETED`/`ARCHIVED`; confirm `PLANNED` parent rule) | Yes | Yes | Unlocks publishing, attendance, & submissions for term offerings |
| `ACTIVE` -> `COMPLETED` | `SCHOOL_ADMIN` (`terms.activate`) | Parent year open; blocks new instructional changes on term offerings (`Decision F`) | Yes (`COMPLETED -> ACTIVE` reopen) | **Mandatory Audit Log** (if reopened later) | Preserves all assessments, grades, attendance, & announcements read-only |
| `PLANNED` \| `ACTIVE` \| `COMPLETED` -> `ARCHIVED` | `SCHOOL_ADMIN` (`terms.activate`) | Term not referenced as `SchoolSettings.academicDefaults.defaultTermId` (or cleared first) | Yes (`ARCHIVED -> PLANNED`) | **Mandatory Audit Log** | Strictly historical |
| `COMPLETED` -> `ACTIVE` / `ARCHIVED` -> `PLANNED` | Authorized `SCHOOL_ADMIN` (`terms.activate`) | Parent year not `ARCHIVED`/`COMPLETED` | Yes | **Mandatory Audit Log + reason** | Preserves prior grade revision trails |
| Deletion (`DELETE`) | `SCHOOL_ADMIN` (`terms.delete`) | Not `ACTIVE`; zero offerings/assessments/attendance/settings refs | No | Yes | Unused stubs only |

---

## 5. Enrollments (`EnrollmentLifecycleStatus`), Section Transfers & Program Changes

**Enum**: `'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'COMPLETED' | 'WITHDRAWN' | 'REJECTED'` (`enrollment.types.ts:10-16`).  
**Note on `PENDING` (`PROD-06` + `PROD-08`)**: While self-service UI approval routes await Release 2 (`PROD-08`), **`PROD-06`** establishes the database & capacity rule whenever `PENDING` enrollments exist: `PENDING` reserves `academic_sections.capacity` alongside `ACTIVE`; `PENDING -> ACTIVE` converts that same row's reservation in place without double-counting (`academic_sections FOR UPDATE`); `PENDING -> REJECTED`, `-> WITHDRAWN` (cancel), or request expiration release capacity.

| Transition | Actor & Permission | Preconditions | Reversible? | Audit Required? | Historical Preservation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(new)` -> `ACTIVE` \| `PENDING` *(Enrollment & Capacity Reservation)* | `SCHOOL_ADMIN` (`enrollments.create`; Release 2 self-enrollment -> `PENDING`) | Student `accountStatus === 'ACTIVE'`; Program/Course not `ARCHIVED`; `GRADE_BASED_PROGRAM` requires parent `AcademicYear` in `PLANNED \| ACTIVE` and max `1 ACTIVE` grade-based per student-year (`PROD-06`); `SKILL_BASED`/`STANDALONE` optionally associate `academicYearId`/`termId` (`Decision F`). If `sectionId !== null`: locks `academic_sections FOR UPDATE` and requires `COUNT(PENDING + ACTIVE) < capacity` (`PROD-06`). | Transitionable (`PENDING -> ACTIVE\|REJECTED\|WITHDRAWN`; `ACTIVE -> SUSPENDED\|COMPLETED\|WITHDRAWN`) | Yes (`createdBy`) | Persisted |
| `PENDING` -> `ACTIVE` \| `REJECTED` \| `WITHDRAWN` \| `Expired` | Authorized approver / admin (or expiration job) | Lock enrollment + section (`FOR UPDATE` if assigning new section); `PENDING -> ACTIVE` updates `status` in place on the same `enrollmentId` (zero double-counting of capacity!) and enforces `uq_enrollment_active_grade_year`; `REJECTED`/`WITHDRAWN`/expired transition releases capacity reservation (`PROD-06`) | `REJECTED`/`WITHDRAWN` terminal | Yes (`updatedBy`, `reason`) | All enrollment facts & capacity audit preserved |
| `ACTIVE` -> `SUSPENDED` *(Enrollment vs. Account `PROD-05`)* | `SCHOOL_ADMIN` (`enrollments.update`) | Parent year (if present) not `COMPLETED`/`ARCHIVED`; non-blank `reason` (`suspendedReason`); blocks Student LMS mutations while suspended. *Distinct from `users.account_status = 'SUSPENDED'` (`PROD-05`), which blocks ALL current & historical student endpoints regardless of any enrollment status.* | Yes (`-> ACTIVE`) | Yes (`suspendedBy`, `suspendedAt`, `suspendedReason`) | Historical learning records remain intact for authorized staff; hidden from Student `/student/courses` while `SUSPENDED` |
| `SUSPENDED` -> `ACTIVE` | `SCHOOL_ADMIN` (`enrollments.update`) | Student account `ACTIVE`; parent year not `COMPLETED`/`ARCHIVED`; zero competing `ACTIVE` grade-based enrollment in same year | Yes | Yes (`updatedBy`) | Prior transfer/LMS history intact |
| `ACTIVE` -> `COMPLETED` | `SCHOOL_ADMIN` (`enrollments.update`) | Parent year not `COMPLETED`/`ARCHIVED` (unless batch-closing year? *Decision Required*) | **No** (Strictly terminal per `enrollment-schema.ts:127`) | Yes (`completedBy`, `completedAt`, `completionNote`) | **Decision F + `PROD-05`**: Student retains **read-only** historical access **only while `users.account_status === 'ACTIVE'`** (`SUSPENDED` account blocks ALL historical student access while staff retain authorized records); mutations denied (`403`/`409`) |
| `ACTIVE` \| `SUSPENDED` -> `WITHDRAWN` | `SCHOOL_ADMIN` (`enrollments.cancel`) | Parent year not `COMPLETED`/`ARCHIVED`; non-blank `reason` | **No** (Terminal) | Yes (`withdrawnBy`, `withdrawnAt`, `withdrawnReason`) | Frees section reservation (`PROD-06`); preserved in enrollment audit log & Teacher historical scorebook participants |
| **Section Transfer** (`Section A -> Section B` within `ACTIVE` Grade Program) | `SCHOOL_ADMIN` (`enrollments.update`) | `GRADE_BASED_PROGRAM`, `status === 'ACTIVE'`, parent year not `COMPLETED`/`ARCHIVED`, target section `ACTIVE` in same `academicClassId`, `targetSectionId !== currentSectionId`, `reason` required; locks source & target `academic_sections` (`id ASC FOR UPDATE`) checking target `COUNT(PENDING + ACTIVE) < capacity` (`PROD-06`) | New transfer required to reverse | **Immutable `EnrollmentSectionTransferRecord`** inserted (`enrollment.id` stays unchanged!) | Student LMS history from Section A offerings & prior transfers preserved |
| **Program Change Request** (`PENDING` -> `APPROVED \| REJECTED`) | Create: `SCHOOL_ADMIN` (`enrollments.update`); Decide: `SCHOOL_ADMIN` (`enrollments.approve_program_change`) | Max `1 PENDING` request per `(student, year)`; target program `GRADE_BASED`, `ACTIVE`, different from source; year not `COMPLETED`/`ARCHIVED`. `APPROVE` atomically marks source `WITHDRAWN` + inserts new `ACTIVE` enrollment (`replacesEnrollmentId`) | `APPROVED`/`REJECTED` terminal | **Immutable `ProgramChangeRequestRecord`** (`requestedBy`, `reviewedBy`, `decisionNote`, `resultingEnrollmentId`) | Old enrollment + historical LMS records remain traceable via `replacesEnrollmentId` / `replacedByEnrollmentId` |

---

## 6. Course Offerings (`OfferingLifecycleStatus` + Period Status)

**Enum**: `'ACTIVE' | 'INACTIVE' | 'ARCHIVED'` (`programs-courses.types.ts:4`) combined with parent `AcademicYear` / `AcademicTerm` status.

| Transition / State | Actor & Permission | Preconditions | Reversible? | Audit Required? | Historical Preservation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(new)` -> `ACTIVE` | `SCHOOL_ADMIN` (`courses.assign_teachers` \| `programs.assign_teachers`) | Course/Program not `ARCHIVED`; referenced `AcademicYear`/`Term` not `COMPLETED`/`ARCHIVED`; unique offering key not violated (reuses canonical `offeringId` when adding co-instructor) | Yes | Yes | Preserved |
| `ACTIVE` <-> `INACTIVE` -> `ARCHIVED` | `SCHOOL_ADMIN` (`programs.update` / `courses.update` — *Note: dedicated `/academic/offerings/:id/status` endpoint proposed in Doc 3*) | Cannot delete/archive cleanly if active enrollments depend on it without policy check | `INACTIVE <-> ACTIVE` yes; `ARCHIVED -> ACTIVE/INACTIVE` per `programs-courses-schema.ts:65` | Yes | All LMS coursework, assessments, attendance, & announcements anchored on `offeringId` stay intact |
| Instructor Add/Remove (`OfferingInstructor`) | `SCHOOL_ADMIN` (`courses.assign_teachers` \| `programs.assign_teachers`) | Target teacher `ACTIVE` with `TEACHER` role; period not `COMPLETED`/`ARCHIVED` | Yes (reassign) | Yes (`assignedBy`) | Removing an instructor revokes offering access immediately without altering LMS records created on `offeringId` |

---

## 7. Coursework Assignments & Submissions

### 7.1 Assignments (`TeacherCourseworkStatus`: `'DRAFT' | 'PUBLISHED' | 'CLOSED'`)
| Transition | Actor & Permission | Preconditions | Reversible? | Audit Required? | Historical Preservation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(new)` -> `DRAFT` | Any active `OfferingInstructor` (`assignments.create`) | Period `PLANNED` or `ACTIVE` (`COMPLETED`/`ARCHIVED` blocked -> `409`) | Yes | Yes (`createdByTeacherId`) | Persisted on `offeringId` |
| `(new)` -> `PUBLISHED` or `DRAFT` -> `PUBLISHED` | Active `OfferingInstructor` (`assignments.create` / `assignments.update`) | **Decision F Mandatory**: Relevant `AcademicYear` & `AcademicTerm` MUST be **`ACTIVE`** (`PLANNED` -> `409`; `COMPLETED`/`ARCHIVED` -> `409`) | Can close or remain visible; **Decision Required** on `PUBLISHED -> DRAFT` revert if student submissions already exist | Yes (`updatedByTeacherId`) | Shared with co-instructors; visible to Students |
| `PUBLISHED` -> `CLOSED` (or edit metadata) | Active `OfferingInstructor` (`assignments.update`) | Period must be `ACTIVE` (closed period auto-locks) | Can reopen to `PUBLISHED` while period `ACTIVE` | Yes | Existing submissions preserved read-only |
| Delete `DRAFT` | Active `OfferingInstructor` (`assignments.delete`) | `status === 'DRAFT'` and zero submissions | No | Yes | Only unsubmitted drafts removable |

### 7.2 Submissions (`TeacherSubmissionStatus`: `'NOT_SUBMITTED' | 'SUBMITTED' | 'LATE' | 'GRADED' | 'RETURNED'`)
| Transition | Actor & Permission | Preconditions | Reversible? | Audit Required? | Historical Preservation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `NOT_SUBMITTED` -> `SUBMITTED` \| `LATE` | Enrolled `STUDENT` (`accountStatus === 'ACTIVE'`) | **`Decision F Mandatory`**: Enrollment `status === 'ACTIVE'` (NOT `COMPLETED`/`SUSPENDED`/`WITHDRAWN`), relevant period **`ACTIVE`** (NOT `PLANNED`/`COMPLETED`/`ARCHIVED`), Assignment `status === 'PUBLISHED'`, `canSubmit === true`, valid `Idempotency-Key` | Resubmission only while not `GRADED` and `canResubmit === true` | Server timestamps `submittedAt` (`LATE` if `submittedAt > dueAt` while late submits allowed) | Immutable once graded; preserved in read-only history for `COMPLETED` enrollments |
| `SUBMITTED` \| `LATE` \| `RETURNED` -> `GRADED` \| `RETURNED` | Active `OfferingInstructor` (`assignments.grade`) | Period `ACTIVE` (not `COMPLETED`/`ARCHIVED`); `0 <= score <= maxScore` | Editable by teacher while period `ACTIVE`; `RETURNED` may permit student resubmit if configured | Yes (`gradedAt`, `gradedByTeacherId`) | Preserved permanently |

---

## 8. Assessments (`TeacherAssessmentStatus`) & Assessment Results (`TeacherAssessmentScoreEntryStatus`)

### 8.1 Assessments (`'DRAFT' | 'PUBLISHED' | 'CLOSED' | 'CANCELLED'`)
| Transition | Actor & Permission | Preconditions | Reversible? | Audit Required? | Historical Preservation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(new)` -> `DRAFT` | Active `OfferingInstructor` (`assessments.create`) | Period `PLANNED` or `ACTIVE` (`COMPLETED`/`ARCHIVED` -> `409`) | Yes | Yes (`createdByTeacherId`) | Hidden from Students |
| `(new)` -> `PUBLISHED` or `DRAFT -> PUBLISHED` | Active `OfferingInstructor` (`assessments.create` / `assessments.update`) | **Decision F Mandatory**: Period **`ACTIVE`** (`PLANNED` -> `409`; `COMPLETED`/`ARCHIVED` -> `409`) | Metadata status `PUBLISHED <-> CLOSED`; `CANCELLED` per policy | Yes | Visible to Students (scores still hidden until `resultsPublished === true`) |
| `resultsPublished`: `false -> true` (First Publication) | Active `OfferingInstructor` (`assessments.grade` / `.update` per service) | Period `ACTIVE`; assessment not `DRAFT`/`CANCELLED`. **Latches `hasResultsEverBeenPublished = true` permanently** | Visibility toggle `resultsPublished: true -> false` allowed; latch NEVER resets (`teacher-portal.types.ts:302-307`) | Yes (`resultsPublishedByTeacherId`, `resultsPublishedAt`) | Exposes `ownResult` to enrolled Students (`ACTIVE` & `COMPLETED`) |
| `DELETE` (`DRAFT` only) | Active `OfferingInstructor` (`assessments.delete`) | `status === 'DRAFT' && !hasResultsEverBeenPublished` (allowed even if period later locked per `Step 7.8F` / `teacher-owner-isolation` Test F!) | No | Yes | Only ungraded unpublished drafts |

### 8.2 Assessment Results (`'UNGRADED' | 'SCORED' | 'ABSENT' | 'EXEMPT'`)
| Operation | Actor & Permission | Preconditions | Audit & History Rules |
| :--- | :--- | :--- | :--- |
| Initial / Pre-Publication Score Entry (`PUT .../grades`) | Active `OfferingInstructor` (`assessments.grade`) | Period **`ACTIVE`**, `assessment.isGradesEditable === true`, score in `[0, maxScore]` (`2` decimals max) when `entryStatus === 'SCORED'` (`null` for `UNGRADED`/`ABSENT`/`EXEMPT`) | Writes revision log (`wasPostPublicationCorrection: false` if change tracking active; `correctionReason` optional before publication) |
| Post-Publication Score Modification | Active `OfferingInstructor` (`assessments.grade`) | Period **`ACTIVE`**, `hasResultsEverBeenPublished === true`, **mandatory `correctionReason` (`5–300` chars)** | **Mandatory atomic insert into `TeacherAssessmentGradeRevision`** (`wasPostPublicationCorrection: true`, previous/new status, score, remarks, `correctionReason`, `changedByTeacherId`, `changedAt`) |

---

## 9. Attendance Sessions & Records (`TeacherAttendanceStatus`)

**Enum**: `'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED'` (`teacher-portal.types.ts:462`).

| Transition | Actor & Permission | Preconditions | Reversible? | Audit Required? | Historical Preservation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(new)` -> Submitted Session (`POST /lms/attendance`) | Active `OfferingInstructor` (`attendance.create`) | **Decision F Mandatory**: Period **`ACTIVE`** (`PLANNED`/`COMPLETED`/`ARCHIVED` -> `409`); `attendanceDate <= schoolToday` (server clock); every `ACTIVE` eligible student marked; unique `(tenantId, offeringId, attendanceDate)` | Editable during `ACTIVE` term via `PATCH` (or post-completion via authorized exceptional process per `PROD-04`) | Yes (`createdByTeacherId`, `submittedAt`) | Records linked to `(sessionId, enrollmentId)` preserved across future section transfers & enrollment completion |
| Ordinary Correction in `ACTIVE` Term (`PATCH /lms/attendance/:sessionId`) | Active `OfferingInstructor` (`attendance.update`) | **`PROD-04` Approved**: Bound academic term & year **`ACTIVE`** under lock (`COMPLETED`/`ARCHIVED`/`PLANNED` -> `409`); **mandatory `correctionReason` (`5–300` chars)**; `>= 1` status or note change *(DTO `isEditable` is strictly a derived read-only UI hint, never a substitute for term validation)* | Re-correctable during `ACTIVE` term (each edit logs new revision) | **Mandatory atomic insert into Class 1 `attendance_revisions`** (`correction_mode = 'ACTIVE_TERM_TEACHER'`, before/after status & notes, reason, actor, timestamp) | Prior status/notes never overwritten silently; complete chronological revision log retained permanently |
| Post-Completion Exceptional Correction *(Separate Contract Required — Release 2 / Extension)* | Separately contracted elevated authority (ordinary `TEACHER` blocked `409`!) | **`PROD-04` Approved**: Academic term `COMPLETED`/`ARCHIVED`; requires dedicated authorized exceptional workflow & mandatory audit reason (exact permission/endpoint intentionally deferred cleanly rather than invented) | Audited exception | **Mandatory atomic insert into Class 1 `attendance_revisions`** (`correction_mode = 'POST_COMPLETION_EXCEPTION'`, before/after snapshot, reason, actor, timestamp) | Preserves original creation facts, active-term edits, and exceptional post-completion audit separately |

---

## 10. Announcements (`TeacherAnnouncementStatus`)

**Enum**: `'DRAFT' | 'PUBLISHED' | 'ARCHIVED'` (`teacher-portal.types.ts:658`).

| Transition | Actor & Permission | Preconditions | Reversible? | Audit Required? | Historical Preservation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(new)` -> `DRAFT` | Active `OfferingInstructor` (`announcements.create` + `.read` per service) | Period `PLANNED` or `ACTIVE` (`COMPLETED`/`ARCHIVED` -> `409`) | Yes | Yes | Hidden from Students |
| `(new)` / `DRAFT` -> `PUBLISHED` | Active `OfferingInstructor` (`announcements.publish` / `.create`) | **Decision F Mandatory**: Period **`ACTIVE`** (`PLANNED` -> `409`; `COMPLETED`/`ARCHIVED` -> `409`) | Editable (if `supportsRevisionHistory === true` -> sets `isEdited = true`) or Archivable | Yes (`publishedByTeacherId`, revision history required before allowing published edits) | Shared to Student `/student/announcements` |
| `PUBLISHED` -> `ARCHIVED` | Active `OfferingInstructor` (`announcements.update` / `.delete`? Check policy — service uses `archiveMyAnnouncement`) | Currently `PUBLISHED`; period open (`not COMPLETED/ARCHIVED`) | **Decision Required** (`ARCHIVED -> PUBLISHED` restore?) | Yes (`archivedByTeacherId`, `archivedAt`) | Hidden from active Student feed while retained for audit |
| `DELETE` (`DRAFT` only) | Active `OfferingInstructor` (`announcements.delete`) | `status === 'DRAFT'` | No | Yes | Drafts only |

---

## 11. Payments (`PaymentStatus`) & Fee Assignments (`FeeAssignmentStatus`)

**Payment Enum**: `'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED'`  
**Fee Enum**: `'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'WAIVED'`

| Transition | Actor & Permission | Preconditions | Reversible? | Audit Required? | Historical Preservation & Financial Invariant |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `(new)` -> `PENDING_VERIFICATION` (`POST /finance/payments`) | `SCHOOL_ACCOUNTANT` (`payments.create`) | Student in tenant; `amountMinor > 0` integer; optional `feeAssignmentId` belongs to `(tenantId, studentId)` & status in `['UNPAID', 'PARTIALLY_PAID', 'OVERDUE']`; partial/due-date & anti-overpayment checks pass; `Idempotency-Key` verified | Finalized only via Verify or Reject | Yes (`createdByUserId`, `submittedAt`) | **Does NOT reduce `outstandingBalanceMinor` yet** (`totalPendingPaymentsMinor` increases) |
| `PENDING_VERIFICATION` -> `VERIFIED` (`POST .../verification` `APPROVE`) | `SCHOOL_ACCOUNTANT` (`payments.verify` **only**) | Row locked (13-step `students -> fee_assignments ASC -> payments ASC` sequence), still `PENDING_VERIFICATION`, overpayment rejected (`PROD-01` approved) | **Terminal** (future `payments.refund` deferred to Release 2) | Yes (`reviewedBy`, `reviewedAt`, optional `decisionNote`) | **Authoritatively reduces `outstandingBalanceMinor`**; recalculates linked `FeeAssignment.status` (`PARTIALLY_PAID` or `PAID`) inside same DB transaction |
| `PENDING_VERIFICATION` -> `REJECTED` (`POST .../verification` `REJECT`) | `SCHOOL_ACCOUNTANT` (`payments.reject` **only**) | Row locked, still `PENDING_VERIFICATION`, **mandatory non-blank `note` (`rejectionReason`)** | **Terminal** (`PROD-09` approved Release 1 baseline: cashier submits replacement `POST /finance/payments`) | Yes (`reviewedBy`, `reviewedAt`, `rejectionReason`) | Preserved permanently in Student & Accountant payment history (`totalRejectedPaymentsMinor`); balance unaffected |
| `FeeAssignment`: `UNPAID` \| `OVERDUE` <-> `PARTIALLY_PAID` -> `PAID` | System on Payment `APPROVE` (or overdue job) | Server recomputes `paidVerifiedMinor` vs `totalAmountMinor` & `dueDate` | `PAID` terminal unless future refund/adjustment policy | Yes (payment verification audit) | Permanent financial obligation ledger |
| `FeeAssignment` -> `WAIVED` | **Decision Required** (Administrative fee waiver workflow/permission not yet built in UI) | Zero conflicting verified overpayments | **Decision Required** | Mandatory audit log | Excluded from student `totalAssignedFeesMinor` (`student-portal-service.ts:4570`) |

---

## 12. School Onboarding Lifecycle (`SchoolOnboardingStatus` — Approved Decision `C3`)

**Canonical Database Enum (`school_onboarding_states.onboarding_status`)**: `'NOT_STARTED' | 'INVITE_PENDING' | 'IN_PROGRESS' | 'READY' | 'LAUNCHED'`

**Explicit Database-to-Frontend Mapping Table (Must Not Silently Replace DB Values)**:

| Persisted DB State (`SchoolOnboardingStatus`) | Frontend Presentation State (`ProposedOnboardingStatus`) | Operational Scope / Known State Meaning |
| :--- | :--- | :--- |
| `NOT_STARTED` | `NOT_STARTED` | Tenant provisioned; onboarding steps have not begun. |
| `INVITE_PENDING` | `AWAITING_ACTIVATION` | Proposed UI label corresponding to persisted `INVITE_PENDING` state (exact trigger & acceptance rules remain **UNRESOLVED** pending workflow specification). |
| `IN_PROGRESS` | `IN_PROGRESS` | Onboarding milestones underway (`has_verified_domain`, `has_primary_admin`, `has_school_profile`, `has_academic_setup`, `has_published_website`). |
| `READY` | `READY_FOR_LAUNCH` | Onboarding prerequisites report ready (`isReadyToLaunch = true`). |
| `LAUNCHED` | `LAUNCHED` | Distinct persisted launch state (transition trigger and whether post-launch regression is permitted remain **UNRESOLVED**). |

### Unresolved / Proposed Transition Rules Requiring Product Owner Approval
*(Only the 5 persisted DB states and 5 DB-to-frontend mappings above are approved under `C3`. Do **not** invent transition triggers or automatically move schools from `READY` into `LAUNCHED` prior to explicit Product Owner specification)*:
1. **Unresolved (`PROPOSED` only)**: Exact milestone predicates, triggers, and precedence moving `NOT_STARTED -> INVITE_PENDING -> IN_PROGRESS -> READY` (e.g., whether sending a `PrimaryAdminInvitation` sets `INVITE_PENDING`, whether invite acceptance or domain verification takes precedence for `IN_PROGRESS`, and exact readiness gate across the five milestone booleans).
2. **Unresolved (`PROPOSED` only)**: Explicit authorizing actor, endpoint action, and preconditions required to transition `READY -> LAUNCHED` (and synchronization with `Tenant.status` `PROVISIONING -> ACTIVE`), as well as whether `LAUNCHED` is terminal or reversible.
3. **Unresolved (`PROPOSED` only)**: Regression rules when prerequisite states become unsatisfied after partial or full setup — specifically when a `PrimaryAdminInvitation` expires (`EXPIRED`) or is revoked (`REVOKED`), when a primary `Domain` is disabled/deactivated (`INACTIVE`) or unassigned, or when `SchoolWebsite` is unpublished (`UNPUBLISHED`).

---

## 13. Student Registration Source Preservation (`StudentRegistrationSource` — Approved Decision `C4`)

**Canonical Database & Frontend Enum**: `'ADMIN_CREATED' | 'PUBLIC_SELF_REGISTRATION' | 'INVITATION'`

- Every student record preserves its original creation provenance (`ADMIN_CREATED`, `PUBLIC_SELF_REGISTRATION`, or `INVITATION`) across database persistence, API serialization, and frontend parsing/rendering without collapsing sources together.
- Frontend parsers and services MUST reject unrecognized values cleanly (`502`) and MUST NOT infer `registration_source` from `roles` or current `StudentAccountStatus` (`PENDING_ACTIVATION` / `PENDING_APPROVAL` / `ACTIVE` / `SUSPENDED` / `REJECTED`).
- Self-service password reset (`E1`–`E3`) applies across `ACTIVE` `STUDENT` accounts uniformly regardless of `registration_source`, while remaining inactive (`403`/unaccepted at reset time via generic non-enumerating response) for `PENDING_ACTIVATION`, `PENDING_APPROVAL`, `SUSPENDED`, or `REJECTED` accounts.
