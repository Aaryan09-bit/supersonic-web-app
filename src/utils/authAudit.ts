import type { AuditActionType, AuditStatus } from './auditTrail.ts';

export type AuthFailureReason =
  | 'unknown_account'
  | 'invalid_password'
  | 'account_deactivated'
  | 'admin_unclaimed'
  | 'invalid_portal'
  | 'missing_credentials'
  | 'rate_limited'
  | 'invalid_google_token'
  | 'unverified_google_email'
  | 'unauthorized_google_account'
  | 'admin_claim_rejected';

export type AuthMethod = 'password' | 'google_oauth' | 'admin_claim';

export interface MatchedAuthUser {
  id: number;
  username: string;
  fullName: string;
  role: string;
  code?: string | null;
}

export interface FailedLoginAuditInput {
  portal: string;
  authMethod: AuthMethod;
  attemptedIdentifier?: string | null;
  reason: AuthFailureReason;
  matchedUser?: MatchedAuthUser | null;
  timestamp?: string;
  httpStatus?: number;
  retryAfterSeconds?: number;
  attemptCount?: number;
}

export interface FailedLoginAuditPayload {
  actor: {
    userId: number | null;
    name: string;
    identifier: string;
    role: string;
  };
  actionType: AuditActionType;
  action: string;
  module: 'Authentication';
  entityType: 'user';
  entityId: number | null;
  entityLabel: string;
  details: string;
  status: AuditStatus;
  createdAt: string;
  afterData: Record<string, unknown>;
}

const VALID_PORTALS = new Set(['admin', 'teacher', 'student']);

function normalizeIdentifier(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || '(empty)';
}

function normalizePortal(raw?: string | null): string {
  const lowered = String(raw ?? '').trim().toLowerCase();
  return VALID_PORTALS.has(lowered) ? lowered : 'unknown';
}

function describeFailure(
  reason: AuthFailureReason,
  portalLabel: string,
  attemptedIdentifier: string,
  matchedUser?: MatchedAuthUser | null,
  retryAfterSeconds?: number
): {
  actionType: AuditActionType;
  action: string;
  status: AuditStatus;
  details: string;
} {
  const targetLabel = matchedUser
    ? `${matchedUser.code || matchedUser.username} (ID #${matchedUser.id})`
    : attemptedIdentifier;

  switch (reason) {
    case 'unknown_account':
      return {
        actionType: 'LOGIN_FAILED',
        action: 'Failed Login Attempt',
        status: 'failed',
        details: `Failed sign-in to ${portalLabel} Portal — unknown account identifier "${attemptedIdentifier}".`,
      };
    case 'invalid_password':
      return {
        actionType: 'LOGIN_FAILED',
        action: 'Failed Login Attempt',
        status: 'failed',
        details: `Incorrect password entered for ${portalLabel} account "${targetLabel}" (input: "${attemptedIdentifier}").`,
      };
    case 'account_deactivated':
      return {
        actionType: 'LOGIN_FAILED',
        action: 'Blocked Login (Deactivated Account)',
        status: 'denied',
        details: `Sign-in denied for deactivated ${portalLabel} account "${targetLabel}".`,
      };
    case 'admin_unclaimed':
      return {
        actionType: 'LOGIN_FAILED',
        action: 'Failed Login (Unclaimed Admin)',
        status: 'failed',
        details: `Admin sign-in attempted for "${targetLabel}" before initial administrator password setup.`,
      };
    case 'invalid_portal':
      return {
        actionType: 'LOGIN_FAILED',
        action: 'Failed Login (Invalid Portal)',
        status: 'failed',
        details: `Sign-in rejected due to invalid portal selection for identifier "${attemptedIdentifier}".`,
      };
    case 'missing_credentials':
      return {
        actionType: 'LOGIN_FAILED',
        action: 'Failed Login (Missing Credentials)',
        status: 'failed',
        details: `Incomplete ${portalLabel} Portal login submission for identifier "${attemptedIdentifier}".`,
      };
    case 'rate_limited':
      return {
        actionType: 'LOGIN_FAILED',
        action: 'Login Rate Limit Exceeded',
        status: 'denied',
        details: `Blocked repeated ${portalLabel} Portal sign-in attempts for identifier "${attemptedIdentifier}"${
          retryAfterSeconds ? ` (retry after ${retryAfterSeconds}s)` : ''
        }.`,
      };
    case 'invalid_google_token':
      return {
        actionType: 'LOGIN_FAILED',
        action: 'Failed Google Admin Sign-In',
        status: 'failed',
        details: 'Admin Google Sign-In rejected due to an invalid or expired Firebase ID token.',
      };
    case 'unverified_google_email':
      return {
        actionType: 'LOGIN_FAILED',
        action: 'Blocked Unverified Google Sign-In',
        status: 'denied',
        details: `Admin Google Sign-In rejected because account "${attemptedIdentifier}" does not have a verified email.`,
      };
    case 'unauthorized_google_account':
      return {
        actionType: 'UNAUTHORIZED',
        action: 'Unauthorized Google Admin Sign-In',
        status: 'denied',
        details: `Google account "${attemptedIdentifier}" attempted Admin Portal sign-in without administrator authorization.`,
      };
    case 'admin_claim_rejected':
      return {
        actionType: 'LOGIN_FAILED',
        action: 'Rejected Admin Setup Attempt',
        status: 'denied',
        details: `Administrator first-run setup rejected for "${attemptedIdentifier}".`,
      };
  }
}

/**
 * Builds a consistent, non-secret, timestamped audit record for any failed authentication attempt.
 * Strictly omits passwords, hashes, and bearer/ID tokens while capturing exact timestamp and user identifier.
 */
export function buildFailedLoginAuditPayload(
  input: FailedLoginAuditInput
): FailedLoginAuditPayload {
  const timestamp = input.timestamp || new Date().toISOString();
  const portal = normalizePortal(input.portal);
  const portalLabel =
    portal === 'unknown' ? 'UNKNOWN' : portal.toUpperCase();
  const attemptedIdentifier = normalizeIdentifier(input.attemptedIdentifier);
  const matched = input.matchedUser ?? null;

  const actorIdentifier = matched
    ? normalizeIdentifier(matched.code || matched.username || `USR-${matched.id}`)
    : attemptedIdentifier;

  const actorRole = matched
    ? matched.role
    : VALID_PORTALS.has(portal)
    ? portal
    : 'anonymous';

  const actorName = matched
    ? matched.fullName || matched.username
    : attemptedIdentifier === '(empty)'
    ? 'Anonymous Visitor'
    : attemptedIdentifier;

  const meta = describeFailure(
    input.reason,
    portalLabel,
    attemptedIdentifier,
    matched,
    input.retryAfterSeconds
  );

  const afterData: Record<string, unknown> = {
    event: 'failed_login',
    timestamp,
    portal,
    authMethod: input.authMethod,
    reason: input.reason,
    attemptedIdentifier,
    matchedUserId: matched ? matched.id : null,
    matchedUserIdentifier: matched ? actorIdentifier : null,
    matchedUserRole: matched ? matched.role : null,
    accountFound: Boolean(matched),
  };

  if (typeof input.httpStatus === 'number') {
    afterData.httpStatus = input.httpStatus;
  }
  if (typeof input.retryAfterSeconds === 'number') {
    afterData.retryAfterSeconds = input.retryAfterSeconds;
  }
  if (typeof input.attemptCount === 'number') {
    afterData.attemptCount = input.attemptCount;
  }

  return {
    actor: {
      userId: matched ? matched.id : null,
      name: actorName.slice(0, 120),
      identifier: actorIdentifier.slice(0, 120),
      role: actorRole,
    },
    actionType: meta.actionType,
    action: meta.action,
    module: 'Authentication',
    entityType: 'user',
    entityId: matched ? matched.id : null,
    entityLabel: matched
      ? `${matched.fullName} (${actorIdentifier})`
      : attemptedIdentifier,
    details: meta.details,
    status: meta.status,
    createdAt: timestamp,
    afterData,
  };
}
