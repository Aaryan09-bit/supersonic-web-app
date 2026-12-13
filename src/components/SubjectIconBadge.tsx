import React, { useState } from 'react';
import {
  Monitor,
  Code2,
  Database,
  Globe,
  ShieldCheck,
  Calculator,
  Cpu,
  Terminal,
  Layers,
  BookOpen,
} from 'lucide-react';

interface SubjectIconBadgeProps {
  iconKey?: string | null;
  subjectName: string;
  size?: 'sm' | 'md' | 'lg';
}

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  monitor: Monitor,
  code: Code2,
  database: Database,
  globe: Globe,
  shield: ShieldCheck,
  calculator: Calculator,
  cpu: Cpu,
  terminal: Terminal,
  layers: Layers,
  'book-open': BookOpen,
};

export function SubjectIconBadge({
  iconKey,
  subjectName,
  size = 'md',
}: SubjectIconBadgeProps) {
  const [imgError, setImgError] = useState(false);
  const key = (iconKey || 'monitor').trim();
  const isImageUrl =
    !imgError &&
    (key.startsWith('https://') || key.startsWith('http://') || key.startsWith('/'));

  const boxSize =
    size === 'sm'
      ? 'w-8 h-8 rounded-lg'
      : size === 'lg'
      ? 'w-12 h-12 rounded-xl'
      : 'w-10 h-10 rounded-lg';

  const iconSize =
    size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-6 h-6' : 'w-5 h-5';

  if (isImageUrl) {
    return (
      <div
        className={`${boxSize} overflow-hidden border border-[#DCE8F8] dark:border-slate-700 bg-[#F3F8FF] dark:bg-slate-800 shrink-0`}
      >
        <img
          src={key}
          alt={`${subjectName} icon`}
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  const Icon = ICON_MAP[key] || BookOpen;

  return (
    <div
      aria-hidden="true"
      className={`${boxSize} bg-[#EBF5FF] dark:bg-slate-800 border border-[#D4E6FA] dark:border-slate-700 text-[#2196F3] dark:text-[#64B5F6] flex items-center justify-center shrink-0`}
    >
      <Icon className={iconSize} />
    </div>
  );
}
