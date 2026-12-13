# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants

1. **Private User Workspace Isolation**: `/users/{userId}` and `/users/{userId}/workspace/{sectionId}` are strictly restricted to the verified owner (`request.auth.uid == userId && request.auth.token.email_verified == true`). Workspace section IDs are bounded to `['core', 'dayLogs', 'goalsAndCycle', 'dailyPlans', 'connectedApps']`.
2. **Master Gate & Shared Hub Access**: `/sharedHubs/{hubId}` is accessible ONLY to its verified `ownerId` or verified emails explicitly listed in `collaboratorEmails` (`request.auth.token.email_verified == true && request.auth.token.email in existing().collaboratorEmails`). Blanket `isSignedIn()` reads or unscoped `list` queries are forbidden.
3. **Collaborator Tiering**: Only the hub `ownerId` (Tier 1) can create, delete, or change `collaboratorEmails` or `title` on `/sharedHubs/{hubId}`. Verified collaborators (Tier 2) can only update the computed sync summary fields (`aiSummaryText`, `monthlySummary`, `updatedAt`) when pushing goal changes.
4. **Master Gate on Subcollection Goals**: `/sharedHubs/{hubId}/goals/{goalId}` always checks the parent `/sharedHubs/{hubId}` via `get()` on single-document operations (`get`, `create`, `update`, `delete`) and `list` (request-constant lookup keyed on bound `hubId`).
5. **Immutable Identity & Server Timestamps**: `ownerId`, `hubId`, `goalId`, and `createdAt` cannot change after creation; `createdAt` and `updatedAt` must equal `request.time`.

## 2. Dirty Dozen Adversarial Payloads (Expected: `PERMISSION_DENIED`)

1. Unauthenticated read/write to `/sharedHubs/{hubId}` or `/sharedHubs/{hubId}/goals/{goalId}`.
2. Spoofed `ownerId` on `/sharedHubs/{hubId}` create (`ownerId != request.auth.uid`).
3. Unverified email (`email_verified == false`) attempting collaborator read/write even if email matches `collaboratorEmails`.
4. Non-collaborator authenticated user attempting `get` or `list` on `/sharedHubs`.
5. Oversized `collaboratorEmails` array (`size > 10`) or oversized element string (`size > 160`).
6. Non-owner collaborator attempting Tier 1 update (`affectedKeys` includes `collaboratorEmails` or `title`).
7. Shadow/ghost field injection (`isAdmin: true`) on create or update of `SharedGoalHub` or `SharedGoalItem`.
8. Resource poisoning: document ID `{hubId}` or `{goalId}` exceeding 128 chars or containing invalid characters (`../`).
9. Type confusion on `SharedGoalItem` (`progressPercent: "100"`, negative `totalSteps`, or `aiSummaryText` > 24000 chars).
10. Invalid `appSource` enum (`appSource: "hacked_app"`) or invalid `effortLevel` (`"extreme"`).
11. Timestamp forgery (`createdAt` or `updatedAt` set to client timestamp instead of `request.time`).
12. Mutating `ownerId`, `hubId`, or `createdAt` during an `update` on `/sharedHubs/{hubId}/goals/{goalId}`.
