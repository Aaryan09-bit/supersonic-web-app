export type AuditActionType =
  | 'ADDED'
  | 'EDITED'
  | 'UPDATED'
  | 'DELETED'
  | 'RESTORED'
  | 'LOGIN'
  | 'LOGOUT'
  | 'LOGIN_FAILED'
  | 'UNAUTHORIZED'
  | 'PUBLISHED'
  | 'UPLOADED'
  | 'SUBMITTED'
  | 'RESET';

export type AuditStatus = 'success' | 'failed' | 'denied';

export interface AuditDiffEntry {
  field: string;
  label: string;
  beforeValue: string;
  afterValue: string;
  changeType: 'added' | 'removed' | 'modified' | 'unchanged';
}

const SENSITIVE_KEY_PATTERN =
  /password|passwd|pwd|secret|token|authorization|cookie|private[_-]?key|api[_-]?key|session[_-]?key/i;

const MAX_STRING_LENGTH = 1500;
const MAX_ARRAY_ITEMS = 60;
const MAX_DEPTH = 6;

/**
 * Recursively strips sensitive credential/token fields and binary buffers
 * before persisting before/after snapshots to the audit trail.
 */
export function sanitizeAuditSnapshot(
  value: unknown,
  depth = 0
): unknown {
  if (value === null || value === undefined) return null;
  if (depth > MAX_DEPTH) return '[Nested Data]';

  if (typeof value === 'string') {
    if (value.length > MAX_STRING_LENGTH) {
      return `${value.slice(0, MAX_STRING_LENGTH)}… (${value.length} chars)`;
    }
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  // Node Buffer or Uint8Array binary guard
  if (
    typeof Uint8Array !== 'undefined' &&
    value instanceof Uint8Array
  ) {
    return `[Binary ${(value.byteLength / 1024).toFixed(1)} KB]`;
  }

  if (Array.isArray(value)) {
    const sliced = value.slice(0, MAX_ARRAY_ITEMS).map((item) =>
      sanitizeAuditSnapshot(item, depth + 1)
    );
    if (value.length > MAX_ARRAY_ITEMS) {
      sliced.push(`… +${value.length - MAX_ARRAY_ITEMS} more`);
    }
    return sliced;
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
        continue;
      }
      out[key] = sanitizeAuditSnapshot(val, depth + 1);
    }
    return out;
  }

  return String(value);
}

/**
 * Extracts a clean client IP address from proxy headers or socket address.
 */
export function extractClientIp(
  forwardedFor?: string | string[] | null,
  remoteAddress?: string | null
): string {
  let raw = '';
  if (Array.isArray(forwardedFor) && forwardedFor.length > 0) {
    raw = String(forwardedFor[0] || '');
  } else if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
    raw = forwardedFor.split(',')[0] || '';
  } else if (remoteAddress) {
    raw = String(remoteAddress);
  }

  const trimmed = raw.trim();
  if (!trimmed) return 'Unknown';
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  if (trimmed === '::1') {
    return '127.0.0.1';
  }
  return trimmed.slice(0, 64);
}

/**
 * Parses a User-Agent string into a concise, human-readable browser/OS/device description.
 */
export function parseDeviceInfo(userAgent?: string | null): string {
  const ua = String(userAgent || '').trim();
  if (!ua) return 'Unknown Device';

  if (/curl\/|wget\/|postman|insomnia|httpie/i.test(ua)) {
    const match = ua.match(/(curl|wget|postmanruntime|insomnia|httpie)[/\s]?([\d.]*)/i);
    return match ? `API Client (${match[1]})` : 'API Client';
  }

  if (/node-fetch|undici|axios/i.test(ua)) {
    return 'Server / Script Client';
  }

  // Detect Browser
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/HeadlessChrome/i.test(ua)) browser = 'Chrome (Headless)';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Chromium\//i.test(ua)) browser = 'Chromium';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';

  // Detect OS
  let os = 'Unknown OS';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  // Detect Form Factor
  let formFactor = 'Desktop';
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    formFactor = 'Tablet';
  } else if (/Mobile|iPhone|iPod|Android/i.test(ua)) {
    formFactor = 'Mobile';
  }

  return `${browser} on ${os} (${formFactor})`;
}

/**
 * Converts camelCase or snake_case field keys into readable titles.
 */
export function formatAuditFieldLabel(field: string): string {
  return field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

function flattenObject(
  obj: unknown,
  prefix = '',
  out: Record<string, string> = {}
): Record<string, string> {
  if (obj === null || obj === undefined) {
    if (prefix) out[prefix] = '';
    return out;
  }

  if (typeof obj !== 'object') {
    out[prefix || 'value'] = String(obj);
    return out;
  }

  if (Array.isArray(obj)) {
    const formatted =
      obj.length === 0
        ? '[]'
        : obj
            .map((item) =>
              typeof item === 'object' && item !== null
                ? JSON.stringify(item)
                : String(item)
            )
            .join(', ');
    out[prefix || 'items'] = formatted;
    return out;
  }

  const entries = Object.entries(obj as Record<string, unknown>);
  if (entries.length === 0 && prefix) {
    out[prefix] = '{}';
    return out;
  }

  for (const [k, v] of entries) {
    const nextKey = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      flattenObject(v, nextKey, out);
    } else if (Array.isArray(v)) {
      flattenObject(v, nextKey, out);
    } else if (v === null || v === undefined) {
      out[nextKey] = '';
    } else if (typeof v === 'boolean') {
      out[nextKey] = v ? 'Yes' : 'No';
    } else {
      out[nextKey] = String(v);
    }
  }

  return out;
}

/**
 * Computes a structured field-by-field diff between previous and updated snapshots
 * for side-by-side comparison in the Admin Activity Logs inspector.
 */
export function computeAuditDiff(
  beforeData: Record<string, unknown> | null | undefined,
  afterData: Record<string, unknown> | null | undefined
): AuditDiffEntry[] {
  const flatBefore = beforeData ? flattenObject(beforeData) : {};
  const flatAfter = afterData ? flattenObject(afterData) : {};

  const keys = Array.from(
    new Set([...Object.keys(flatBefore), ...Object.keys(flatAfter)])
  );

  const entries: AuditDiffEntry[] = keys.map((field) => {
    const hasBefore = Object.prototype.hasOwnProperty.call(flatBefore, field);
    const hasAfter = Object.prototype.hasOwnProperty.call(flatAfter, field);
    const beforeValue = hasBefore ? flatBefore[field] : '';
    const afterValue = hasAfter ? flatAfter[field] : '';

    let changeType: AuditDiffEntry['changeType'] = 'unchanged';
    if (!hasBefore && hasAfter) {
      changeType = 'added';
    } else if (hasBefore && !hasAfter) {
      changeType = 'removed';
    } else if (beforeValue !== afterValue) {
      changeType = 'modified';
    }

    return {
      field,
      label: formatAuditFieldLabel(field.replace(/\./g, ' › ')),
      beforeValue,
      afterValue,
      changeType,
    };
  });

  // Sort modified/added/removed fields before unchanged fields for faster auditing
  const priority: Record<AuditDiffEntry['changeType'], number> = {
    modified: 0,
    added: 1,
    removed: 2,
    unchanged: 3,
  };
  return entries.sort((a, b) => priority[a.changeType] - priority[b.changeType]);
}

export type JsonDiffLineStatus = 'unchanged' | 'added' | 'removed' | 'changed' | 'empty';

export interface JsonDiffLine {
  lineNumber: number | null;
  text: string;
  status: JsonDiffLineStatus;
  keyName?: string;
}

export interface FormattedJsonDiffResult {
  leftLines: JsonDiffLine[];
  rightLines: JsonDiffLine[];
  addedKeys: number;
  removedKeys: number;
  changedKeys: number;
  unchangedKeys: number;
  hasAnyData: boolean;
}

function stableStringifyValue(val: unknown): string {
  if (val === undefined) return 'null';
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) {
    return `[${val.map((item) => stableStringifyValue(item)).join(',')}]`;
  }
  const entries = Object.entries(val as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringifyValue(v)}`).join(',')}}`;
}

function formatKeyEntryLines(key: string, val: unknown, trailingComma: boolean): string[] {
  const pretty = JSON.stringify(val ?? null, null, 2) || 'null';
  const split = pretty.split('\n');
  if (split.length === 1) {
    return [`  ${JSON.stringify(key)}: ${split[0]}${trailingComma ? ',' : ''}`];
  }
  return split.map((line, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === split.length - 1;
    const prefix = isFirst ? `  ${JSON.stringify(key)}: ` : '  ';
    const suffix = isLast && trailingComma ? ',' : '';
    return `${prefix}${line}${suffix}`;
  });
}

/**
 * Builds aligned, line-numbered side-by-side formatted JSON lines for Previous Data (left)
 * and Updated Data (right), highlighting added, removed, and changed keys accurately.
 */
export function buildFormattedJsonDiffLines(
  beforeData: Record<string, unknown> | null | undefined,
  afterData: Record<string, unknown> | null | undefined,
  options: { changedOnly?: boolean } = {}
): FormattedJsonDiffResult {
  const hasBefore = Boolean(beforeData && typeof beforeData === 'object');
  const hasAfter = Boolean(afterData && typeof afterData === 'object');

  if (!hasBefore && !hasAfter) {
    return {
      leftLines: [],
      rightLines: [],
      addedKeys: 0,
      removedKeys: 0,
      changedKeys: 0,
      unchangedKeys: 0,
      hasAnyData: false,
    };
  }

  const beforeObj = (hasBefore ? beforeData : {}) as Record<string, unknown>;
  const afterObj = (hasAfter ? afterData : {}) as Record<string, unknown>;

  const allKeys = Array.from(
    new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)])
  );

  let addedKeys = 0;
  let removedKeys = 0;
  let changedKeys = 0;
  let unchangedKeys = 0;

  const keyMeta = allKeys.map((key) => {
    const inBefore = Object.prototype.hasOwnProperty.call(beforeObj, key);
    const inAfter = Object.prototype.hasOwnProperty.call(afterObj, key);
    let kind: 'added' | 'removed' | 'changed' | 'unchanged' = 'unchanged';
    if (!inBefore && inAfter) {
      kind = 'added';
      addedKeys++;
    } else if (inBefore && !inAfter) {
      kind = 'removed';
      removedKeys++;
    } else if (stableStringifyValue(beforeObj[key]) !== stableStringifyValue(afterObj[key])) {
      kind = 'changed';
      changedKeys++;
    } else {
      unchangedKeys++;
    }
    return { key, inBefore, inAfter, kind };
  });

  const visibleMeta = options.changedOnly
    ? keyMeta.filter((m) => m.kind !== 'unchanged')
    : keyMeta;

  const leftLines: JsonDiffLine[] = [];
  const rightLines: JsonDiffLine[] = [];
  let leftLineNo = 1;
  let rightLineNo = 1;

  // Opening braces
  leftLines.push(
    hasBefore
      ? { lineNumber: leftLineNo++, text: '{', status: 'unchanged' }
      : { lineNumber: null, text: '', status: 'empty' }
  );
  rightLines.push(
    hasAfter
      ? { lineNumber: rightLineNo++, text: '{', status: 'unchanged' }
      : { lineNumber: null, text: '', status: 'empty' }
  );

  const visibleLeftKeys = visibleMeta.filter((m) => m.inBefore).map((m) => m.key);
  const visibleRightKeys = visibleMeta.filter((m) => m.inAfter).map((m) => m.key);
  const lastLeftKey = visibleLeftKeys[visibleLeftKeys.length - 1];
  const lastRightKey = visibleRightKeys[visibleRightKeys.length - 1];

  for (const item of visibleMeta) {
    const lRaw = item.inBefore
      ? formatKeyEntryLines(item.key, beforeObj[item.key], item.key !== lastLeftKey)
      : [];
    const rRaw = item.inAfter
      ? formatKeyEntryLines(item.key, afterObj[item.key], item.key !== lastRightKey)
      : [];
    const rowCount = Math.max(lRaw.length, rRaw.length);

    for (let i = 0; i < rowCount; i++) {
      const lText = lRaw[i];
      const rText = rRaw[i];

      if (lText !== undefined) {
        leftLines.push({
          lineNumber: leftLineNo++,
          text: lText,
          status:
            item.kind === 'removed'
              ? 'removed'
              : item.kind === 'changed'
              ? 'changed'
              : 'unchanged',
          keyName: item.key,
        });
      } else {
        leftLines.push({
          lineNumber: null,
          text: '',
          status: 'empty',
          keyName: item.key,
        });
      }

      if (rText !== undefined) {
        rightLines.push({
          lineNumber: rightLineNo++,
          text: rText,
          status:
            item.kind === 'added'
              ? 'added'
              : item.kind === 'changed'
              ? 'changed'
              : 'unchanged',
          keyName: item.key,
        });
      } else {
        rightLines.push({
          lineNumber: null,
          text: '',
          status: 'empty',
          keyName: item.key,
        });
      }
    }
  }

  // Closing braces
  leftLines.push(
    hasBefore
      ? { lineNumber: leftLineNo++, text: '}', status: 'unchanged' }
      : { lineNumber: null, text: '', status: 'empty' }
  );
  rightLines.push(
    hasAfter
      ? { lineNumber: rightLineNo++, text: '}', status: 'unchanged' }
      : { lineNumber: null, text: '', status: 'empty' }
  );

  return {
    leftLines,
    rightLines,
    addedKeys,
    removedKeys,
    changedKeys,
    unchangedKeys,
    hasAnyData: true,
  };
}

/**
 * Parses an ISO or SQLite UTC datetime string into clean display Date & Exact Time parts.
 */
export function formatAuditTimestamp(raw: string): {
  isoDate: string;
  displayDate: string;
  exactTime: string;
  fullDisplay: string;
} {
  if (!raw) {
    return { isoDate: '', displayDate: '—', exactTime: '—', fullDisplay: '—' };
  }
  const normalized =
    raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) {
    return {
      isoDate: raw.slice(0, 10),
      displayDate: raw.slice(0, 10),
      exactTime: raw.slice(11, 19) || '—',
      fullDisplay: raw,
    };
  }

  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const isoDate = `${yyyy}-${mm}-${dd}`;

  const displayDate = d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const exactTime = d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  return {
    isoDate,
    displayDate,
    exactTime,
    fullDisplay: `${displayDate}, ${exactTime}`,
  };
}

/**
 * Escapes a CSV cell per RFC-4180 and mitigates spreadsheet formula injection.
 */
export function escapeCsvCell(raw: unknown): string {
  let str = raw === null || raw === undefined ? '' : String(raw);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface CsvExportableAuditLog {
  id: number;
  createdAt: string;
  actorName: string;
  actorIdentifier: string;
  actorRole: string;
  actionType: string;
  action: string;
  module: string;
  entityLabel?: string | null;
  details: string;
  status: string;
  ipAddress: string;
  deviceInfo: string;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
}

/**
 * Generates an RFC-4180 CSV string with formula-injection protection for activity logs.
 */
export function formatAuditLogsCsv(logs: CsvExportableAuditLog[]): string {
  const headers = [
    'Log ID',
    'Date',
    'Exact Time',
    'User Name',
    'User ID / Code',
    'Role',
    'Action Type',
    'Action',
    'Module',
    'Target Record',
    'Details',
    'Status',
    'IP Address',
    'Device Info',
    'Previous Data (Before)',
    'Updated Data (After)',
  ];

  const rows = logs.map((log) => {
    const ts = formatAuditTimestamp(log.createdAt);
    return [
      log.id,
      ts.displayDate,
      ts.exactTime,
      log.actorName,
      log.actorIdentifier || '—',
      log.actorRole.toUpperCase(),
      log.actionType,
      log.action,
      log.module,
      log.entityLabel || '—',
      log.details,
      log.status.toUpperCase(),
      log.ipAddress || 'Unknown',
      log.deviceInfo || 'Unknown',
      log.beforeData ? JSON.stringify(log.beforeData) : '',
      log.afterData ? JSON.stringify(log.afterData) : '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}
