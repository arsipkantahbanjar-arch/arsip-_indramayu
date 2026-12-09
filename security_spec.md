# Security Specification — ARSIP MANIS (Firestore)

## 1. Data Invariants
1. **Identity & Privilege Integrity**: Users cannot self-assign `ADMIN_KANTOR` or `PETUGAS_ARSIP` roles on registration unless their verified Google email is the bootstrapped admin email (`arsipkantahbanjar@gmail.com`) or matches an active `staff_invites` record created by `ADMIN_KANTOR`. Users cannot modify their own `roleCode`, `isActive`, `isDemo`, `uid`, or `nip`.
2. **PII Isolation**: User profiles (`/users/{userId}`) containing `email`, `phone`, and `nip` can only be read (`get`) by the profile owner or an officer (`ADMIN_KANTOR` / `PETUGAS_ARSIP`), and listed only by officers. Public QR verification (`/document_verifications/{token}`) allows single-document `get` only (`allow list: if false`) and never exposes `email`, `phone`, or `nip`.
3. **Archive Ownership & Status Transitions**: Only officers (`ADMIN_KANTOR` / `PETUGAS_ARSIP`) may create, edit, soft-delete, or change availability status on `/archives/{archiveId}`. Borrowers cannot directly mutate archive availability.
4. **Loan Lifecycle & Terminal Locking**: Loan requests (`/loan_requests/{loanId}`) created by a user must set `borrowerId == request.auth.uid` and initial status `DRAFT` or `MENUNGGU_PERSETUJUAN`. Terminal statuses (`SELESAI`, `DITOLAK`, `DIBATALKAN`) cannot be modified except by `ADMIN_KANTOR`.
5. **Borrower Query Enforcement**: `allow list` on `/loan_requests`, `/loan_items`, `/loan_transactions`, `/return_transactions`, `/return_items`, and `/loan_documents` restricts non-officers to `resource.data.borrowerId == request.auth.uid`.
6. **Temporal & Structural Integrity**: Document IDs must pass `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars). `createdAt` and `updatedAt` timestamps must match `request.time`. All strings enforce explicit `.size()` bounds, and writes enforce strict key allowlists (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update).
7. **Immutable Audit Trail & Transactions**: `/audit_logs` and `/loan_transactions` cannot be updated or deleted by regular users (only `ADMIN_KANTOR` may clean up demo loan transactions).

## 2. The "Dirty Dozen" Attack Payloads
1. **Privilege Escalation on Create (`users/{uid}`)**: Authenticated user attempts `{ uid, roleCode: "ADMIN_KANTOR", ... }` without invite or admin email -> `PERMISSION_DENIED`.
2. **Self-Promotion on Update (`users/{uid}`)**: Borrower updates own `/users/{uid}` with `{ roleCode: "PETUGAS_ARSIP" }` -> `PERMISSION_DENIED`.
3. **Ghost / Shadow Field Injection (`archives/{id}`)**: Officer creates archive with extra undocumented key `{ ..., shadowAdmin: true }` -> `PERMISSION_DENIED`.
4. **Unverified Email Spoofing**: Request with matching admin email where `request.auth.token.email_verified == false` -> `PERMISSION_DENIED`.
5. **Cross-Tenant PII Read (`users/{otherUid}`)**: Borrower attempts `get` on another user's profile -> `PERMISSION_DENIED`.
6. **Unfiltered Loan Scraping (`loan_requests`)**: Borrower runs `list` query on `loan_requests` without `where('borrowerId', '==', uid)` -> `PERMISSION_DENIED`.
7. **Status Shortcutting (`loan_requests/{id}`)**: Borrower updates own `DRAFT` loan directly to `SIAP_DIAMBIL` or `SEDANG_DIPINJAM` -> `PERMISSION_DENIED`.
8. **Terminal State Tampering (`loan_requests/{id}`)**: User attempts to revert `SELESAI` or `DITOLAK` loan back to `DRAFT` -> `PERMISSION_DENIED`.
9. **Archive Status Hijack (`archives/{id}`)**: Borrower attempts to set `archives/{id}` status to `TERSEDIA` -> `PERMISSION_DENIED`.
10. **ID Poisoning (`archives/{veryLongInvalidId}`)**: Write with document ID > 128 chars or containing invalid characters -> `PERMISSION_DENIED`.
11. **Timestamp Forgery (`loan_requests/{id}`)**: Client passes backdated `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
12. **Audit Log Tampering (`audit_logs/{id}`)**: User attempts to update or delete an existing audit log entry -> `PERMISSION_DENIED`.
