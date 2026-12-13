# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Default Deny**: Every unmatched path in `/databases/{database}/documents` is unconditionally denied (`allow read, write: if false`).
2. **Verified Admin-Only Audit Trail (`/activityLogs/{logId}`)**:
   - Only verified institute administrators (`isAdmin()`) may create, fetch (`get`), or list (`list`) documents in `/activityLogs`.
   - `allow list` strictly enforces `resource.data.ownerId == request.auth.uid` so queries cannot be forged to scrape another owner's audit stream.
   - Audit logs are **strictly immutable**: `allow update: if false;` and `allow delete: if false;`.
   - Every created document must match all 16 required keys with `hasAll` + `hasOnly` (preventing shadow fields), strictly validate `ownerId == request.auth.uid`, enforce all `maxLength`, `enum`, and regex bounds from `firebase-blueprint.json`, and require `createdAt == request.time`.
3. **Existing Collections Preserved**:
   - `/admins/{adminId}`: Verified admin creation/update of `displayName` only; `uid` and `createdAt` immutable.
   - `/instituteSnapshots/{snapshotId}`: Admin-only owner-scoped snapshots with `syncedAt == request.time`.
   - `/announcements/{announcementId}`: Verified read/list restricted to allowed audiences; admin-only create/update/delete.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Audit Read**: `GET /activityLogs/sql_1` with `auth = null`.
2. **Unverified Admin Email Spoof**: `CREATE /activityLogs/sql_1` with `email = "aghanghas08@gmail.com"`, `email_verified = false`.
3. **Non-Admin Student/Teacher List Scrape**: `LIST /activityLogs` by verified non-admin UID.
4. **Owner Spoofing on Create**: `CREATE /activityLogs/sql_2` where `ownerId != request.auth.uid`.
5. **Shadow Field Injection**: `CREATE /activityLogs/sql_3` containing extra ghost key `isSuperAdmin: true`.
6. **Client Timestamp Forgery**: `CREATE /activityLogs/sql_4` where `createdAt` is a backdated client timestamp (`!= request.time`).
7. **ID Poisoning**: `CREATE /activityLogs/../../evil$id` or 200-char doc ID failing `isValidId(logId)`.
8. **Enum Poisoning (`actionType`)**: `CREATE /activityLogs/sql_5` with `actionType: "DROP_TABLE"`.
9. **Enum Poisoning (`actorRole`)**: `CREATE /activityLogs/sql_6` with `actorRole: "root"`.
10. **Denial-of-Wallet Oversized String**: `CREATE /activityLogs/sql_7` with `details` length > 1000 chars.
11. **Audit Log Tampering (Update)**: `UPDATE /activityLogs/sql_1` attempting to alter `details` or `action` even as Admin.
12. **Audit Log Deletion (Delete)**: `DELETE /activityLogs/sql_1` attempting to erase audit history even as Admin.
