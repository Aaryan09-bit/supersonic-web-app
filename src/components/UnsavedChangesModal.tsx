import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface UnsavedChangesModalProps {
  open: boolean;
  onStay: () => void;
  onDiscard: () => void;
  title?: string;
  message?: string;
}

export function UnsavedChangesModal({
  open,
  onStay,
  onDiscard,
  title = 'Unsaved Changes',
  message = 'You have unsaved form changes. If you navigate back now, your unsaved edits will be lost.',
}: UnsavedChangesModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] bg-[#172B4D]/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="unsaved-changes-title"
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-[#DCE8F8] dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-xl"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h2
              id="unsaved-changes-title"
              className="text-base font-bold text-[#172B4D] dark:text-white"
            >
              {title}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
              {message}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E6F0FC] dark:border-slate-800">
          <button
            type="button"
            onClick={onStay}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-[#172B4D] dark:text-slate-200 bg-[#F3F8FF] dark:bg-slate-800 hover:bg-[#E1EFFD] dark:hover:bg-slate-700 rounded-lg transition-colors"
          >
            Keep Editing
          </button>
          <button
            type="button"
            onClick={onDiscard}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
          >
            Discard &amp; Go Back
          </button>
        </div>
      </div>
    </div>
  );
}
