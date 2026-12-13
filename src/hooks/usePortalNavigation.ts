import { useCallback, useMemo, useRef, useState } from 'react';
import {
  buildBreadcrumbs,
  createNavState,
  getPreviousDestinationLabel,
  goBackTab,
  navigateToTab,
  type BreadcrumbSegment,
  type NavStackState,
} from '../utils/navigationHistory';
import type { NavItem } from '../components/PortalShell';

export interface ActiveSubView {
  trail: string[];
  onClose: () => void;
}

export function usePortalNavigation(
  navItems: NavItem[],
  defaultTab = 'dashboard'
) {
  const [navState, setNavState] = useState<NavStackState>(() =>
    createNavState(defaultTab)
  );
  const [subView, setSubViewState] = useState<ActiveSubView | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const subViewRef = useRef<ActiveSubView | null>(null);
  subViewRef.current = subView;

  const navLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of navItems) {
      map[item.id] = item.label;
    }
    return map;
  }, [navItems]);

  const setSubView = useCallback((next: ActiveSubView | null) => {
    setSubViewState(next);
  }, []);

  const executeWithGuard = useCallback(
    (action: () => void, forceDirty?: boolean) => {
      const dirtyNow = forceDirty !== undefined ? forceDirty : isDirty;
      if (dirtyNow) {
        pendingActionRef.current = action;
        setConfirmOpen(true);
        return;
      }
      action();
    },
    [isDirty]
  );

  const navigateTo = useCallback(
    (tabId: string) => {
      executeWithGuard(() => {
        if (subViewRef.current) {
          subViewRef.current.onClose();
          setSubViewState(null);
        }
        setIsDirty(false);
        setNavState((prev) => navigateToTab(prev, tabId));
        if (typeof window !== 'undefined') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    },
    [executeWithGuard]
  );

  const goBack = useCallback(() => {
    executeWithGuard(() => {
      if (subViewRef.current) {
        subViewRef.current.onClose();
        setSubViewState(null);
        setIsDirty(false);
        return;
      }
      setIsDirty(false);
      setNavState((prev) => {
        const res = goBackTab(prev, defaultTab);
        return res.nextState;
      });
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }, [defaultTab, executeWithGuard]);

  const handleBreadcrumbClick = useCallback(
    (seg: BreadcrumbSegment) => {
      if (seg.isCurrent || !seg.targetTab) return;
      executeWithGuard(() => {
        if (subViewRef.current) {
          subViewRef.current.onClose();
          setSubViewState(null);
        }
        setIsDirty(false);
        if (seg.targetTab !== navState.currentTab) {
          setNavState((prev) => navigateToTab(prev, seg.targetTab!));
        }
        if (typeof window !== 'undefined') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    },
    [executeWithGuard, navState.currentTab]
  );

  const handleConfirmDiscard = useCallback(() => {
    setConfirmOpen(false);
    setIsDirty(false);
    const fn = pendingActionRef.current;
    pendingActionRef.current = null;
    if (fn) fn();
  }, []);

  const handleCancelDiscard = useCallback(() => {
    setConfirmOpen(false);
    pendingActionRef.current = null;
  }, []);

  const breadcrumbs = useMemo(
    () =>
      buildBreadcrumbs(
        navState.currentTab,
        navLabels,
        subView?.trail || [],
        defaultTab
      ),
    [navState.currentTab, navLabels, subView, defaultTab]
  );

  const backDestinationLabel = useMemo(
    () =>
      getPreviousDestinationLabel(
        navState,
        navLabels,
        Boolean(subView),
        defaultTab
      ),
    [navState, navLabels, subView, defaultTab]
  );

  return {
    activeTab: navState.currentTab,
    historyLength: navState.history.length,
    breadcrumbs,
    backDestinationLabel,
    isDirty,
    setIsDirty,
    setSubView,
    navigateTo,
    goBack,
    handleBreadcrumbClick,
    guardAction: executeWithGuard,
    unsavedModalProps: {
      open: confirmOpen,
      onStay: handleCancelDiscard,
      onDiscard: handleConfirmDiscard,
    },
  };
}
