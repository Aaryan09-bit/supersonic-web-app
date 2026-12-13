export interface NavStackState {
  currentTab: string;
  history: string[];
}

export interface BreadcrumbSegment {
  id: string;
  label: string;
  targetTab?: string;
  isSubView?: boolean;
  isCurrent: boolean;
}

const MAX_HISTORY_DEPTH = 50;

export function createNavState(defaultTab = 'dashboard'): NavStackState {
  return {
    currentTab: defaultTab,
    history: [],
  };
}

export function navigateToTab(
  state: NavStackState,
  nextTab: string
): NavStackState {
  if (!nextTab || nextTab === state.currentTab) {
    return state;
  }
  const nextHistory = [...state.history, state.currentTab];
  const trimmedHistory =
    nextHistory.length > MAX_HISTORY_DEPTH
      ? nextHistory.slice(nextHistory.length - MAX_HISTORY_DEPTH)
      : nextHistory;

  return {
    currentTab: nextTab,
    history: trimmedHistory,
  };
}

export interface GoBackResult {
  nextState: NavStackState;
  destination: string;
  cameFromHistory: boolean;
}

export function goBackTab(
  state: NavStackState,
  defaultTab = 'dashboard'
): GoBackResult {
  if (state.history.length > 0) {
    const previousTab = state.history[state.history.length - 1];
    return {
      nextState: {
        currentTab: previousTab,
        history: state.history.slice(0, -1),
      },
      destination: previousTab,
      cameFromHistory: true,
    };
  }

  if (state.currentTab !== defaultTab) {
    return {
      nextState: {
        currentTab: defaultTab,
        history: [],
      },
      destination: defaultTab,
      cameFromHistory: false,
    };
  }

  return {
    nextState: state,
    destination: defaultTab,
    cameFromHistory: false,
  };
}

export function buildBreadcrumbs(
  activeTab: string,
  navLabels: Record<string, string>,
  subTrail: string[] = [],
  defaultTab = 'dashboard'
): BreadcrumbSegment[] {
  const cleanSubTrail = subTrail.map((s) => s.trim()).filter(Boolean);
  const rootLabel = navLabels[defaultTab] || 'Dashboard';
  const segments: BreadcrumbSegment[] = [];

  if (activeTab === defaultTab) {
    segments.push({
      id: `tab:${defaultTab}`,
      label: rootLabel,
      targetTab: defaultTab,
      isCurrent: cleanSubTrail.length === 0,
    });
  } else {
    segments.push({
      id: `tab:${defaultTab}`,
      label: rootLabel,
      targetTab: defaultTab,
      isCurrent: false,
    });
    segments.push({
      id: `tab:${activeTab}`,
      label: navLabels[activeTab] || activeTab,
      targetTab: activeTab,
      isCurrent: cleanSubTrail.length === 0,
    });
  }

  cleanSubTrail.forEach((label, idx) => {
    segments.push({
      id: `sub:${idx}:${label}`,
      label,
      isSubView: true,
      isCurrent: idx === cleanSubTrail.length - 1,
    });
  });

  return segments;
}

export function getPreviousDestinationLabel(
  state: NavStackState,
  navLabels: Record<string, string>,
  hasSubView: boolean,
  defaultTab = 'dashboard'
): string {
  if (hasSubView) {
    return navLabels[state.currentTab] || 'Previous View';
  }
  if (state.history.length > 0) {
    const prev = state.history[state.history.length - 1];
    return navLabels[prev] || prev;
  }
  return navLabels[defaultTab] || 'Dashboard';
}
