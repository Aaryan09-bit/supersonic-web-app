import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { UserRole } from '../types.ts';

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

export interface SessionPayload {
  userId: number;
  role: UserRole;
  username: string;
  studentId?: number | null;
  teacherId?: number | null;
  exp: number;
}

export interface AuthedRequest extends Request {
  session?: SessionPayload;
}

/**
 * Hashes a password with Node's crypto.scryptSync and a 16-byte random salt.
 * Prefer hashPasswordAsync on request paths to keep the event loop non-blocking.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Non-blocking password hashing on libuv worker thread pool.
 */
export function hashPasswordAsync(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(`scrypt$${salt}$${derivedKey.toString('hex')}`);
    });
  });
}

/**
 * Verifies a plaintext password against a stored scrypt hash using timing-safe comparison.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, hexKey] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hexKey, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * Non-blocking password verification on libuv worker thread pool.
 * Prevents 500 simultaneous logins from stalling the main event loop.
 */
export function verifyPasswordAsync(
  password: string,
  storedHash: string
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    if (!storedHash || !storedHash.startsWith('scrypt$')) {
      resolve(false);
      return;
    }
    const parts = storedHash.split('$');
    if (parts.length !== 3) {
      resolve(false);
      return;
    }
    const [, salt, hexKey] = parts;
    const expected = Buffer.from(hexKey, 'hex');
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) {
        reject(err);
        return;
      }
      if (derived.length !== expected.length) {
        resolve(false);
        return;
      }
      resolve(crypto.timingSafeEqual(derived, expected));
    });
  });
}

/**
 * Signs a compact HMAC-SHA256 Bearer session token.
 */
export function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

/**
 * Verifies an HMAC-SHA256 Bearer session token and returns its payload or null.
 */
export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, providedSig] = token.split('.');
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SessionPayload;
    if (!parsed.userId || !parsed.role || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Generates a deterministic HMAC-SHA256 access signature bound to (scope, resourceId, adminId)
 * so uploaded files (question images, branding assets) cannot be enumerated or accessed across
 * admin workspaces by guessing IDs.
 */
export function signResourceAccessToken(
  scope: string,
  resourceId: string | number,
  adminId: number
): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${scope}:${String(resourceId)}:${Number(adminId)}`)
    .digest('base64url')
    .slice(0, 32);
}

/**
 * Verifies a resource access signature using timing-safe comparison.
 */
export function verifyResourceAccessToken(
  scope: string,
  resourceId: string | number,
  adminId: number,
  providedSig: string | null | undefined
): boolean {
  if (!providedSig || typeof providedSig !== 'string') return false;
  const expected = signResourceAccessToken(scope, resourceId, adminId);
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export interface AuthFailureAuditEvent {
  req: AuthedRequest;
  reason: string;
  requiredRoles?: UserRole[];
  statusCode: 401 | 403;
}

type AuthAuditHandler = (event: AuthFailureAuditEvent) => void;
let authAuditHandler: AuthAuditHandler | null = null;

export function setAuthAuditHandler(handler: AuthAuditHandler) {
  authAuditHandler = handler;
}

export function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    // Log unauthenticated attempts against protected portal/API endpoints (ignore harmless /auth/me check)
    if (authAuditHandler && !req.originalUrl.includes('/auth/me')) {
      authAuditHandler({
        req,
        reason: `Unauthenticated ${req.method} request to ${req.originalUrl}`,
        statusCode: 401,
      });
    }
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const session = verifySessionToken(token);
  if (!session) {
    if (authAuditHandler) {
      authAuditHandler({
        req,
        reason: `Invalid or expired session token on ${req.method} ${req.originalUrl}`,
        statusCode: 401,
      });
    }
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  req.session = session;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.session) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.session.role)) {
      if (authAuditHandler) {
        authAuditHandler({
          req,
          reason: `Role "${req.session.role}" attempted unauthorized ${req.method} access to ${req.originalUrl} (requires ${roles.join(' or ')})`,
          requiredRoles: roles,
          statusCode: 403,
        });
      }
      res.status(403).json({
        error: `Access denied. This resource requires ${roles.join(' or ')} privileges.`,
      });
      return;
    }
    next();
  };
}

