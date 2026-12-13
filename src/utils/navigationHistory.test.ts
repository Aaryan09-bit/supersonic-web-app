import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBreadcrumbs,
  createNavState,
  getPreviousDestinationLabel,
  goBackTab,
  navigateToTab,
} from './navigationHistory';

const LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  students: 'Students',
  teachers: 'Teachers',
  results: 'Performance Reports',
};

test('navigateToTab pushes previous tab onto history and ignores duplicate consecutive tab', () => {
  let state = createNavState('dashboard');
  state = navigateToTab(state, 'students');
  assert.equal(state.currentTab, 'students');
  assert.deepEqual(state.history, ['dashboard']);

  // Duplicate navigation to current tab is a no-op
  const same = navigateToTab(state, 'students');
  assert.equal(same, state);

  state = navigateToTab(state, 'teachers');
  assert.equal(state.currentTab, 'teachers');
  assert.deepEqual(state.history, ['dashboard', 'students']);
});

test('goBackTab pops history stack in LIFO order and falls back to dashboard when empty', () => {
  let state = createNavState('dashboard');
  state = navigateToTab(state, 'students');
  state = navigateToTab(state, 'results');

  const step1 = goBackTab(state, 'dashboard');
  assert.equal(step1.destination, 'students');
  assert.equal(step1.cameFromHistory, true);
  assert.deepEqual(step1.nextState.history, ['dashboard']);

  const step2 = goBackTab(step1.nextState, 'dashboard');
  assert.equal(step2.destination, 'dashboard');
  assert.equal(step2.cameFromHistory, true);
  assert.deepEqual(step2.nextState.history, []);

  // Going back when already at dashboard with empty history stays on dashboard
  const step3 = goBackTab(step2.nextState, 'dashboard');
  assert.equal(step3.destination, 'dashboard');
  assert.equal(step3.cameFromHistory, false);
});

test('goBackTab redirects to dashboard when starting on a non-dashboard tab with empty history', () => {
  const directState = { currentTab: 'results', history: [] };
  const res = goBackTab(directState, 'dashboard');
  assert.equal(res.destination, 'dashboard');
  assert.equal(res.nextState.currentTab, 'dashboard');
  assert.equal(res.cameFromHistory, false);
});

test('navigateToTab caps history stack depth at 50 entries', () => {
  let state = createNavState('dashboard');
  for (let i = 0; i < 65; i++) {
    state = navigateToTab(state, i % 2 === 0 ? 'students' : 'teachers');
  }
  assert.equal(state.history.length, 50);
});

test('buildBreadcrumbs constructs accurate root, module, and sub-view trails', () => {
  const root = buildBreadcrumbs('dashboard', LABELS);
  assert.equal(root.length, 1);
  assert.equal(root[0].label, 'Dashboard');
  assert.equal(root[0].isCurrent, true);

  const moduleTrail = buildBreadcrumbs('students', LABELS);
  assert.deepEqual(
    moduleTrail.map((b) => [b.label, b.isCurrent]),
    [
      ['Dashboard', false],
      ['Students', true],
    ]
  );

  const profileTrail = buildBreadcrumbs('students', LABELS, ['Aarav Patel']);
  assert.deepEqual(
    profileTrail.map((b) => [b.label, b.isCurrent, Boolean(b.isSubView)]),
    [
      ['Dashboard', false, false],
      ['Students', false, false],
      ['Aarav Patel', true, true],
    ]
  );
});

test('getPreviousDestinationLabel reflects active sub-view, history top, or dashboard fallback', () => {
  let state = createNavState('dashboard');
  assert.equal(getPreviousDestinationLabel(state, LABELS, false), 'Dashboard');

  state = navigateToTab(state, 'students');
  assert.equal(getPreviousDestinationLabel(state, LABELS, false), 'Dashboard');
  assert.equal(getPreviousDestinationLabel(state, LABELS, true), 'Students');

  state = navigateToTab(state, 'teachers');
  assert.equal(getPreviousDestinationLabel(state, LABELS, false), 'Students');
});
