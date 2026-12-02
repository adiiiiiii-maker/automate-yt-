# NEXORA YouTube Studio — Firestore Security Specification

## 1. Data Invariants
1. **Strict Single-Tenant Ownership**: Every document in `/users/{userId}`, `/projects/{projectId}`, `/researchReports/{reportId}`, `/workflows/{workflowId}`, `/publishingHistory/{entryId}`, and `/activityLogs/{logId}` belongs exclusively to the verified user whose UID matches `uid` / `ownerId`.
2. **Verified Email Requirement**: All standard write operations require `request.auth != null && request.auth.token.email_verified == true`.
3. **Zero PII Exposure**: User emails, OAuth secrets, and API keys are never persisted in publicly readable Firestore documents. `/users/{userId}` is readable and writable strictly by `userId == request.auth.uid`.
4. **Immutable Ownership & Timestamps**: `ownerId` / `uid` and `createdAt` can never be modified after creation. `createdAt == request.time` on create; `updatedAt == request.time` on update.
5. **Terminal State Protection**: Once a `PublishingEntry` reaches `status == 'published'` or a `StudioProject` reaches `status == 'published'`, its published status and `youtubeVideoId` are locked from non-admin downgrade.
6. **Strict Schema & Size Guards**: Every document enforces `hasAll` and `hasOnly` on create, `affectedKeys().hasOnly(...)` on action-based updates, `isValidId()` on single-doc path variables, `.size()` bounds on every string and array, and element type checks on non-empty arrays.
7. **Secure List Queries**: Every `allow list` explicitly checks `resource.data.ownerId == request.auth.uid` with zero `get()`/`exists()` calls.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection** (`projects` create): Adding `isAdmin: true` alongside valid fields -> MUST DENY.
2. **Identity Spoofing** (`projects` create): Setting `ownerId: "victim-uid"` as `"attacker-uid"` -> MUST DENY.
3. **Unverified Email Write** (`users` create): Writing valid settings when `email_verified: false` -> MUST DENY.
4. **Path ID Poisoning** (`projects` create): Using a 200-char or symbol-injected document ID (`"../admin$1"`) -> MUST DENY.
5. **Timestamp Forgery** (`researchReports` create): Providing a client backdated `createdAt` instead of `request.time` -> MUST DENY.
6. **Cross-Tenant Read** (`users` get): User B reading `/users/userA` -> MUST DENY.
7. **Unfiltered Collection Scrape** (`projects` list): Querying `/projects` without matching `ownerId == request.auth.uid` -> MUST DENY.
8. **Immutable Owner Mutation** (`workflows` update): Updating `ownerId` to another UID -> MUST DENY.
9. **Terminal State Rollback** (`publishingHistory` update): Mutating a `published` entry back to `pending_approval` -> MUST DENY.
10. **Array Overflow DoW** (`projects` create): Passing 50 tags (exceeding max 30) -> MUST DENY.
11. **Value Type Poisoning** (`users` update): Setting `geminiCallsCount: "999999"` (string instead of int) -> MUST DENY.
12. **Audit Log Tampering** (`activityLogs` update/delete): Attempting to modify or erase a historical activity log entry -> MUST DENY.
