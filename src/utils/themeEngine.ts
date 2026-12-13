import type {
  ApplicationBrandingSettings,
  BrandingConfig,
  ThemeColors,
  ThemePresetId,
} from '../types.ts';

export interface ThemePresetDefinition {
  id: Exclude<ThemePresetId, 'custom'>;
  name: string;
  description: string;
  colors: ThemeColors;
}

export const DEFAULT_THEME_COLORS: ThemeColors = {
  primaryColor: '#2196F3',
  secondaryColor: '#1565C0',
  backgroundColor: '#F3F8FF',
  sidebarColor: '#FFFFFF',
  headerColor: '#FFFFFF',
  buttonColor: '#2196F3',
  buttonHoverColor: '#1976D2',
  cardBackgroundColor: '#FFFFFF',
  textColor: '#334E68',
  headingColor: '#172B4D',
  borderColor: '#DCE8F8',
  activeMenuColor: '#EBF5FF',
  loginBackgroundColor: '#F3F8FF',
};

export const DEFAULT_APPLICATION_SETTINGS: ApplicationBrandingSettings = {
  appName: 'Super Sonic Computers Education',
  instituteName: 'Super Sonic Computers Education',
  tagline: 'Learn, Practice, Perform & Succeed.',
  loginPageTitle: 'Super Sonic Computers Education',
  footerText:
    '© Super Sonic Computers Education · Online Examination & Performance Platform',
  logoUrl: null,
  faviconUrl: null,
  sidebarLogoSize: 40,
  loginLogoSize: 52,
};

export const DEFAULT_BRANDING_CONFIG: BrandingConfig = {
  application: { ...DEFAULT_APPLICATION_SETTINGS },
  theme: {
    presetId: 'light-blue',
    ...DEFAULT_THEME_COLORS,
  },
  updatedAt: '',
};

export const THEME_PRESETS: ThemePresetDefinition[] = [
  {
    id: 'light-blue',
    name: 'Light Blue & White',
    description: 'Clean institutional sky blue accents on crisp white surfaces.',
    colors: { ...DEFAULT_THEME_COLORS },
  },
  {
    id: 'royal-blue',
    name: 'Royal Blue & White',
    description: 'Deep cobalt authority with bright indigo focus controls.',
    colors: {
      primaryColor: '#1D4ED8',
      secondaryColor: '#1E3A8A',
      backgroundColor: '#EFF6FF',
      sidebarColor: '#FFFFFF',
      headerColor: '#FFFFFF',
      buttonColor: '#1D4ED8',
      buttonHoverColor: '#1E40AF',
      cardBackgroundColor: '#FFFFFF',
      textColor: '#334155',
      headingColor: '#0F172A',
      borderColor: '#BFDBFE',
      activeMenuColor: '#DBEAFE',
      loginBackgroundColor: '#EFF6FF',
    },
  },
  {
    id: 'navy-gold',
    name: 'Navy Blue & Gold',
    description: 'Prestigious academy navy sidebar paired with rich gold highlights.',
    colors: {
      primaryColor: '#B45309',
      secondaryColor: '#1E3A5F',
      backgroundColor: '#F8FAFC',
      sidebarColor: '#0F2544',
      headerColor: '#FFFFFF',
      buttonColor: '#1E3A5F',
      buttonHoverColor: '#0F2544',
      cardBackgroundColor: '#FFFFFF',
      textColor: '#334155',
      headingColor: '#0F2544',
      borderColor: '#CBD5E1',
      activeMenuColor: '#1E3A5F',
      loginBackgroundColor: '#F1F5F9',
    },
  },
  {
    id: 'green-white',
    name: 'Green & White',
    description: 'Calm emerald academic palette with clear legible contrast.',
    colors: {
      primaryColor: '#059669',
      secondaryColor: '#047857',
      backgroundColor: '#ECFDF5',
      sidebarColor: '#FFFFFF',
      headerColor: '#FFFFFF',
      buttonColor: '#059669',
      buttonHoverColor: '#047857',
      cardBackgroundColor: '#FFFFFF',
      textColor: '#1F3A33',
      headingColor: '#064E3B',
      borderColor: '#A7F3D0',
      activeMenuColor: '#D1FAE5',
      loginBackgroundColor: '#ECFDF5',
    },
  },
  {
    id: 'purple-white',
    name: 'Purple & White',
    description: 'Modern violet accents with airy lavender-tinted canvas.',
    colors: {
      primaryColor: '#7C3AED',
      secondaryColor: '#5B21B6',
      backgroundColor: '#F5F3FF',
      sidebarColor: '#FFFFFF',
      headerColor: '#FFFFFF',
      buttonColor: '#7C3AED',
      buttonHoverColor: '#6D28D9',
      cardBackgroundColor: '#FFFFFF',
      textColor: '#3B3454',
      headingColor: '#1E1B4B',
      borderColor: '#DDD6FE',
      activeMenuColor: '#EDE9FE',
      loginBackgroundColor: '#F5F3FF',
    },
  },
];

export const COLOR_TOKEN_KEYS: Array<keyof ThemeColors> = [
  'primaryColor',
  'secondaryColor',
  'backgroundColor',
  'sidebarColor',
  'headerColor',
  'buttonColor',
  'buttonHoverColor',
  'cardBackgroundColor',
  'textColor',
  'headingColor',
  'borderColor',
  'activeMenuColor',
  'loginBackgroundColor',
];

export function normalizeHexColor(value: string): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const fullMatch = /^#?([0-9a-fA-F]{6})$/.exec(trimmed);
  if (fullMatch) {
    return `#${fullMatch[1].toUpperCase()}`;
  }
  const shortMatch = /^#?([0-9a-fA-F]{3})$/.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].toUpperCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const norm = normalizeHexColor(hex);
  if (!norm) return null;
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

export function getRelativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const transform = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = transform(rgb.r);
  const g = transform(rgb.g);
  const b = transform(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = getRelativeLuminance(fgHex);
  const l2 = getRelativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

export function isDarkSurface(bgHex: string): boolean {
  return getRelativeLuminance(bgHex) < 0.32;
}

/**
 * Picks the highest-contrast accessible foreground (#FFFFFF or #0F172A) for any surface.
 */
export function pickAccessibleForeground(
  bgHex: string,
  darkOption = '#0F172A',
  lightOption = '#FFFFFF'
): string {
  const darkContrast = getContrastRatio(darkOption, bgHex);
  const lightContrast = getContrastRatio(lightOption, bgHex);
  return lightContrast >= darkContrast ? lightOption : darkOption;
}

/**
 * Picks an accessible muted foreground for secondary captions on a surface.
 */
export function pickAccessibleMutedForeground(bgHex: string): string {
  return isDarkSurface(bgHex) ? '#CBD5E1' : '#52657A';
}

export interface ContrastCheckResult {
  id: string;
  label: string;
  foregroundKey: keyof ThemeColors | 'autoButtonText';
  backgroundKey: keyof ThemeColors;
  foregroundHex: string;
  backgroundHex: string;
  ratio: number;
  minRatio: number;
  passed: boolean;
  remediation: string;
}

export interface ThemeAccessibilityReport {
  valid: boolean;
  checks: ContrastCheckResult[];
  issues: ContrastCheckResult[];
}

export function validateThemeAccessibility(
  colors: ThemeColors
): ThemeAccessibilityReport {
  const autoButtonText = pickAccessibleForeground(colors.buttonColor);
  const autoHoverText = pickAccessibleForeground(colors.buttonHoverColor);

  const pairs: Array<{
    id: string;
    label: string;
    foregroundKey: keyof ThemeColors | 'autoButtonText';
    backgroundKey: keyof ThemeColors;
    fg: string;
    bg: string;
    minRatio: number;
    remediation: string;
  }> = [
    {
      id: 'text-on-bg',
      label: 'Body Text on Page Background',
      foregroundKey: 'textColor',
      backgroundKey: 'backgroundColor',
      fg: colors.textColor,
      bg: colors.backgroundColor,
      minRatio: 4.5,
      remediation:
        'Increase contrast between Text Color and Background Color (minimum 4.5:1 WCAG AA).',
    },
    {
      id: 'text-on-card',
      label: 'Body Text on Card Background',
      foregroundKey: 'textColor',
      backgroundKey: 'cardBackgroundColor',
      fg: colors.textColor,
      bg: colors.cardBackgroundColor,
      minRatio: 4.5,
      remediation:
        'Increase contrast between Text Color and Card Background Color (minimum 4.5:1 WCAG AA).',
    },
    {
      id: 'heading-on-bg',
      label: 'Heading Text on Page Background',
      foregroundKey: 'headingColor',
      backgroundKey: 'backgroundColor',
      fg: colors.headingColor,
      bg: colors.backgroundColor,
      minRatio: 4.5,
      remediation:
        'Choose a darker or lighter Heading Color so titles stay crisp over the Background Color.',
    },
    {
      id: 'heading-on-card',
      label: 'Heading Text on Card Background',
      foregroundKey: 'headingColor',
      backgroundKey: 'cardBackgroundColor',
      fg: colors.headingColor,
      bg: colors.cardBackgroundColor,
      minRatio: 4.5,
      remediation:
        'Ensure Heading Color has at least 4.5:1 contrast on Card Background Color.',
    },
    {
      id: 'button-on-card',
      label: 'Primary Button Visibility on Cards',
      foregroundKey: 'buttonColor',
      backgroundKey: 'cardBackgroundColor',
      fg: colors.buttonColor,
      bg: colors.cardBackgroundColor,
      minRatio: 2.2,
      remediation:
        'Button Color blends into Card Background Color — choose a more distinct Button Color so actions remain clearly visible.',
    },
    {
      id: 'button-label',
      label: 'Button Label Legibility',
      foregroundKey: 'autoButtonText',
      backgroundKey: 'buttonColor',
      fg: autoButtonText,
      bg: colors.buttonColor,
      minRatio: 4.5,
      remediation:
        'Select a slightly deeper or brighter Button Color for crisp button text contrast.',
    },
    {
      id: 'button-hover-label',
      label: 'Button Hover Label Legibility',
      foregroundKey: 'autoButtonText',
      backgroundKey: 'buttonHoverColor',
      fg: autoHoverText,
      bg: colors.buttonHoverColor,
      minRatio: 4.5,
      remediation:
        'Adjust Button Hover Color so hovered button labels remain clearly readable.',
    },
  ];

  const checks: ContrastCheckResult[] = pairs.map((p) => {
    const ratio = getContrastRatio(p.fg, p.bg);
    return {
      id: p.id,
      label: p.label,
      foregroundKey: p.foregroundKey,
      backgroundKey: p.backgroundKey,
      foregroundHex: p.fg,
      backgroundHex: p.bg,
      ratio,
      minRatio: p.minRatio,
      passed: ratio >= p.minRatio,
      remediation: p.remediation,
    };
  });

  const issues = checks.filter((c) => !c.passed);
  return {
    valid: issues.length === 0,
    checks,
    issues,
  };
}

/**
 * Automatically resolves contrast violations while preserving the admin's chosen palette character.
 */
export function autoFixThemeContrast(colors: ThemeColors): ThemeColors {
  const fixed: ThemeColors = { ...colors };

  // Ensure text & heading contrast against both card and page backgrounds
  if (
    getContrastRatio(fixed.textColor, fixed.cardBackgroundColor) < 4.5 ||
    getContrastRatio(fixed.textColor, fixed.backgroundColor) < 4.5
  ) {
    const darkCard = isDarkSurface(fixed.cardBackgroundColor);
    const darkBg = isDarkSurface(fixed.backgroundColor);
    if (darkCard !== darkBg) {
      // Align background lightness with card surface if they conflict sharply
      fixed.backgroundColor = darkCard ? '#0F172A' : '#F3F8FF';
    }
    fixed.textColor = isDarkSurface(fixed.cardBackgroundColor) ? '#E2E8F0' : '#334E68';
  }

  if (
    getContrastRatio(fixed.headingColor, fixed.cardBackgroundColor) < 4.5 ||
    getContrastRatio(fixed.headingColor, fixed.backgroundColor) < 4.5
  ) {
    fixed.headingColor = isDarkSurface(fixed.cardBackgroundColor) ? '#F8FAFC' : '#172B4D';
  }

  // Ensure button stands out from card background and holds legible auto-text
  if (getContrastRatio(fixed.buttonColor, fixed.cardBackgroundColor) < 2.2) {
    fixed.buttonColor = isDarkSurface(fixed.cardBackgroundColor) ? '#38BDF8' : '#1D4ED8';
  }
  if (getContrastRatio(pickAccessibleForeground(fixed.buttonColor), fixed.buttonColor) < 4.5) {
    fixed.buttonColor = isDarkSurface(fixed.cardBackgroundColor) ? '#38BDF8' : '#1565C0';
  }
  if (
    getContrastRatio(
      pickAccessibleForeground(fixed.buttonHoverColor),
      fixed.buttonHoverColor
    ) < 4.5
  ) {
    fixed.buttonHoverColor = isDarkSurface(fixed.cardBackgroundColor) ? '#0EA5E9' : '#0F4C99';
  }

  return fixed;
}

export function detectMatchingPreset(colors: ThemeColors): ThemePresetId {
  for (const preset of THEME_PRESETS) {
    const matches = COLOR_TOKEN_KEYS.every((key) => {
      const a = normalizeHexColor(colors[key]);
      const b = normalizeHexColor(preset.colors[key]);
      return a && b && a === b;
    });
    if (matches) return preset.id;
  }
  return 'custom';
}

export function buildThemeCssVariables(colors: ThemeColors): Record<string, string> {
  const sidebarText = pickAccessibleForeground(colors.sidebarColor, colors.headingColor, '#F8FAFC');
  const sidebarMuted = pickAccessibleMutedForeground(colors.sidebarColor);
  const headerText = pickAccessibleForeground(colors.headerColor, colors.headingColor, '#F8FAFC');
  const headerMuted = pickAccessibleMutedForeground(colors.headerColor);
  const buttonText = pickAccessibleForeground(colors.buttonColor);
  const buttonHoverText = pickAccessibleForeground(colors.buttonHoverColor);

  // Active menu item: if activeMenuColor is dark, use bright text; if light, prefer secondary/primary when contrast >= 4.5
  let activeMenuText = pickAccessibleForeground(colors.activeMenuColor, colors.headingColor, '#FFFFFF');
  if (
    !isDarkSurface(colors.activeMenuColor) &&
    getContrastRatio(colors.secondaryColor, colors.activeMenuColor) >= 4.5
  ) {
    activeMenuText = colors.secondaryColor;
  } else if (
    isDarkSurface(colors.activeMenuColor) &&
    getContrastRatio('#FFFFFF', colors.activeMenuColor) >= 4.5
  ) {
    activeMenuText = '#FFFFFF';
  }

  // Primary text on light cards (ensure primary accents used as text stay legible)
  const primaryTextOnCard =
    getContrastRatio(colors.primaryColor, colors.cardBackgroundColor) >= 3.0
      ? colors.primaryColor
      : getContrastRatio(colors.secondaryColor, colors.cardBackgroundColor) >= 3.0
      ? colors.secondaryColor
      : colors.headingColor;

  const sidebarHoverBg = isDarkSurface(colors.sidebarColor)
    ? 'rgba(255, 255, 255, 0.08)'
    : colors.backgroundColor;

  const sidebarBorder = isDarkSurface(colors.sidebarColor)
    ? 'rgba(255, 255, 255, 0.14)'
    : colors.borderColor;

  const sidebarDangerBg = isDarkSurface(colors.sidebarColor)
    ? 'rgba(239, 68, 68, 0.16)'
    : '#FEF2F2';

  const sidebarDangerText = isDarkSurface(colors.sidebarColor)
    ? '#FCA5A5'
    : '#B91C1C';

  const headerBorder = isDarkSurface(colors.headerColor)
    ? 'rgba(255, 255, 255, 0.14)'
    : colors.borderColor;

  return {
    '--app-primary': colors.primaryColor,
    '--app-primary-text': primaryTextOnCard,
    '--app-secondary': colors.secondaryColor,
    '--app-bg': colors.backgroundColor,
    '--app-sidebar-bg': colors.sidebarColor,
    '--app-sidebar-text': sidebarText,
    '--app-sidebar-muted': sidebarMuted,
    '--app-sidebar-hover': sidebarHoverBg,
    '--app-sidebar-border': sidebarBorder,
    '--app-sidebar-danger-bg': sidebarDangerBg,
    '--app-sidebar-danger-text': sidebarDangerText,
    '--app-header-bg': colors.headerColor,
    '--app-header-text': headerText,
    '--app-header-muted': headerMuted,
    '--app-header-border': headerBorder,
    '--app-button-bg': colors.buttonColor,
    '--app-button-hover': colors.buttonHoverColor,
    '--app-button-text': buttonText,
    '--app-button-hover-text': buttonHoverText,
    '--app-card-bg': colors.cardBackgroundColor,
    '--app-text': colors.textColor,
    '--app-heading': colors.headingColor,
    '--app-border': colors.borderColor,
    '--app-active-menu-bg': colors.activeMenuColor,
    '--app-active-menu-text': activeMenuText,
    '--app-login-bg': colors.loginBackgroundColor,
  };
}

/**
 * Strictly sanitizes uploaded SVG logo/favicon content to prevent XSS/script execution.
 * Returns null if input is not a valid SVG document.
 */
export function sanitizeSvgContent(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/<svg[\s>]/i.test(trimmed) || !/<\/svg>/i.test(trimmed)) {
    return null;
  }
  let safe = trimmed
    // Remove dangerous elements & their inner contents
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/<link\b[^>]*\/?>/gi, '')
    // Remove inline event handlers (onload=, onclick=, onerror=, etc.)
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Neutralize javascript: and vbscript: URIs in href/xlink:href/src
    .replace(
      /(href|xlink:href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi,
      '$1=""'
    )
    // Remove external <use href="http..."> references
    .replace(
      /<use\b[^>]*(?:href|xlink:href)\s*=\s*(?:"https?:\/\/[^"]*"|'https?:\/\/[^']*')[^>]*\/?>/gi,
      ''
    );

  // Reject if any script tag somehow survived obfuscation
  if (/<script\b/i.test(safe) || /javascript:/i.test(safe)) {
    return null;
  }
  return safe;
}

export function clampLogoSize(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}
