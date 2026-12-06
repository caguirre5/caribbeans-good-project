# Portal role management

The portal now uses three platform roles in `users/{uid}.roles`:

- `developer` manages portal owners, and can also manage administrators.
- `owner` manages administrators. Granting Owner also adds `admin` for compatibility with existing portal checks. Removing Owner keeps Admin; remove Admin separately if required.
- `admin` manages existing portal operations and cannot assign privileged roles.

Company membership roles in `companies/{id}/members/{uid}` are separate and do not grant platform access.

## Required Firestore rule update

The complete replacement rules are in [firestore-with-samples.rules](./firestore-with-samples.rules), including the user security helpers and the `/users/{userId}` block. Use this file as the single source of truth. Do not keep a second broad `allow write: if request.auth != null`: Firestore combines allow clauses with OR, which would bypass these restrictions.

The user write policy is:

- Signup creates only the caller's own inactive account, with `roles: ['user']`, the authenticated UID/email, and the fields currently submitted by Signup/Login. It cannot set groups, company membership, privileged roles, or approval.
- Users can update only their own ordinary profile fields. Email, UID, roles, groups, company IDs, activation, and verification cannot be edited through profile updates. The free-text `company` profile field is not membership; `companyIds` is protected.
- The existing self-delete flow can mark the caller's account `disabled: true` before deleting Firebase Auth. It cannot re-enable the account or delete another Firestore profile.
- Admins/developers can manage the existing profile, group, company, activation and ordinary User/Roaster fields, but cannot use that path to change Developer/Owner/Admin roles or identity fields.
- Only Developer can grant/revoke Owner; Developer or Owner can grant/revoke Admin. Role changes cannot modify other fields, target the actor, or modify a Developer's roles. Owner cannot modify another Owner's roles. New privileged grants require an active target; Owner must retain Admin.
- Admins/developers can delete only other non-privileged Firestore profiles. Remove privileged roles through their authorized tool first. Developer cannot be assigned or removed from a browser; bootstrap it through trusted server/console access.

Other collection rules remain unchanged. Owners created through this tool also have `admin`, so existing `isAdmin()` rules continue to work. `/systemLogs` must allow creation by admins and developers: role changes and their success log are committed in one transaction. The admin custom claim check uses a safe default when the claim is absent.

For signup compatibility, the existing Firestore `emailVerified: true` marker is still accepted. It is not proof of Firebase Auth email verification and must not be used as an authorization claim. User reads remain available to signed-in accounts as in the supplied rules; this change is not a full privacy audit of the other collections.

Publish these changes in the project's Firestore Rules console before relying on the role restrictions. This repository does not contain the deployed Firestore rules or their deployment configuration. No live rules are changed by the frontend build.

## Backend compatibility

The role tool updates Firestore, not Firebase Auth custom claims. This matches the portal's current Firestore role checks. The external Express backend is not included in this repository. If its admin middleware uses only custom claims, update it to recognize the current `users/{uid}.roles` containing `admin` (Owner receives it automatically). Verify `/api/users/{uid}/role` only accepts roles that the authenticated actor may manage, and `/api/users/{uid}/delete` cannot delete a protected account. Firebase Admin SDK writes bypass Firestore rules.

Do not revoke or remove an existing Auth `admin` custom claim by editing only this UI: Firestore cannot change that claim. If an account uses one, it must also be revoked by the backend before server-side admin access is removed.

## Local authorization tests

With Firebase CLI and Java 21+ available, run the following command from the repository root. The configuration uses a demo project and loopback-only Firestore emulator, not the production Firebase project. The test suite refuses to run without the emulator environment variable.

```powershell
firebase --config firebase.rules-test.json --project demo-caribbean-rules emulators:exec --only firestore "node --test tests/firestoreUsers.emulator.test.mjs"
```

These tests exercise the actual rules, including signup, self-escalation denial, company/group changes, managed roles with atomic logging, and protected deletion. The existing `tests/portalRoles.test.cjs` tests validate the frontend transaction logic separately.

## Manual verification after publishing rules

1. With the existing developer account, open **Developer > Owners**. Grant Owner to an active account. Verify `owner` and `admin` appear without removing its other roles, and a success log appears.
2. Sign in as that Owner. Open **Admin > Administrators**. Grant and revoke Admin on an ordinary active user.
3. An ordinary Admin must not see Administrators or Developer, and attempts to add `owner`, `developer` or `admin` directly to a user document must fail.
4. An Owner must not be able to grant Owner or change an Owner/Developer account's roles.
5. Confirm profile editing, signup, groups, and ordinary operations still work. Confirm company `owner` members do not gain platform permissions.
6. Verify changing a role in another session updates the portal navigation, and failed role changes do not display a success message.
7. From an ordinary account, directly attempt to change `roles`, `groups`, `companyIds`, `isActive`, `email`, `uid`, or another user's profile. All must be rejected. Test creation with privileged roles, approval or company/group fields too.
