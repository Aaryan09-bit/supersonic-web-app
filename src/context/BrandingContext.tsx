import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { BrandingConfig } from '../types';
import { getAuthToken, getWorkspaceAdminId } from '../lib/api';
import {
  DEFAULT_BRANDING_CONFIG,
  buildThemeCssVariables,
} from '../utils/themeEngine';

const STORAGE_CACHE_KEY = 'ssc_branding_cache_v2';

interface BrandingContextValue {
  /** Active branding (live preview override when editing, otherwise saved branding) */
  branding: BrandingConfig;
  /** Last saved branding persisted in database */
  savedBranding: BrandingConfig;
  loading: boolean;
  isPreviewActive: boolean;
  setPreviewBranding: (preview: BrandingConfig | null) => void;
  applySavedBranding: (next: BrandingConfig) => void;
  refreshBranding: (clearPreview?: boolean) => Promise<BrandingConfig>;
}

const BrandingContext = createContext<BrandingContextValue>({
  branding: DEFAULT_BRANDING_CONFIG,
  savedBranding: DEFAULT_BRANDING_CONFIG,
  loading: false,
  isPreviewActive: false,
  setPreviewBranding: () => {},
  applySavedBranding: () => {},
  refreshBranding: async () => DEFAULT_BRANDING_CONFIG,
});

function readCachedBranding(): BrandingConfig {
  try {
    // Only use cached public branding on initial unauthenticated load
    if (getAuthToken()) return DEFAULT_BRANDING_CONFIG;
    const raw = sessionStorage.getItem(STORAGE_CACHE_KEY);
    if (!raw) return DEFAULT_BRANDING_CONFIG;
    const parsed = JSON.parse(raw);
    if (parsed?.application && parsed?.theme) {
      return parsed as BrandingConfig;
    }
  } catch {
    // ignore storage read issues
  }
  return DEFAULT_BRANDING_CONFIG;
}

function writeCachedBranding(config: BrandingConfig) {
  try {
    // Only cache unauthenticated public branding to avoid cross-admin flash between sessions
    if (!getAuthToken()) {
      sessionStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(config));
    }
  } catch {
    // ignore storage quota errors
  }
}

function syncFaviconLink(faviconUrl: string | null, primaryColor: string) {
  const head = document.head;
  if (!head) return;

  let link = head.querySelector("link[rel~='icon']") as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    head.appendChild(link);
  }

  if (faviconUrl) {
    link.href = faviconUrl;
  } else {
    const safeColor = encodeURIComponent(primaryColor || '#2196F3');
    link.href = `data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 32 32%22><rect width=%2232%22 height=%2232%22 rx=%228%22 fill=%22${safeColor}%22/><path d=%22M16 7L5 12.5L16 18L27 12.5L16 7ZM9 16.5V21.5C9 23.2 12.1 24.5 16 24.5C19.9 24.5 23 23.2 23 21.5V16.5L16 20L9 16.5Z%22 fill=%22white%22/></svg>`;
  }
}

export function BrandingProvider({ children }: { children: React.ReactNode }) {
  const [savedBranding, setSavedBranding] = useState<BrandingConfig>(() =>
    readCachedBranding()
  );
  const [previewBranding, setPreviewBrandingState] =
    useState<BrandingConfig | null>(null);
  const [loading, setLoading] = useState(true);

  const activeBranding = previewBranding || savedBranding;

  const applySavedBranding = useCallback((next: BrandingConfig) => {
    setSavedBranding(next);
    setPreviewBrandingState(null);
    writeCachedBranding(next);
  }, []);

  const refreshBranding = useCallback(
    async (clearPreview = false): Promise<BrandingConfig> => {
      if (clearPreview) {
        setPreviewBrandingState(null);
      }
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        const token = getAuthToken();
        const wsId = getWorkspaceAdminId();
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
          if (wsId !== null) {
            headers['X-Workspace-Admin-Id'] = String(wsId);
          }
        }
        const res = await fetch('/api/branding', { headers });
        if (!res.ok) throw new Error('Failed to load branding');
        const data = (await res.json()) as BrandingConfig;
        if (data?.application && data?.theme) {
          setSavedBranding(data);
          writeCachedBranding(data);
          return data;
        }
      } catch {
        // Keep current/default branding if offline
      } finally {
        setLoading(false);
      }
      return savedBranding;
    },
    [savedBranding]
  );

  useEffect(() => {
    refreshBranding();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply CSS custom properties, document title, and favicon whenever active branding changes
  useEffect(() => {
    const root = document.documentElement;
    const vars = buildThemeCssVariables(activeBranding.theme);
    for (const [key, value] of Object.entries(vars)) {
      root.style.setProperty(key, value);
    }

    const appName = activeBranding.application.appName || 'Super Sonic Computers Education';
    const tagline = activeBranding.application.tagline?.trim();
    document.title = tagline ? `${appName} — ${tagline}` : appName;

    syncFaviconLink(
      activeBranding.application.faviconUrl,
      activeBranding.theme.primaryColor
    );
  }, [activeBranding]);

  const value = useMemo<BrandingContextValue>(
    () => ({
      branding: activeBranding,
      savedBranding,
      loading,
      isPreviewActive: previewBranding !== null,
      setPreviewBranding: setPreviewBrandingState,
      applySavedBranding,
      refreshBranding,
    }),
    [activeBranding, savedBranding, loading, previewBranding, applySavedBranding, refreshBranding]
  );

  return (
    <BrandingContext.Provider value={value}>
      {children}
    </BrandingContext.Provider>
  );
}

export function useBranding(): BrandingContextValue {
  return useContext(BrandingContext);
}
