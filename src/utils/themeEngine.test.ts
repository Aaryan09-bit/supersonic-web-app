import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_THEME_COLORS,
  THEME_PRESETS,
  autoFixThemeContrast,
  buildThemeCssVariables,
  clampLogoSize,
  detectMatchingPreset,
  getContrastRatio,
  normalizeHexColor,
  pickAccessibleForeground,
  sanitizeSvgContent,
  validateThemeAccessibility,
} from './themeEngine.ts';

test('normalizeHexColor validates 3-digit and 6-digit hex inputs and rejects malformed strings', () => {
  assert.equal(normalizeHexColor('#2196f3'), '#2196F3');
  assert.equal(normalizeHexColor('fff'), '#FFFFFF');
  assert.equal(normalizeHexColor('#0f2544'), '#0F2544');
  assert.equal(normalizeHexColor('not-a-color'), null);
  assert.equal(normalizeHexColor('#12345'), null);
});

test('all built-in theme presets pass WCAG accessibility checks', () => {
  for (const preset of THEME_PRESETS) {
    const report = validateThemeAccessibility(preset.colors);
    assert.equal(
      report.valid,
      true,
      `Preset "${preset.name}" failed contrast checks: ${report.issues
        .map((i) => `${i.label} (${i.ratio}:1 < ${i.minRatio}:1)`)
        .join(', ')}`
    );
    assert.equal(detectMatchingPreset(preset.colors), preset.id);
  }
});

test('validateThemeAccessibility blocks invisible white-on-white combinations and autoFixThemeContrast repairs them', () => {
  const broken = {
    ...DEFAULT_THEME_COLORS,
    cardBackgroundColor: '#FFFFFF',
    backgroundColor: '#FFFFFF',
    textColor: '#F8FAFC',
    headingColor: '#F1F5F9',
    buttonColor: '#FFFFFF',
  };

  const report = validateThemeAccessibility(broken);
  assert.equal(report.valid, false);
  assert.ok(report.issues.length >= 4);

  const repaired = autoFixThemeContrast(broken);
  const repairedReport = validateThemeAccessibility(repaired);
  assert.equal(repairedReport.valid, true);
});

test('buildThemeCssVariables automatically selects light text for dark Navy sidebar and dark text for white sidebar', () => {
  const navyPreset = THEME_PRESETS.find((p) => p.id === 'navy-gold')!;
  const navyVars = buildThemeCssVariables(navyPreset.colors);
  assert.equal(navyVars['--app-sidebar-bg'], '#0F2544');
  assert.ok(getContrastRatio(navyVars['--app-sidebar-text'], '#0F2544') >= 7);

  const lightVars = buildThemeCssVariables(DEFAULT_THEME_COLORS);
  assert.equal(lightVars['--app-sidebar-bg'], '#FFFFFF');
  assert.ok(getContrastRatio(lightVars['--app-sidebar-text'], '#FFFFFF') >= 7);
  assert.equal(pickAccessibleForeground('#FFFFFF'), '#0F172A');
  assert.equal(pickAccessibleForeground('#0F172A'), '#FFFFFF');
});

test('detectMatchingPreset returns custom when any color is modified away from presets', () => {
  const custom = { ...DEFAULT_THEME_COLORS, primaryColor: '#E11D48' };
  assert.equal(detectMatchingPreset(custom), 'custom');
});

test('sanitizeSvgContent strips scripts, event handlers, and javascript URIs while keeping valid SVG', () => {
  const malicious = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" viewBox="0 0 24 24"><script>alert('xss')</script><a href="javascript:alert(2)"><circle cx="12" cy="12" r="10" onclick="evil()" fill="#2196F3"/></a></svg>`;
  const cleaned = sanitizeSvgContent(malicious);
  assert.ok(cleaned);
  assert.equal(/<script/i.test(cleaned!), false);
  assert.equal(/onload=/i.test(cleaned!), false);
  assert.equal(/onclick=/i.test(cleaned!), false);
  assert.equal(/javascript:/i.test(cleaned!), false);
  assert.ok(cleaned!.includes('<circle'));

  assert.equal(sanitizeSvgContent('<html>not svg</html>'), null);
});

test('clampLogoSize bounds sizes safely within allowed min/max', () => {
  assert.equal(clampLogoSize(48, 24, 72, 40), 48);
  assert.equal(clampLogoSize(10, 24, 72, 40), 24);
  assert.equal(clampLogoSize(200, 24, 72, 40), 72);
  assert.equal(clampLogoSize('invalid', 24, 72, 40), 40);
});
