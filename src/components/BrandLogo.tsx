import React, { useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { useBranding } from '../context/BrandingContext';

interface BrandLogoProps {
  variant?: 'sidebar' | 'login' | 'compact';
  sizeOverride?: number;
  logoUrlOverride?: string | null;
  primaryColorOverride?: string;
  altText?: string;
  className?: string;
}

export function BrandLogo({
  variant = 'sidebar',
  sizeOverride,
  logoUrlOverride,
  primaryColorOverride,
  altText,
  className = '',
}: BrandLogoProps) {
  const { branding } = useBranding();
  const [imgFailed, setImgFailed] = useState(false);

  const logoUrl =
    logoUrlOverride !== undefined ? logoUrlOverride : branding.application.logoUrl;

  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl]);

  const resolvedSize =
    sizeOverride ??
    (variant === 'login'
      ? branding.application.loginLogoSize
      : variant === 'compact'
      ? Math.min(34, branding.application.sidebarLogoSize)
      : branding.application.sidebarLogoSize);

  const primaryBg = primaryColorOverride || 'var(--app-primary)';

  if (logoUrl && !imgFailed) {
    return (
      <div
        className={`inline-flex items-center justify-center shrink-0 overflow-hidden ${className}`}
        style={{ height: `${resolvedSize}px`, maxWidth: `${Math.round(resolvedSize * 3.2)}px` }}
      >
        <img
          src={logoUrl}
          alt={altText || `${branding.application.appName} logo`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-auto max-w-full object-contain"
        />
      </div>
    );
  }

  const iconSize = Math.max(16, Math.round(resolvedSize * 0.52));

  return (
    <div
      aria-hidden="true"
      className={`rounded-lg text-white flex items-center justify-center shrink-0 ${className}`}
      style={{
        width: `${resolvedSize}px`,
        height: `${resolvedSize}px`,
        backgroundColor: primaryBg,
      }}
    >
      <GraduationCap style={{ width: `${iconSize}px`, height: `${iconSize}px` }} />
    </div>
  );
}
