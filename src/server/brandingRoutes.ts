import { Router } from 'express';
import multer from 'multer';
import {
  sqlite,
  ensureAdminWorkspaceInitialized,
  getPrimarySuperAdminId,
} from './db.ts';
import {
  requireAuth,
  requireRole,
  verifySessionToken,
  signResourceAccessToken,
  verifyResourceAccessToken,
  type AuthedRequest,
} from './auth.ts';
import { appCache } from './cache.ts';
import { archiveAndLogDeletion, recordAuditEvent } from './auditService.ts';
import {
  attachAdminContext,
  getEffectiveAdminId,
  loadAdminContext,
  requireAdminPermission,
} from './adminRbacService.ts';
import { resolveWorkspaceContext } from '../utils/adminRbac.ts';
import {
  COLOR_TOKEN_KEYS,
  DEFAULT_APPLICATION_SETTINGS,
  DEFAULT_THEME_COLORS,
  clampLogoSize,
  detectMatchingPreset,
  normalizeHexColor,
  sanitizeSvgContent,
  validateThemeAccessibility,
} from '../utils/themeEngine.ts';
import type { BrandingConfig, ThemeColors, ThemePresetId } from '../types.ts';

function brandingCacheKey(adminId: number): string {
  return `branding:config:${adminId}`;
}

function resolveRequestBrandingAdminId(req: any): number {
  const fallbackAdminId = getPrimarySuperAdminId();
  const authHeader = req.headers?.authorization;
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return fallbackAdminId;
  }

  const session = verifySessionToken(authHeader.slice(7));
  if (!session) return fallbackAdminId;

  if (session.role === 'admin') {
    const ctx = loadAdminContext(session.userId);
    if (!ctx) return fallbackAdminId;
    const rawHeader = req.headers['x-workspace-admin-id'];
    const requestedWorkspaceId =
      typeof rawHeader === 'string' && rawHeader.trim() !== ''
        ? Number(rawHeader.trim())
        : null;
    const workspace = resolveWorkspaceContext({
      userId: ctx.userId,
      isSuperAdmin: ctx.isSuperAdmin,
      requestedWorkspaceAdminId: requestedWorkspaceId,
    });
    if (workspace.forbidden || workspace.invalidTarget) return ctx.userId;
    if (workspace.isWorkspaceSwitched) {
      const exists = sqlite
        .prepare(`SELECT id FROM users WHERE id = ? AND role = 'admin' LIMIT 1`)
        .get(workspace.effectiveAdminId);
      if (exists) return workspace.effectiveAdminId;
    }
    return ctx.userId;
  }

  if (session.role === 'student') {
    const row = sqlite
      .prepare(`SELECT admin_id FROM students WHERE user_id = ? LIMIT 1`)
      .get(session.userId) as { admin_id: number | null } | undefined;
    return row?.admin_id || fallbackAdminId;
  }

  if (session.role === 'teacher') {
    const row = sqlite
      .prepare(`SELECT admin_id FROM teachers WHERE user_id = ? LIMIT 1`)
      .get(session.userId) as { admin_id: number | null } | undefined;
    return row?.admin_id || fallbackAdminId;
  }

  return fallbackAdminId;
}

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 2 * 1024 * 1024, // 2MB max per logo/favicon
    files: 1,
  },
});

function detectSafeImageFormat(
  buffer: Buffer,
  originalName: string,
  mimeType: string,
  allowIco: boolean
): { mime: string; sanitizedBuffer: Buffer } | null {
  if (!buffer || buffer.length === 0) return null;

  // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { mime: 'image/png', sanitizedBuffer: buffer };
  }

  // JPEG magic bytes: FF D8 FF
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return { mime: 'image/jpeg', sanitizedBuffer: buffer };
  }

  // WEBP magic bytes: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', sanitizedBuffer: buffer };
  }

  // ICO magic bytes (favicon): 00 00 01 00
  if (
    allowIco &&
    buffer.length >= 4 &&
    buffer[0] === 0x00 &&
    buffer[1] === 0x00 &&
    buffer[2] === 0x01 &&
    buffer[3] === 0x00
  ) {
    return { mime: 'image/x-icon', sanitizedBuffer: buffer };
  }

  // SVG check & strict sanitization
  const lowerName = originalName.toLowerCase();
  if (
    lowerName.endsWith('.svg') ||
    mimeType.toLowerCase().includes('svg')
  ) {
    const rawSvg = buffer.toString('utf8');
    const cleanSvg = sanitizeSvgContent(rawSvg);
    if (!cleanSvg) return null;
    return {
      mime: 'image/svg+xml',
      sanitizedBuffer: Buffer.from(cleanSvg, 'utf8'),
    };
  }

  return null;
}

export function getBrandingConfigFromDb(adminId?: number): BrandingConfig {
  const targetAdminId =
    adminId && Number.isInteger(adminId) && adminId > 0
      ? adminId
      : getPrimarySuperAdminId();

  return appCache.getOrCompute(brandingCacheKey(targetAdminId), 30_000, () => {
    ensureAdminWorkspaceInitialized(targetAdminId);

    const appRow = sqlite
      .prepare(`SELECT * FROM admin_application_settings WHERE admin_id = ?`)
      .get(targetAdminId) as any;
    const themeRow = sqlite
      .prepare(`SELECT * FROM admin_theme_settings WHERE admin_id = ?`)
      .get(targetAdminId) as any;
    const assetRows = sqlite
      .prepare(`SELECT kind, updated_at FROM admin_branding_assets WHERE admin_id = ?`)
      .all(targetAdminId) as Array<{ kind: 'logo' | 'favicon'; updated_at: string }>;

    const assetMap = new Map<string, string>();
    for (const row of assetRows) {
      assetMap.set(row.kind, row.updated_at);
    }

    const logoVersion = assetMap.get('logo');
    const faviconVersion = assetMap.get('favicon');

    const themeColors: ThemeColors = {
      primaryColor: themeRow?.primary_color || DEFAULT_THEME_COLORS.primaryColor,
      secondaryColor: themeRow?.secondary_color || DEFAULT_THEME_COLORS.secondaryColor,
      backgroundColor: themeRow?.background_color || DEFAULT_THEME_COLORS.backgroundColor,
      sidebarColor: themeRow?.sidebar_color || DEFAULT_THEME_COLORS.sidebarColor,
      headerColor: themeRow?.header_color || DEFAULT_THEME_COLORS.headerColor,
      buttonColor: themeRow?.button_color || DEFAULT_THEME_COLORS.buttonColor,
      buttonHoverColor:
        themeRow?.button_hover_color || DEFAULT_THEME_COLORS.buttonHoverColor,
      cardBackgroundColor:
        themeRow?.card_background_color || DEFAULT_THEME_COLORS.cardBackgroundColor,
      textColor: themeRow?.text_color || DEFAULT_THEME_COLORS.textColor,
      headingColor: themeRow?.heading_color || DEFAULT_THEME_COLORS.headingColor,
      borderColor: themeRow?.border_color || DEFAULT_THEME_COLORS.borderColor,
      activeMenuColor: themeRow?.active_menu_color || DEFAULT_THEME_COLORS.activeMenuColor,
      loginBackgroundColor:
        themeRow?.login_background_color || DEFAULT_THEME_COLORS.loginBackgroundColor,
    };

    const presetId = (themeRow?.preset_id ||
      detectMatchingPreset(themeColors)) as ThemePresetId;

    const updatedAt = [
      appRow?.updated_at || '',
      themeRow?.updated_at || '',
      logoVersion || '',
      faviconVersion || '',
    ]
      .filter(Boolean)
      .sort()
      .pop() || new Date().toISOString();

    const logoSig = signResourceAccessToken('branding-asset', 'logo', targetAdminId);
    const faviconSig = signResourceAccessToken('branding-asset', 'favicon', targetAdminId);

    return {
      application: {
        appName: appRow?.app_name || DEFAULT_APPLICATION_SETTINGS.appName,
        instituteName:
          appRow?.institute_name || DEFAULT_APPLICATION_SETTINGS.instituteName,
        tagline: appRow?.tagline ?? DEFAULT_APPLICATION_SETTINGS.tagline,
        loginPageTitle:
          appRow?.login_page_title || DEFAULT_APPLICATION_SETTINGS.loginPageTitle,
        footerText: appRow?.footer_text ?? DEFAULT_APPLICATION_SETTINGS.footerText,
        logoUrl: logoVersion
          ? `/api/branding/asset/${targetAdminId}/logo?v=${encodeURIComponent(logoVersion)}&sig=${encodeURIComponent(logoSig)}`
          : null,
        faviconUrl: faviconVersion
          ? `/api/branding/asset/${targetAdminId}/favicon?v=${encodeURIComponent(faviconVersion)}&sig=${encodeURIComponent(faviconSig)}`
          : null,
        sidebarLogoSize: clampLogoSize(appRow?.sidebar_logo_size, 24, 72, 40),
        loginLogoSize: clampLogoSize(appRow?.login_logo_size, 32, 120, 52),
      },
      theme: {
        presetId,
        ...themeColors,
      },
      updatedAt,
    };
  });
}

function sendAssetRow(
  res: any,
  row: { mime_type: string; data: Buffer; updated_at: string } | undefined
) {
  if (!row || !row.data) {
    res.status(404).json({ error: 'Branding asset not configured.' });
    return;
  }

  res.setHeader('Content-Type', row.mime_type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (row.mime_type === 'image/svg+xml') {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    );
  }
  res.send(row.data);
}

export function registerBrandingRoutes(router: Router) {
  // Workspace-aware branding endpoint: resolves authenticated user's workspace (or primary Super Admin for public login)
  router.get('/branding', (req, res) => {
    const adminId = resolveRequestBrandingAdminId(req);
    const config = getBrandingConfigFromDb(adminId);
    res.json(config);
  });

  // Per-workspace isolated branding asset endpoint (signed or authenticated owner/Super Admin only)
  router.get('/branding/asset/:adminId/:kind', (req, res) => {
    const targetAdminId = Number(req.params.adminId);
    const kind = String(req.params.kind || '').toLowerCase();
    if (!Number.isInteger(targetAdminId) || targetAdminId <= 0) {
      res.status(400).json({ error: 'Invalid workspace ID.' });
      return;
    }
    if (kind !== 'logo' && kind !== 'favicon') {
      res.status(404).json({ error: 'Branding asset not found.' });
      return;
    }

    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    const hasValidSig = verifyResourceAccessToken('branding-asset', kind, targetAdminId, sig);

    if (!hasValidSig) {
      // Allow authenticated callers belonging to the same workspace or Super Admin
      const callerWorkspaceId = resolveRequestBrandingAdminId(req);
      const authHeader = req.headers.authorization;
      const session =
        authHeader && authHeader.startsWith('Bearer ')
          ? verifySessionToken(authHeader.slice(7))
          : null;
      const callerIsSuperAdmin =
        session?.role === 'admin' && Boolean(loadAdminContext(session.userId)?.isSuperAdmin);
      const allowed =
        (session && callerWorkspaceId === targetAdminId) || callerIsSuperAdmin;
      if (!allowed) {
        res.status(403).json({
          error: 'Access denied: this branding asset belongs to a different admin workspace.',
        });
        return;
      }
    }

    const row = sqlite
      .prepare(
        `SELECT mime_type, data, updated_at FROM admin_branding_assets WHERE admin_id = ? AND kind = ?`
      )
      .get(targetAdminId, kind) as
      | { mime_type: string; data: Buffer; updated_at: string }
      | undefined;

    sendAssetRow(res, row);
  });

  // Legacy public asset endpoint: serves primary Super Admin's public login screen logo/favicon
  router.get('/branding/asset/:kind', (req, res) => {
    const kind = String(req.params.kind || '').toLowerCase();
    if (kind !== 'logo' && kind !== 'favicon') {
      res.status(404).json({ error: 'Branding asset not found.' });
      return;
    }

    const primaryAdminId = getPrimarySuperAdminId();
    const row = sqlite
      .prepare(
        `SELECT mime_type, data, updated_at FROM admin_branding_assets WHERE admin_id = ? AND kind = ?`
      )
      .get(primaryAdminId, kind) as
      | { mime_type: string; data: Buffer; updated_at: string }
      | undefined;

    sendAssetRow(res, row);
  });

  // Admin-only: save workspace-isolated application branding + 13 theme colors atomically
  router.put(
    '/admin/branding',
    requireAuth,
    requireRole('admin'),
    attachAdminContext,
    requireAdminPermission('settings', 'edit'),
    (req: AuthedRequest, res) => {
      const workspaceAdminId = getEffectiveAdminId(req);
      ensureAdminWorkspaceInitialized(workspaceAdminId);

      const appInput = req.body?.application || {};
      const themeInput = req.body?.theme || {};

      const appName = String(appInput.appName || '').trim().slice(0, 120);
      const instituteName = String(appInput.instituteName || '').trim().slice(0, 140);
      const tagline = String(appInput.tagline ?? '').trim().slice(0, 200);
      const loginPageTitle = String(appInput.loginPageTitle || '').trim().slice(0, 140);
      const footerText = String(appInput.footerText ?? '').trim().slice(0, 220);

      if (appName.length < 2) {
        res.status(400).json({ error: 'Application Name must be at least 2 characters.' });
        return;
      }
      if (instituteName.length < 2) {
        res.status(400).json({ error: 'Institute Name must be at least 2 characters.' });
        return;
      }

      const sidebarLogoSize = clampLogoSize(appInput.sidebarLogoSize, 24, 72, 40);
      const loginLogoSize = clampLogoSize(appInput.loginLogoSize, 32, 120, 52);

      const normalizedColors: Partial<ThemeColors> = {};
      for (const key of COLOR_TOKEN_KEYS) {
        const norm = normalizeHexColor(String(themeInput[key] || ''));
        if (!norm) {
          res.status(400).json({
            error: `Invalid HEX color value provided for ${key}. Expected format #RRGGBB.`,
          });
          return;
        }
        normalizedColors[key] = norm;
      }

      const finalColors = normalizedColors as ThemeColors;
      const accessibility = validateThemeAccessibility(finalColors);
      if (!accessibility.valid) {
        res.status(400).json({
          error: `Theme contrast check failed: ${accessibility.issues
            .map((i) => `${i.label} (${i.ratio}:1 < ${i.minRatio}:1)`)
            .join('; ')}`,
          issues: accessibility.issues,
        });
        return;
      }

      const presetId = detectMatchingPreset(finalColors);
      const nowIso = new Date().toISOString();
      const actorId = req.session!.userId;
      const beforeBranding = getBrandingConfigFromDb(workspaceAdminId);

      const saveTx = sqlite.transaction(() => {
        sqlite
          .prepare(
            `UPDATE admin_application_settings
             SET app_name = ?,
                 institute_name = ?,
                 tagline = ?,
                 login_page_title = ?,
                 footer_text = ?,
                 sidebar_logo_size = ?,
                 login_logo_size = ?,
                 updated_at = ?,
                 updated_by = ?
             WHERE admin_id = ?`
          )
          .run(
            appName,
            instituteName,
            tagline,
            loginPageTitle || appName,
            footerText,
            sidebarLogoSize,
            loginLogoSize,
            nowIso,
            actorId,
            workspaceAdminId
          );

        sqlite
          .prepare(
            `UPDATE admin_theme_settings
             SET preset_id = ?,
                 primary_color = ?,
                 secondary_color = ?,
                 background_color = ?,
                 sidebar_color = ?,
                 header_color = ?,
                 button_color = ?,
                 button_hover_color = ?,
                 card_background_color = ?,
                 text_color = ?,
                 heading_color = ?,
                 border_color = ?,
                 active_menu_color = ?,
                 login_background_color = ?,
                 updated_at = ?,
                 updated_by = ?
             WHERE admin_id = ?`
          )
          .run(
            presetId,
            finalColors.primaryColor,
            finalColors.secondaryColor,
            finalColors.backgroundColor,
            finalColors.sidebarColor,
            finalColors.headerColor,
            finalColors.buttonColor,
            finalColors.buttonHoverColor,
            finalColors.cardBackgroundColor,
            finalColors.textColor,
            finalColors.headingColor,
            finalColors.borderColor,
            finalColors.activeMenuColor,
            finalColors.loginBackgroundColor,
            nowIso,
            actorId,
            workspaceAdminId
          );
      });

      saveTx();
      appCache.invalidate(brandingCacheKey(workspaceAdminId));
      const afterBranding = getBrandingConfigFromDb(workspaceAdminId);

      recordAuditEvent({
        req,
        adminId: workspaceAdminId,
        actionType: 'UPDATED',
        action: 'Updated Branding & Theme',
        module: 'Appearance & Branding',
        entityType: 'branding',
        entityId: String(workspaceAdminId),
        entityLabel: appName,
        details: `Updated workspace application identity ("${appName}") and theme preset "${presetId}".`,
        beforeData: {
          application: {
            appName: beforeBranding.application.appName,
            instituteName: beforeBranding.application.instituteName,
            tagline: beforeBranding.application.tagline,
            loginPageTitle: beforeBranding.application.loginPageTitle,
            footerText: beforeBranding.application.footerText,
            sidebarLogoSize: beforeBranding.application.sidebarLogoSize,
            loginLogoSize: beforeBranding.application.loginLogoSize,
          },
          theme: {
            presetId: beforeBranding.theme.presetId,
            primaryColor: beforeBranding.theme.primaryColor,
            secondaryColor: beforeBranding.theme.secondaryColor,
            backgroundColor: beforeBranding.theme.backgroundColor,
            sidebarColor: beforeBranding.theme.sidebarColor,
            headerColor: beforeBranding.theme.headerColor,
            buttonColor: beforeBranding.theme.buttonColor,
          },
        },
        afterData: {
          application: {
            appName: afterBranding.application.appName,
            instituteName: afterBranding.application.instituteName,
            tagline: afterBranding.application.tagline,
            loginPageTitle: afterBranding.application.loginPageTitle,
            footerText: afterBranding.application.footerText,
            sidebarLogoSize: afterBranding.application.sidebarLogoSize,
            loginLogoSize: afterBranding.application.loginLogoSize,
          },
          theme: {
            presetId: afterBranding.theme.presetId,
            primaryColor: afterBranding.theme.primaryColor,
            secondaryColor: afterBranding.theme.secondaryColor,
            backgroundColor: afterBranding.theme.backgroundColor,
            sidebarColor: afterBranding.theme.sidebarColor,
            headerColor: afterBranding.theme.headerColor,
            buttonColor: afterBranding.theme.buttonColor,
          },
        },
      });

      res.json(afterBranding);
    }
  );

  // Admin-only: upload workspace-isolated logo or favicon (PNG, JPG, SVG, WEBP, ICO for favicon)
  router.post(
    '/admin/branding/upload',
    requireAuth,
    requireRole('admin'),
    attachAdminContext,
    requireAdminPermission('settings', 'edit'),
    logoUpload.single('file'),
    (req: AuthedRequest, res) => {
      const workspaceAdminId = getEffectiveAdminId(req);
      ensureAdminWorkspaceInitialized(workspaceAdminId);

      const kind = String(req.body?.kind || 'logo').toLowerCase();
      if (kind !== 'logo' && kind !== 'favicon') {
        res.status(400).json({ error: 'Upload kind must be either "logo" or "favicon".' });
        return;
      }

      const file = req.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        res.status(400).json({ error: 'Please select an image file to upload.' });
        return;
      }

      const detected = detectSafeImageFormat(
        file.buffer,
        file.originalname || '',
        file.mimetype || '',
        kind === 'favicon'
      );

      if (!detected) {
        res.status(400).json({
          error:
            kind === 'favicon'
              ? 'Unsupported file format. Please upload a valid PNG, JPG, SVG, WEBP, or ICO image.'
              : 'Unsupported file format. Please upload a valid PNG, JPG, SVG, or WEBP image.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const safeName = (file.originalname || `${kind}.png`)
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 100);

      sqlite
        .prepare(
          `INSERT INTO admin_branding_assets (admin_id, kind, mime_type, file_name, data, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(admin_id, kind) DO UPDATE SET
             mime_type = excluded.mime_type,
             file_name = excluded.file_name,
             data = excluded.data,
             updated_at = excluded.updated_at`
        )
        .run(workspaceAdminId, kind, detected.mime, safeName, detected.sanitizedBuffer, nowIso);

      sqlite
        .prepare(
          `UPDATE admin_application_settings SET updated_at = ?, updated_by = ? WHERE admin_id = ?`
        )
        .run(nowIso, req.session!.userId, workspaceAdminId);

      appCache.invalidate(brandingCacheKey(workspaceAdminId));

      recordAuditEvent({
        req,
        adminId: workspaceAdminId,
        actionType: 'UPLOADED',
        action: kind === 'logo' ? 'Uploaded Application Logo' : 'Uploaded Favicon',
        module: 'Appearance & Branding',
        entityType: 'branding_asset',
        entityId: `${workspaceAdminId}:${kind}`,
        entityLabel: safeName,
        details: `Uploaded custom ${kind} "${safeName}" (${detected.mime}, ${Math.round(detected.sanitizedBuffer.length / 1024)} KB).`,
        afterData: {
          kind,
          fileName: safeName,
          mimeType: detected.mime,
          sizeKb: Math.round(detected.sanitizedBuffer.length / 1024),
        },
      });

      res.json(getBrandingConfigFromDb(workspaceAdminId));
    }
  );

  // Admin-only: remove workspace-isolated uploaded logo or favicon
  router.delete(
    '/admin/branding/asset/:kind',
    requireAuth,
    requireRole('admin'),
    attachAdminContext,
    requireAdminPermission('settings', 'edit'),
    (req: AuthedRequest, res) => {
      const workspaceAdminId = getEffectiveAdminId(req);
      ensureAdminWorkspaceInitialized(workspaceAdminId);

      const kind = String(req.params.kind || '').toLowerCase();
      if (kind !== 'logo' && kind !== 'favicon') {
        res.status(400).json({ error: 'Asset kind must be "logo" or "favicon".' });
        return;
      }

      const existingAsset = sqlite
        .prepare(
          `SELECT kind, mime_type, file_name, data, updated_at
           FROM admin_branding_assets
           WHERE admin_id = ? AND kind = ?`
        )
        .get(workspaceAdminId, kind) as
        | { kind: string; mime_type: string; file_name: string; data: Buffer; updated_at: string }
        | undefined;

      const nowIso = new Date().toISOString();
      sqlite
        .prepare(`DELETE FROM admin_branding_assets WHERE admin_id = ? AND kind = ?`)
        .run(workspaceAdminId, kind);
      sqlite
        .prepare(
          `UPDATE admin_application_settings SET updated_at = ?, updated_by = ? WHERE admin_id = ?`
        )
        .run(nowIso, req.session!.userId, workspaceAdminId);

      appCache.invalidate(brandingCacheKey(workspaceAdminId));
      if (existingAsset) {
        archiveAndLogDeletion({
          req,
          adminId: workspaceAdminId,
          entityType: 'branding_asset',
          entityId: `${workspaceAdminId}:${kind}`,
          entityLabel: existingAsset.file_name || `Custom ${kind}`,
          module: 'Appearance & Branding',
          action: kind === 'logo' ? 'Deleted Application Logo' : 'Deleted Favicon',
          details: `Removed custom ${kind} "${existingAsset.file_name || kind}" and reverted to default emblem.`,
          beforeData: {
            kind: existingAsset.kind,
            fileName: existingAsset.file_name,
            mimeType: existingAsset.mime_type,
            sizeKb: Math.round((existingAsset.data?.length || 0) / 1024),
          },
          restorePayload: {
            asset: {
              admin_id: workspaceAdminId,
              kind: existingAsset.kind,
              mime_type: existingAsset.mime_type,
              file_name: existingAsset.file_name,
              dataBase64: existingAsset.data.toString('base64'),
            },
          },
        });
      }

      res.json(getBrandingConfigFromDb(workspaceAdminId));
    }
  );

  // Admin-only: restore workspace default Light Blue & White theme (and optionally default name & logos)
  router.post(
    '/admin/branding/reset',
    requireAuth,
    requireRole('admin'),
    attachAdminContext,
    requireAdminPermission('settings', 'manage'),
    (req: AuthedRequest, res) => {
      const workspaceAdminId = getEffectiveAdminId(req);
      ensureAdminWorkspaceInitialized(workspaceAdminId);

      const resetIdentityAndLogos = req.body?.resetIdentityAndLogos !== false;
      const nowIso = new Date().toISOString();
      const actorId = req.session!.userId;
      const beforeBranding = getBrandingConfigFromDb(workspaceAdminId);

      const resetTx = sqlite.transaction(() => {
        sqlite
          .prepare(
            `UPDATE admin_theme_settings
             SET preset_id = 'light-blue',
                 primary_color = ?,
                 secondary_color = ?,
                 background_color = ?,
                 sidebar_color = ?,
                 header_color = ?,
                 button_color = ?,
                 button_hover_color = ?,
                 card_background_color = ?,
                 text_color = ?,
                 heading_color = ?,
                 border_color = ?,
                 active_menu_color = ?,
                 login_background_color = ?,
                 updated_at = ?,
                 updated_by = ?
             WHERE admin_id = ?`
          )
          .run(
            DEFAULT_THEME_COLORS.primaryColor,
            DEFAULT_THEME_COLORS.secondaryColor,
            DEFAULT_THEME_COLORS.backgroundColor,
            DEFAULT_THEME_COLORS.sidebarColor,
            DEFAULT_THEME_COLORS.headerColor,
            DEFAULT_THEME_COLORS.buttonColor,
            DEFAULT_THEME_COLORS.buttonHoverColor,
            DEFAULT_THEME_COLORS.cardBackgroundColor,
            DEFAULT_THEME_COLORS.textColor,
            DEFAULT_THEME_COLORS.headingColor,
            DEFAULT_THEME_COLORS.borderColor,
            DEFAULT_THEME_COLORS.activeMenuColor,
            DEFAULT_THEME_COLORS.loginBackgroundColor,
            nowIso,
            actorId,
            workspaceAdminId
          );

        if (resetIdentityAndLogos) {
          sqlite
            .prepare(
              `UPDATE admin_application_settings
               SET app_name = ?,
                   institute_name = ?,
                   tagline = ?,
                   login_page_title = ?,
                   footer_text = ?,
                   sidebar_logo_size = ?,
                   login_logo_size = ?,
                   updated_at = ?,
                   updated_by = ?
               WHERE admin_id = ?`
            )
            .run(
              DEFAULT_APPLICATION_SETTINGS.appName,
              DEFAULT_APPLICATION_SETTINGS.instituteName,
              DEFAULT_APPLICATION_SETTINGS.tagline,
              DEFAULT_APPLICATION_SETTINGS.loginPageTitle,
              DEFAULT_APPLICATION_SETTINGS.footerText,
              DEFAULT_APPLICATION_SETTINGS.sidebarLogoSize,
              DEFAULT_APPLICATION_SETTINGS.loginLogoSize,
              nowIso,
              actorId,
              workspaceAdminId
            );
          sqlite
            .prepare(`DELETE FROM admin_branding_assets WHERE admin_id = ?`)
            .run(workspaceAdminId);
        }
      });

      resetTx();
      appCache.invalidate(brandingCacheKey(workspaceAdminId));
      const afterBranding = getBrandingConfigFromDb(workspaceAdminId);

      recordAuditEvent({
        req,
        adminId: workspaceAdminId,
        actionType: 'RESET',
        action: 'Reset Default Branding & Theme',
        module: 'Appearance & Branding',
        entityType: 'branding',
        entityId: String(workspaceAdminId),
        entityLabel: afterBranding.application.appName,
        details: resetIdentityAndLogos
          ? 'Restored default Light Blue & White theme, default application branding, and default logo for this workspace.'
          : 'Restored default Light Blue & White color theme while keeping custom logo and institute name for this workspace.',
        beforeData: {
          appName: beforeBranding.application.appName,
          presetId: beforeBranding.theme.presetId,
          primaryColor: beforeBranding.theme.primaryColor,
        },
        afterData: {
          appName: afterBranding.application.appName,
          presetId: afterBranding.theme.presetId,
          primaryColor: afterBranding.theme.primaryColor,
          resetIdentityAndLogos,
        },
      });

      res.json(afterBranding);
    }
  );
}
