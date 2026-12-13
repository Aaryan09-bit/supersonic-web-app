import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Palette,
  Image as ImageIcon,
  Type,
  Upload,
  Trash2,
  RotateCcw,
  Save,
  Eye,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Monitor,
  Lock,
  ClipboardCheck,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useBranding } from '../../context/BrandingContext';
import { BrandLogo } from '../BrandLogo';
import type {
  BrandingConfig,
  ThemeColors,
  ThemePresetId,
} from '../../types';
import {
  COLOR_TOKEN_KEYS,
  THEME_PRESETS,
  autoFixThemeContrast,
  buildThemeCssVariables,
  detectMatchingPreset,
  normalizeHexColor,
  validateThemeAccessibility,
} from '../../utils/themeEngine';
import type { AdminTabNavigationProps } from './AdminPortal';

interface ColorFieldMeta {
  key: keyof ThemeColors;
  label: string;
  hint: string;
}

const COLOR_GROUPS: Array<{ title: string; fields: ColorFieldMeta[] }> = [
  {
    title: 'Brand & Accent Palette',
    fields: [
      {
        key: 'primaryColor',
        label: 'Primary Color',
        hint: 'Core brand icons, charts, highlights, and links',
      },
      {
        key: 'secondaryColor',
        label: 'Secondary Color',
        hint: 'Supporting accents, active highlights, and secondary series',
      },
      {
        key: 'activeMenuColor',
        label: 'Active Menu Color',
        hint: 'Selected navigation item background in sidebar',
      },
    ],
  },
  {
    title: 'Surfaces & Layout Chrome',
    fields: [
      {
        key: 'backgroundColor',
        label: 'Background Color',
        hint: 'Main workspace canvas behind dashboard cards',
      },
      {
        key: 'sidebarColor',
        label: 'Sidebar Color',
        hint: 'Left navigation rail across Admin, Teacher & Student portals',
      },
      {
        key: 'headerColor',
        label: 'Header / Navbar Color',
        hint: 'Top bar on portals, examination timer bar, and login header',
      },
      {
        key: 'cardBackgroundColor',
        label: 'Card Background Color',
        hint: 'KPI cards, tables, forms, modals, and report containers',
      },
      {
        key: 'loginBackgroundColor',
        label: 'Login Page Background Color',
        hint: 'Outer canvas background on Admin, Teacher & Student login',
      },
    ],
  },
  {
    title: 'Buttons & Interactive Controls',
    fields: [
      {
        key: 'buttonColor',
        label: 'Button Color',
        hint: 'Primary call-to-action buttons across all portals',
      },
      {
        key: 'buttonHoverColor',
        label: 'Button Hover Color',
        hint: 'Hover and pressed state for primary action buttons',
      },
    ],
  },
  {
    title: 'Typography & Dividers',
    fields: [
      {
        key: 'headingColor',
        label: 'Heading Color',
        hint: 'Page titles, KPI values, and section headings',
      },
      {
        key: 'textColor',
        label: 'Text Color',
        hint: 'Body copy, form labels, and table content',
      },
      {
        key: 'borderColor',
        label: 'Border Color',
        hint: 'Card borders, table dividers, and input outlines',
      },
    ],
  },
];

type SectionTab = 'colors' | 'logos' | 'identity';
type PreviewMode = 'portal' | 'login' | 'exam';

function cloneBranding(config: BrandingConfig): BrandingConfig {
  return {
    application: { ...config.application },
    theme: { ...config.theme },
    updatedAt: config.updatedAt,
  };
}

function areBrandingsEqual(a: BrandingConfig, b: BrandingConfig): boolean {
  const appKeys: Array<keyof BrandingConfig['application']> = [
    'appName',
    'instituteName',
    'tagline',
    'loginPageTitle',
    'footerText',
    'sidebarLogoSize',
    'loginLogoSize',
  ];
  for (const key of appKeys) {
    if (a.application[key] !== b.application[key]) return false;
  }
  for (const key of COLOR_TOKEN_KEYS) {
    if (
      (normalizeHexColor(a.theme[key]) || a.theme[key]) !==
      (normalizeHexColor(b.theme[key]) || b.theme[key])
    ) {
      return false;
    }
  }
  return true;
}

export function AdminBrandingTab({
  onDirtyChange,
  can,
}: AdminTabNavigationProps = {}) {
  const canEditBranding = can ? can('settings', 'edit') || can('settings', 'manage') : true;
  const { savedBranding, setPreviewBranding, applySavedBranding } = useBranding();

  const [draft, setDraft] = useState<BrandingConfig>(() =>
    cloneBranding(savedBranding)
  );
  const [hexInputs, setHexInputs] = useState<Record<keyof ThemeColors, string>>(() => {
    const map = {} as Record<keyof ThemeColors, string>;
    for (const k of COLOR_TOKEN_KEYS) {
      map[k] = savedBranding.theme[k];
    }
    return map;
  });

  const [activeSection, setActiveSection] = useState<SectionTab>('colors');
  const [previewMode, setPreviewMode] = useState<PreviewMode>('portal');
  const [livePreviewOnApp, setLivePreviewOnApp] = useState(true);

  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingFavicon, setUploadingFavicon] = useState(false);
  const [removingAsset, setRemovingAsset] = useState<'logo' | 'favicon' | null>(null);
  const [resetting, setResetting] = useState(false);

  const [showResetModal, setShowResetModal] = useState(false);
  const [resetIdentityAndLogos, setResetIdentityAndLogos] = useState(true);

  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const faviconInputRef = useRef<HTMLInputElement | null>(null);
  const previewSurfaceRef = useRef<HTMLDivElement | null>(null);

  // Sync draft when savedBranding arrives/changes externally (e.g., after upload or reset)
  useEffect(() => {
    setDraft((prev) => ({
      ...prev,
      application: {
        ...prev.application,
        logoUrl: savedBranding.application.logoUrl,
        faviconUrl: savedBranding.application.faviconUrl,
      },
      updatedAt: savedBranding.updatedAt,
    }));
  }, [
    savedBranding.application.logoUrl,
    savedBranding.application.faviconUrl,
    savedBranding.updatedAt,
  ]);

  const isDirty = useMemo(
    () => !areBrandingsEqual(draft, savedBranding),
    [draft, savedBranding]
  );

  const accessibility = useMemo(
    () => validateThemeAccessibility(draft.theme),
    [draft.theme]
  );

  const detectedPreset: ThemePresetId = useMemo(
    () => detectMatchingPreset(draft.theme),
    [draft.theme]
  );

  const previewCssVars = useMemo(
    () => buildThemeCssVariables(draft.theme),
    [draft.theme]
  );

  // Apply scoped preview CSS variables on the dedicated miniature preview surface
  useEffect(() => {
    const el = previewSurfaceRef.current;
    if (!el) return;
    for (const [k, v] of Object.entries(previewCssVars)) {
      el.style.setProperty(k.replace('--app-', '--pv-'), v);
    }
  }, [previewCssVars, previewMode]);

  // Propagate live preview across the real app when enabled
  useEffect(() => {
    if (livePreviewOnApp && isDirty) {
      setPreviewBranding(draft);
    } else {
      setPreviewBranding(null);
    }
  }, [livePreviewOnApp, isDirty, draft, setPreviewBranding]);

  // Clear preview and dirty state on unmount
  useEffect(() => {
    return () => {
      setPreviewBranding(null);
      onDirtyChange?.(false);
    };
  }, [setPreviewBranding, onDirtyChange]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  function syncHexInputsFromTheme(colors: ThemeColors) {
    const next = {} as Record<keyof ThemeColors, string>;
    for (const k of COLOR_TOKEN_KEYS) {
      next[k] = colors[k];
    }
    setHexInputs(next);
  }

  function handleColorPickerChange(key: keyof ThemeColors, value: string) {
    const norm = normalizeHexColor(value) || value.toUpperCase();
    setHexInputs((prev) => ({ ...prev, [key]: norm }));
    setDraft((prev) => {
      const nextTheme: ThemeColors = { ...prev.theme, [key]: norm };
      return {
        ...prev,
        theme: {
          ...nextTheme,
          presetId: detectMatchingPreset(nextTheme),
        },
      };
    });
    setFeedback('');
    setErrorMsg('');
  }

  function handleHexInputChange(key: keyof ThemeColors, rawValue: string) {
    const formatted = rawValue.startsWith('#')
      ? rawValue.toUpperCase().slice(0, 7)
      : `#${rawValue.toUpperCase()}`.slice(0, 7);
    setHexInputs((prev) => ({ ...prev, [key]: formatted }));

    const norm = normalizeHexColor(formatted);
    if (norm) {
      setDraft((prev) => {
        const nextTheme: ThemeColors = { ...prev.theme, [key]: norm };
        return {
          ...prev,
          theme: {
            ...nextTheme,
            presetId: detectMatchingPreset(nextTheme),
          },
        };
      });
      setFeedback('');
      setErrorMsg('');
    }
  }

  function handleHexInputBlur(key: keyof ThemeColors) {
    const norm = normalizeHexColor(hexInputs[key]);
    if (!norm) {
      setHexInputs((prev) => ({ ...prev, [key]: draft.theme[key] }));
    } else {
      setHexInputs((prev) => ({ ...prev, [key]: norm }));
    }
  }

  function handleSelectPreset(presetId: Exclude<ThemePresetId, 'custom'>) {
    const preset = THEME_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    syncHexInputsFromTheme(preset.colors);
    setDraft((prev) => ({
      ...prev,
      theme: {
        presetId: preset.id,
        ...preset.colors,
      },
    }));
    setFeedback('');
    setErrorMsg('');
  }

  function handleAutoFixContrast() {
    const fixed = autoFixThemeContrast(draft.theme);
    syncHexInputsFromTheme(fixed);
    setDraft((prev) => ({
      ...prev,
      theme: {
        presetId: detectMatchingPreset(fixed),
        ...fixed,
      },
    }));
    setFeedback('Contrast automatically adjusted to pass WCAG AA legibility checks.');
    setErrorMsg('');
  }

  function handleCancelChanges() {
    const reverted = cloneBranding(savedBranding);
    setDraft(reverted);
    syncHexInputsFromTheme(reverted.theme);
    setPreviewBranding(null);
    setErrorMsg('');
    setFeedback('Unsaved appearance edits discarded.');
  }

  async function handleSaveBranding() {
    if (!accessibility.valid) {
      setErrorMsg(
        'Cannot save: one or more color pairs fail readability contrast checks. Adjust colors or click Auto-Fix Contrast.'
      );
      return;
    }
    if (draft.application.appName.trim().length < 2) {
      setErrorMsg('Application Name must be at least 2 characters.');
      setActiveSection('identity');
      return;
    }
    if (draft.application.instituteName.trim().length < 2) {
      setErrorMsg('Institute Name must be at least 2 characters.');
      setActiveSection('identity');
      return;
    }

    setSaving(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const saved = await apiRequest<BrandingConfig>('/api/admin/branding', {
        method: 'PUT',
        body: {
          application: {
            appName: draft.application.appName.trim(),
            instituteName: draft.application.instituteName.trim(),
            tagline: draft.application.tagline.trim(),
            loginPageTitle: draft.application.loginPageTitle.trim(),
            footerText: draft.application.footerText.trim(),
            sidebarLogoSize: draft.application.sidebarLogoSize,
            loginLogoSize: draft.application.loginLogoSize,
          },
          theme: {
            primaryColor: draft.theme.primaryColor,
            secondaryColor: draft.theme.secondaryColor,
            backgroundColor: draft.theme.backgroundColor,
            sidebarColor: draft.theme.sidebarColor,
            headerColor: draft.theme.headerColor,
            buttonColor: draft.theme.buttonColor,
            buttonHoverColor: draft.theme.buttonHoverColor,
            cardBackgroundColor: draft.theme.cardBackgroundColor,
            textColor: draft.theme.textColor,
            headingColor: draft.theme.headingColor,
            borderColor: draft.theme.borderColor,
            activeMenuColor: draft.theme.activeMenuColor,
            loginBackgroundColor: draft.theme.loginBackgroundColor,
          },
        },
      });
      applySavedBranding(saved);
      setDraft(cloneBranding(saved));
      syncHexInputsFromTheme(saved.theme);
      setFeedback(
        'Appearance & branding settings saved and applied globally across Admin, Teacher, and Student portals.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save branding settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAssetUpload(
    kind: 'logo' | 'favicon',
    file: File | null | undefined
  ) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg('File exceeds the 2 MB upload limit. Please select a smaller image.');
      return;
    }
    setErrorMsg('');
    setFeedback('');
    if (kind === 'logo') setUploadingLogo(true);
    else setUploadingFavicon(true);

    try {
      const formData = new FormData();
      formData.append('kind', kind);
      formData.append('file', file);

      const updated = await apiRequest<BrandingConfig>('/api/admin/branding/upload', {
        method: 'POST',
        body: formData,
        isFormData: true,
      });

      applySavedBranding(updated);
      setDraft((prev) => ({
        ...prev,
        application: {
          ...prev.application,
          logoUrl: updated.application.logoUrl,
          faviconUrl: updated.application.faviconUrl,
        },
        updatedAt: updated.updatedAt,
      }));
      setFeedback(
        kind === 'logo'
          ? 'Custom application logo uploaded and applied across all portals and reports.'
          : 'Custom browser favicon uploaded and applied.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to upload ${kind}.`);
    } finally {
      if (kind === 'logo') {
        setUploadingLogo(false);
        if (logoInputRef.current) logoInputRef.current.value = '';
      } else {
        setUploadingFavicon(false);
        if (faviconInputRef.current) faviconInputRef.current.value = '';
      }
    }
  }

  async function handleRemoveAsset(kind: 'logo' | 'favicon') {
    setRemovingAsset(kind);
    setErrorMsg('');
    setFeedback('');
    try {
      const updated = await apiRequest<BrandingConfig>(
        `/api/admin/branding/asset/${kind}`,
        { method: 'DELETE' }
      );
      applySavedBranding(updated);
      setDraft((prev) => ({
        ...prev,
        application: {
          ...prev.application,
          logoUrl: updated.application.logoUrl,
          faviconUrl: updated.application.faviconUrl,
        },
        updatedAt: updated.updatedAt,
      }));
      setFeedback(
        kind === 'logo'
          ? 'Custom logo removed. Default emblem restored.'
          : 'Custom favicon removed. Default favicon restored.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to remove ${kind}.`);
    } finally {
      setRemovingAsset(null);
    }
  }

  async function handleConfirmResetDefault() {
    setResetting(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const restored = await apiRequest<BrandingConfig>('/api/admin/branding/reset', {
        method: 'POST',
        body: { resetIdentityAndLogos },
      });
      applySavedBranding(restored);
      setDraft(cloneBranding(restored));
      syncHexInputsFromTheme(restored.theme);
      setShowResetModal(false);
      setFeedback(
        resetIdentityAndLogos
          ? 'Default Light Blue & White theme, application name, and emblem restored. All student, teacher, examination, and result records remain intact.'
          : 'Default Light Blue & White color palette restored while keeping your institute name and logo.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to restore default theme.');
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Palette className="w-5 h-5 text-[#2196F3] shrink-0" />
            <h2 className="text-base sm:text-lg font-bold text-[#172B4D] dark:text-white truncate">
              Appearance & Branding Settings
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Customize colors, logos, favicon, and institute identity globally across Admin, Teacher, Student portals, and PDF reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!canEditBranding ? (
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-3 py-1.5 rounded-lg border border-[#DCE8F8] dark:border-slate-700 bg-[#F8FBFF] dark:bg-slate-800/70">
              View-Only Access
            </span>
          ) : (
            <>
              {isDirty && (
                <span className="text-xs font-semibold text-amber-700 dark:text-amber-400 mr-1">
                  Unsaved changes
                </span>
              )}
              <button
                type="button"
                disabled={!isDirty || saving}
                onClick={handleCancelChanges}
                className="px-3.5 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] dark:hover:bg-slate-700 border border-[#CBDDF5] dark:border-slate-700 rounded-lg disabled:opacity-45 whitespace-nowrap transition-colors"
              >
                Cancel Changes
              </button>
              <button
                type="button"
                onClick={() => setShowResetModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-[#F3F8FF] dark:hover:bg-slate-800 border border-[#CBDDF5] dark:border-slate-700 rounded-lg whitespace-nowrap transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore Default Theme
              </button>
              <button
                type="button"
                disabled={saving || !accessibility.valid}
                onClick={handleSaveBranding}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 rounded-lg whitespace-nowrap transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save & Apply Changes'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Feedback & Error Notices */}
      {feedback && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback('')}
            aria-label="Dismiss notification"
            className="p-1 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-medium text-red-700 dark:text-red-300 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            aria-label="Dismiss error"
            className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-900"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Two-Column Workspace: Config (7 cols) + Sticky Live Preview (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT: Configuration Workspace */}
        <div className="xl:col-span-7 space-y-6">
          {/* Section Switcher + Live App Preview Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE8F8] dark:border-slate-800 pb-3">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist">
              {[
                { id: 'colors' as SectionTab, label: 'Colors & Presets', icon: Palette },
                { id: 'logos' as SectionTab, label: 'Logo & Favicon', icon: ImageIcon },
                { id: 'identity' as SectionTab, label: 'Application Name & Text', icon: Type },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeSection === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveSection(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-[#2196F3] text-white'
                        : 'bg-white dark:bg-slate-900 text-[#334E68] dark:text-slate-300 border border-[#DCE8F8] dark:border-slate-800 hover:bg-[#F3F8FF] dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#334E68] dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={livePreviewOnApp}
                onChange={(e) => setLivePreviewOnApp(e.target.checked)}
                className="rounded border-[#CBDDF5] text-[#2196F3] focus:ring-[#2196F3]"
              />
              Live preview on workspace
            </label>
          </div>

          {/* SECTION 1: COLORS & PRESETS */}
          {activeSection === 'colors' && (
            <div className="space-y-6">
              {/* Presets Grid */}
              <section className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
                      Theme Presets
                    </h3>
                    <p className="text-xs text-slate-500">
                      Start from a balanced institutional theme or fine-tune any token below.
                    </p>
                  </div>
                  <span className="text-xs font-mono-tabular font-semibold text-[#2196F3]">
                    Active:{' '}
                    {detectedPreset === 'custom'
                      ? 'Custom Theme'
                      : THEME_PRESETS.find((p) => p.id === detectedPreset)?.name}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {THEME_PRESETS.map((preset) => {
                    const isSelected = detectedPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPreset(preset.id)}
                        className={`text-left p-3.5 rounded-xl border transition-colors ${
                          isSelected
                            ? 'border-[#2196F3] bg-[#F3F8FF] dark:bg-slate-800 ring-1 ring-[#2196F3]'
                            : 'border-[#DCE8F8] dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-[#64B5F6]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 mb-2.5">
                          {[
                            preset.colors.primaryColor,
                            preset.colors.secondaryColor,
                            preset.colors.sidebarColor,
                            preset.colors.backgroundColor,
                            preset.colors.buttonColor,
                          ].map((swatch, idx) => (
                            <span
                              key={idx}
                              className="w-5 h-5 rounded border border-slate-300/80 dark:border-slate-600 shrink-0"
                              style={{ backgroundColor: swatch }}
                            />
                          ))}
                        </div>
                        <div className="text-xs font-bold text-[#172B4D] dark:text-white">
                          {preset.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                          {preset.description}
                        </div>
                      </button>
                    );
                  })}

                  {/* Custom Theme Indicator Tile */}
                  <div
                    className={`p-3.5 rounded-xl border ${
                      detectedPreset === 'custom'
                        ? 'border-[#2196F3] bg-[#F3F8FF] dark:bg-slate-800 ring-1 ring-[#2196F3]'
                        : 'border-dashed border-[#CBDDF5] dark:border-slate-700 bg-[#F8FBFF]/60 dark:bg-slate-900/50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 mb-2.5">
                      {[
                        draft.theme.primaryColor,
                        draft.theme.secondaryColor,
                        draft.theme.sidebarColor,
                        draft.theme.backgroundColor,
                        draft.theme.buttonColor,
                      ].map((swatch, idx) => (
                        <span
                          key={idx}
                          className="w-5 h-5 rounded border border-slate-300/80 dark:border-slate-600 shrink-0"
                          style={{ backgroundColor: swatch }}
                        />
                      ))}
                    </div>
                    <div className="text-xs font-bold text-[#172B4D] dark:text-white">
                      Custom Theme
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {detectedPreset === 'custom'
                        ? 'Customized color palette currently active.'
                        : 'Edit any color below to create a custom theme.'}
                    </div>
                  </div>
                </div>
              </section>

              {/* WCAG Contrast & Readability Checker */}
              <section
                aria-label="Accessibility contrast validation"
                className={`p-5 rounded-xl border space-y-3 ${
                  accessibility.valid
                    ? 'bg-white dark:bg-slate-900 border-[#DCE8F8] dark:border-slate-800'
                    : 'bg-red-50/50 dark:bg-red-950/20 border-red-300 dark:border-red-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {accessibility.valid ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                    )}
                    <div>
                      <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
                        Automatic Contrast & Readability Guard
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {accessibility.valid
                          ? 'All 7 foreground/background contrast checks pass WCAG readability thresholds.'
                          : `${accessibility.issues.length} readability issue(s) detected. Saving is paused until text and buttons are clearly visible.`}
                      </p>
                    </div>
                  </div>
                  {!accessibility.valid && (
                    <button
                      type="button"
                      onClick={handleAutoFixContrast}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] rounded-lg whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Auto-Fix Contrast
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {accessibility.checks.map((check) => (
                    <div
                      key={check.id}
                      className={`p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                        check.passed
                          ? 'border-[#E6F0FC] dark:border-slate-800 bg-[#F8FBFF]/60 dark:bg-slate-800/40'
                          : 'border-red-300 dark:border-red-800 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#172B4D] dark:text-white truncate">
                          {check.label}
                        </div>
                        {!check.passed && (
                          <div className="text-[11px] text-red-600 dark:text-red-400 mt-0.5">
                            {check.remediation}
                          </div>
                        )}
                      </div>
                      <div className="shrink-0 text-right font-mono-tabular">
                        <div
                          className={`font-bold ${
                            check.passed
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {check.ratio.toFixed(1)}:1 {check.passed ? 'Pass' : 'Fail'}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Min {check.minRatio}:1
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* All 13 Color Pickers Grouped */}
              {COLOR_GROUPS.map((group) => (
                <section
                  key={group.title}
                  className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4"
                >
                  <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
                    {group.title}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {group.fields.map((field) => {
                      const rawHex = hexInputs[field.key] ?? draft.theme[field.key];
                      const isInvalidHex = !normalizeHexColor(rawHex);
                      return (
                        <div
                          key={field.key}
                          className="p-3 rounded-lg border border-[#E6F0FC] dark:border-slate-800 bg-[#F8FBFF]/50 dark:bg-slate-800/30 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <label
                              htmlFor={`hex-${field.key}`}
                              className="text-xs font-semibold text-[#172B4D] dark:text-white"
                            >
                              {field.label}
                            </label>
                            <span className="text-[10px] font-mono-tabular text-slate-400">
                              {draft.theme[field.key]}
                            </span>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <input
                              type="color"
                              aria-label={`${field.label} picker`}
                              value={draft.theme[field.key]}
                              onChange={(e) =>
                                handleColorPickerChange(field.key, e.target.value)
                              }
                              className="w-10 h-9 p-0.5 rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer shrink-0"
                            />
                            <input
                              id={`hex-${field.key}`}
                              type="text"
                              value={rawHex}
                              onChange={(e) =>
                                handleHexInputChange(field.key, e.target.value)
                              }
                              onBlur={() => handleHexInputBlur(field.key)}
                              maxLength={7}
                              placeholder="#2196F3"
                              aria-label={`${field.label} HEX code`}
                              className={`flex-1 px-3 py-2 text-xs font-mono-tabular uppercase rounded-lg border bg-white dark:bg-slate-900 text-[#172B4D] dark:text-white ${
                                isInvalidHex
                                  ? 'border-red-500 focus:ring-red-500'
                                  : 'border-[#CBDDF5] dark:border-slate-700'
                              }`}
                            />
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {field.hint}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* SECTION 2: LOGO & FAVICON CUSTOMIZATION */}
          {activeSection === 'logos' && (
            <div className="space-y-6">
              {/* Primary Application Logo */}
              <section className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
                      Application Logo
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Upload PNG, JPG, SVG, or WEBP (max 2 MB). Transparent backgrounds are preserved across all portals, login pages, and PDF reports.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept=".png,.jpg,.jpeg,.svg,.webp,image/png,image/jpeg,image/svg+xml,image/webp"
                      onChange={(e) => handleAssetUpload('logo', e.target.files?.[0])}
                      className="hidden"
                      aria-label="Upload application logo file"
                    />
                    <button
                      type="button"
                      disabled={uploadingLogo}
                      onClick={() => logoInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingLogo
                        ? 'Uploading...'
                        : draft.application.logoUrl
                        ? 'Replace Logo'
                        : 'Upload Logo'}
                    </button>
                    {draft.application.logoUrl && (
                      <button
                        type="button"
                        disabled={removingAsset === 'logo'}
                        onClick={() => handleRemoveAsset('logo')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 border border-red-200 dark:border-red-900 rounded-lg whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                {/* Transparent Checkerboard Preview */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-[#DCE8F8] dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#172B4D] dark:text-white">
                        Sidebar & Header Preview
                      </span>
                      <span className="font-mono-tabular text-slate-500">
                        {draft.application.sidebarLogoSize}px
                      </span>
                    </div>
                    <div className="h-24 rounded-lg checkerboard-surface border border-[#DCE8F8] dark:border-slate-700 flex items-center justify-center p-3">
                      <BrandLogo
                        variant="sidebar"
                        sizeOverride={draft.application.sidebarLogoSize}
                        logoUrlOverride={draft.application.logoUrl}
                        primaryColorOverride={draft.theme.primaryColor}
                        altText={draft.application.appName}
                      />
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-[#DCE8F8] dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#172B4D] dark:text-white">
                        Login Page Preview
                      </span>
                      <span className="font-mono-tabular text-slate-500">
                        {draft.application.loginLogoSize}px
                      </span>
                    </div>
                    <div className="h-24 rounded-lg checkerboard-surface border border-[#DCE8F8] dark:border-slate-700 flex items-center justify-center p-3">
                      <BrandLogo
                        variant="login"
                        sizeOverride={draft.application.loginLogoSize}
                        logoUrlOverride={draft.application.logoUrl}
                        primaryColorOverride={draft.theme.primaryColor}
                        altText={draft.application.appName}
                      />
                    </div>
                  </div>
                </div>

                {/* Separate Logo Size Sliders */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-2 border-t border-[#E6F0FC] dark:border-slate-800">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor="sidebar-logo-size"
                        className="font-semibold text-[#172B4D] dark:text-white"
                      >
                        Sidebar Logo Size
                      </label>
                      <span className="font-mono-tabular font-semibold text-[#2196F3]">
                        {draft.application.sidebarLogoSize} px
                      </span>
                    </div>
                    <input
                      id="sidebar-logo-size"
                      type="range"
                      min={24}
                      max={72}
                      step={2}
                      value={draft.application.sidebarLogoSize}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          application: {
                            ...prev.application,
                            sidebarLogoSize: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full accent-[#2196F3]"
                    />
                    <div className="flex justify-between text-[10px] font-mono-tabular text-slate-400">
                      <span>24px</span>
                      <span>48px</span>
                      <span>72px</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor="login-logo-size"
                        className="font-semibold text-[#172B4D] dark:text-white"
                      >
                        Login Page Logo Size
                      </label>
                      <span className="font-mono-tabular font-semibold text-[#2196F3]">
                        {draft.application.loginLogoSize} px
                      </span>
                    </div>
                    <input
                      id="login-logo-size"
                      type="range"
                      min={32}
                      max={120}
                      step={2}
                      value={draft.application.loginLogoSize}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          application: {
                            ...prev.application,
                            loginLogoSize: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full accent-[#2196F3]"
                    />
                    <div className="flex justify-between text-[10px] font-mono-tabular text-slate-400">
                      <span>32px</span>
                      <span>76px</span>
                      <span>120px</span>
                    </div>
                  </div>
                </div>
              </section>

              {/* Browser Favicon Section */}
              <section className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
                      Browser Favicon
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Appears in browser tabs and bookmarks. Accepts PNG, ICO, SVG, JPG, or WEBP (square 32×32 or 64×64 recommended).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={faviconInputRef}
                      type="file"
                      accept=".png,.ico,.svg,.jpg,.jpeg,.webp,image/png,image/x-icon,image/svg+xml,image/jpeg,image/webp"
                      onChange={(e) => handleAssetUpload('favicon', e.target.files?.[0])}
                      className="hidden"
                      aria-label="Upload favicon file"
                    />
                    <button
                      type="button"
                      disabled={uploadingFavicon}
                      onClick={() => faviconInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 rounded-lg whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingFavicon
                        ? 'Uploading...'
                        : draft.application.faviconUrl
                        ? 'Replace Favicon'
                        : 'Upload Favicon'}
                    </button>
                    {draft.application.faviconUrl && (
                      <button
                        type="button"
                        disabled={removingAsset === 'favicon'}
                        onClick={() => handleRemoveAsset('favicon')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 border border-red-200 dark:border-red-900 rounded-lg whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                {/* Browser Tab Preview */}
                <div className="p-3 rounded-lg bg-[#F3F8FF] dark:bg-slate-800/60 border border-[#DCE8F8] dark:border-slate-700 flex items-center gap-3">
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-t-lg bg-white dark:bg-slate-900 border border-[#CBDDF5] dark:border-slate-700 text-xs max-w-xs">
                    {draft.application.faviconUrl ? (
                      <img
                        src={draft.application.faviconUrl}
                        alt="Browser favicon preview"
                        className="w-4 h-4 object-contain shrink-0"
                      />
                    ) : (
                      <span
                        className="w-4 h-4 rounded text-white text-[9px] font-bold flex items-center justify-center shrink-0"
                        style={{ backgroundColor: draft.theme.primaryColor }}
                      >
                        S
                      </span>
                    )}
                    <span className="truncate font-medium text-[#172B4D] dark:text-white">
                      {draft.application.appName}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {draft.application.faviconUrl
                      ? 'Custom favicon active'
                      : 'Using default generated emblem favicon'}
                  </span>
                </div>
              </section>
            </div>
          )}

          {/* SECTION 3: APPLICATION NAME & BRANDING TEXT */}
          {activeSection === 'identity' && (
            <section className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
                  Application Name & Institutional Branding
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Updates portal headers, browser title, login pages, examination sheets, PDF reports, and footers globally.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label
                    htmlFor="brand-app-name"
                    className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200"
                  >
                    Application Name *
                  </label>
                  <input
                    id="brand-app-name"
                    type="text"
                    required
                    maxLength={120}
                    value={draft.application.appName}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        application: { ...prev.application, appName: e.target.value },
                      }))
                    }
                    placeholder="Super Sonic Computers Education"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="brand-institute-name"
                    className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200"
                  >
                    Institute Name *
                  </label>
                  <input
                    id="brand-institute-name"
                    type="text"
                    required
                    maxLength={140}
                    value={draft.application.instituteName}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        application: {
                          ...prev.application,
                          instituteName: e.target.value,
                        },
                      }))
                    }
                    placeholder="Super Sonic Computers Education"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label
                    htmlFor="brand-tagline"
                    className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200"
                  >
                    Tagline
                  </label>
                  <input
                    id="brand-tagline"
                    type="text"
                    maxLength={200}
                    value={draft.application.tagline}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        application: { ...prev.application, tagline: e.target.value },
                      }))
                    }
                    placeholder="Learn, Practice, Perform & Succeed."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label
                    htmlFor="brand-login-title"
                    className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200"
                  >
                    Login Page Title
                  </label>
                  <input
                    id="brand-login-title"
                    type="text"
                    maxLength={140}
                    value={draft.application.loginPageTitle}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        application: {
                          ...prev.application,
                          loginPageTitle: e.target.value,
                        },
                      }))
                    }
                    placeholder="Super Sonic Computers Education"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label
                    htmlFor="brand-footer-text"
                    className="block text-xs font-semibold text-[#172B4D] dark:text-slate-200"
                  >
                    Footer Text
                  </label>
                  <input
                    id="brand-footer-text"
                    type="text"
                    maxLength={220}
                    value={draft.application.footerText}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        application: {
                          ...prev.application,
                          footerText: e.target.value,
                        },
                      }))
                    }
                    placeholder="© Super Sonic Computers Education · Online Examination & Performance Platform"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white"
                  />
                </div>
              </div>
            </section>
          )}
        </div>

        {/* RIGHT: Sticky Live Theme Preview Pane */}
        <aside className="xl:col-span-5 xl:sticky xl:top-20 space-y-3">
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-[#2196F3]" />
                <h3 className="text-sm font-bold text-[#172B4D] dark:text-white">
                  Live Theme Preview
                </h3>
              </div>

              <div className="inline-flex rounded-lg border border-[#DCE8F8] dark:border-slate-700 overflow-hidden text-[11px] font-semibold">
                {[
                  { id: 'portal' as PreviewMode, label: 'Portal', icon: Monitor },
                  { id: 'login' as PreviewMode, label: 'Login', icon: Lock },
                  { id: 'exam' as PreviewMode, label: 'Exam & Report', icon: ClipboardCheck },
                ].map((m) => {
                  const Icon = m.icon;
                  const active = previewMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPreviewMode(m.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 whitespace-nowrap transition-colors ${
                        active
                          ? 'bg-[#2196F3] text-white'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-[#F3F8FF] dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scoped Preview Canvas driven strictly by draft CSS tokens */}
            <div
              ref={previewSurfaceRef}
              className="rounded-xl overflow-hidden border [border-color:var(--pv-border)] shadow-sm"
            >
              {/* PORTAL VIEW PREVIEW */}
              {previewMode === 'portal' && (
                <div className="flex min-h-[340px] [background-color:var(--pv-bg)]">
                  {/* Mini Sidebar */}
                  <div className="w-36 shrink-0 flex flex-col border-r [background-color:var(--pv-sidebar-bg)] [border-color:var(--pv-sidebar-border)] p-2.5">
                    <div
                      className={`pb-2.5 mb-2 border-b [border-color:var(--pv-sidebar-border)] ${
                        draft.application.logoUrl
                          ? 'flex flex-col items-start gap-1.5'
                          : 'flex items-center gap-2'
                      }`}
                    >
                      <BrandLogo
                        variant="sidebar"
                        sizeOverride={Math.min(30, draft.application.sidebarLogoSize)}
                        logoUrlOverride={draft.application.logoUrl}
                        primaryColorOverride={draft.theme.primaryColor}
                      />
                      <div className="min-w-0 w-full">
                        <div className="text-[10px] font-bold leading-tight truncate [color:var(--pv-sidebar-text)]">
                          {draft.application.appName || 'App Name'}
                        </div>
                        <div className="text-[9px] truncate [color:var(--pv-sidebar-muted)]">
                          Admin Portal
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1 text-[10px] font-semibold">
                      <div className="px-2 py-1.5 rounded-md [background-color:var(--pv-active-menu-bg)] [color:var(--pv-active-menu-text)]">
                        Dashboard
                      </div>
                      <div className="px-2 py-1.5 rounded-md [color:var(--pv-sidebar-text)] opacity-80">
                        Students
                      </div>
                      <div className="px-2 py-1.5 rounded-md [color:var(--pv-sidebar-text)] opacity-80">
                        Subjects
                      </div>
                      <div className="px-2 py-1.5 rounded-md [color:var(--pv-sidebar-text)] opacity-80">
                        Examinations
                      </div>
                    </div>
                  </div>

                  {/* Mini Workspace */}
                  <div className="flex-1 flex flex-col min-w-0">
                    <div className="px-3 py-2 border-b [background-color:var(--pv-header-bg)] [border-color:var(--pv-header-border)] flex items-center justify-between gap-2">
                      <div className="text-[11px] font-bold truncate [color:var(--pv-header-text)]">
                        Dashboard Overview
                      </div>
                      <span className="text-[9px] font-semibold [color:var(--pv-header-muted)]">
                        Admin
                      </span>
                    </div>

                    <div className="p-3 space-y-2.5 flex-1">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-2.5 rounded-lg border [background-color:var(--pv-card-bg)] [border-color:var(--pv-border)]">
                          <div className="text-[9px] [color:var(--pv-text)] opacity-80">
                            Total Students
                          </div>
                          <div className="text-sm font-extrabold font-mono-tabular mt-0.5 [color:var(--pv-heading)]">
                            248
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg border [background-color:var(--pv-card-bg)] [border-color:var(--pv-border)]">
                          <div className="text-[9px] [color:var(--pv-text)] opacity-80">
                            Avg Score
                          </div>
                          <div className="text-sm font-extrabold font-mono-tabular mt-0.5 [color:var(--pv-primary-text)]">
                            84.5%
                          </div>
                        </div>
                      </div>

                      <div className="p-3 rounded-lg border [background-color:var(--pv-card-bg)] [border-color:var(--pv-border)] space-y-2">
                        <div className="text-[11px] font-bold [color:var(--pv-heading)]">
                          {draft.application.instituteName || 'Institute Name'}
                        </div>
                        <p className="text-[10px] leading-relaxed [color:var(--pv-text)]">
                          {draft.application.tagline || 'Tagline preview'}
                        </p>
                        <div className="flex items-center gap-2 pt-1">
                          <span className="px-2.5 py-1 rounded text-[10px] font-semibold [background-color:var(--pv-button-bg)] [color:var(--pv-button-text)]">
                            Primary Action
                          </span>
                          <span className="px-2.5 py-1 rounded text-[10px] font-semibold [background-color:var(--pv-button-hover)] [color:var(--pv-button-hover-text)]">
                            Hover State
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="px-3 py-1.5 border-t text-[9px] truncate [background-color:var(--pv-header-bg)] [border-color:var(--pv-border)] [color:var(--pv-text)] opacity-75">
                      {draft.application.footerText || 'Institute Footer Text'}
                    </div>
                  </div>
                </div>
              )}

              {/* LOGIN PAGE PREVIEW */}
              {previewMode === 'login' && (
                <div className="min-h-[340px] flex flex-col [background-color:var(--pv-login-bg)]">
                  <div className="px-3 py-2 border-b [background-color:var(--pv-header-bg)] [border-color:var(--pv-header-border)] flex items-center gap-2">
                    <BrandLogo
                      variant="compact"
                      sizeOverride={24}
                      logoUrlOverride={draft.application.logoUrl}
                      primaryColorOverride={draft.theme.primaryColor}
                    />
                    <span className="text-[10px] font-bold truncate [color:var(--pv-header-text)]">
                      {draft.application.appName}
                    </span>
                  </div>

                  <div className="flex-1 flex items-center justify-center p-4">
                    <div className="w-full max-w-[260px] p-4 rounded-xl border [background-color:var(--pv-card-bg)] [border-color:var(--pv-border)] space-y-3 text-center">
                      <div className="flex justify-center">
                        <BrandLogo
                          variant="login"
                          sizeOverride={Math.min(56, draft.application.loginLogoSize)}
                          logoUrlOverride={draft.application.logoUrl}
                          primaryColorOverride={draft.theme.primaryColor}
                        />
                      </div>
                      <div>
                        <div className="text-xs font-extrabold [color:var(--pv-heading)]">
                          {draft.application.loginPageTitle || draft.application.appName}
                        </div>
                        <div className="text-[10px] mt-0.5 [color:var(--pv-text)]">
                          {draft.application.tagline}
                        </div>
                      </div>

                      <div className="space-y-1.5 text-left">
                        <div className="h-7 rounded border px-2 flex items-center text-[10px] [border-color:var(--pv-border)] [color:var(--pv-text)] opacity-75">
                          Username / Student ID
                        </div>
                        <div className="h-7 rounded border px-2 flex items-center text-[10px] [border-color:var(--pv-border)] [color:var(--pv-text)] opacity-75">
                          ••••••••••
                        </div>
                      </div>

                      <div className="py-1.5 rounded-lg text-[11px] font-semibold [background-color:var(--pv-button-bg)] [color:var(--pv-button-text)]">
                        Sign In to Portal
                      </div>
                    </div>
                  </div>

                  <div className="px-3 py-1.5 border-t text-center text-[9px] truncate [background-color:var(--pv-header-bg)] [border-color:var(--pv-border)] [color:var(--pv-text)] opacity-75">
                    {draft.application.footerText}
                  </div>
                </div>
              )}

              {/* EXAM & RESULTS PREVIEW */}
              {previewMode === 'exam' && (
                <div className="min-h-[340px] flex flex-col [background-color:var(--pv-bg)]">
                  <div className="px-3 py-2 border-b [background-color:var(--pv-header-bg)] [border-color:var(--pv-header-border)] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <BrandLogo
                        variant="compact"
                        sizeOverride={24}
                        logoUrlOverride={draft.application.logoUrl}
                        primaryColorOverride={draft.theme.primaryColor}
                      />
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold truncate [color:var(--pv-header-text)]">
                          MS Excel Practical Assessment
                        </div>
                        <div className="text-[9px] truncate [color:var(--pv-header-muted)]">
                          {draft.application.instituteName}
                        </div>
                      </div>
                    </div>
                    <span className="text-[10px] font-mono-tabular font-bold [color:var(--pv-primary-text)]">
                      24:18
                    </span>
                  </div>

                  <div className="p-3 space-y-2.5 flex-1">
                    <div className="p-3 rounded-lg border [background-color:var(--pv-card-bg)] [border-color:var(--pv-border)] space-y-2">
                      <div className="text-[10px] font-semibold [color:var(--pv-primary-text)]">
                        Question 4 of 25 · 4 Marks
                      </div>
                      <div className="text-[11px] font-bold [color:var(--pv-heading)]">
                        Which shortcut creates an absolute cell reference in spreadsheets?
                      </div>
                      <div className="space-y-1 text-[10px]">
                        <div className="px-2 py-1 rounded border [background-color:var(--pv-active-menu-bg)] [border-color:var(--pv-primary)] [color:var(--pv-active-menu-text)] font-semibold">
                          A. F4
                        </div>
                        <div className="px-2 py-1 rounded border [border-color:var(--pv-border)] [color:var(--pv-text)]">
                          B. Ctrl + Shift + R
                        </div>
                      </div>
                      <div className="flex justify-end pt-1">
                        <span className="px-2.5 py-1 rounded text-[10px] font-semibold [background-color:var(--pv-button-bg)] [color:var(--pv-button-text)]">
                          Save & Next
                        </span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg border [background-color:var(--pv-card-bg)] [border-color:var(--pv-border)] flex items-center justify-between text-[10px]">
                      <div>
                        <div className="font-bold [color:var(--pv-heading)]">
                          PDF Report Header Preview
                        </div>
                        <div className="[color:var(--pv-text)] opacity-80">
                          {draft.application.instituteName} · Score Card
                        </div>
                      </div>
                      <span className="font-mono-tabular font-extrabold text-xs [color:var(--pv-secondary)]">
                        92%
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Changes preview instantly. Click <strong>Save & Apply Changes</strong> to publish globally across all devices and user sessions.
            </div>
          </div>
        </aside>
      </div>

      {/* Restore Default Theme Confirmation Modal */}
      {showResetModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-default-theme-title"
        >
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 shadow-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-5 h-5 text-[#2196F3]" />
                <h3
                  id="restore-default-theme-title"
                  className="text-base font-bold text-[#172B4D] dark:text-white"
                >
                  Restore Default Theme?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowResetModal(false)}
                aria-label="Close confirmation dialog"
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-[#334E68] dark:text-slate-300">
              This will restore the original <strong>Light Blue & White</strong> institutional theme across Admin, Teacher, and Student portals. All student, teacher, subject, examination, and result records will remain completely untouched.
            </p>

            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#F8FBFF] dark:bg-slate-800/60 border border-[#DCE8F8] dark:border-slate-700 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={resetIdentityAndLogos}
                onChange={(e) => setResetIdentityAndLogos(e.target.checked)}
                className="mt-0.5 rounded border-[#CBDDF5] text-[#2196F3] focus:ring-[#2196F3]"
              />
              <span className="text-[#172B4D] dark:text-slate-200">
                Also restore default application name, tagline, footer text, and remove uploaded custom logo & favicon.
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setShowResetModal(false)}
                className="px-4 py-2 text-xs font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={handleConfirmResetDefault}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#2196F3] hover:bg-[#1976D2] disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                {resetting ? 'Restoring...' : 'Yes, Restore Default'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
