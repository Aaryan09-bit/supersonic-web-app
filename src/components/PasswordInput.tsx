import React, { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export interface PasswordInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  leftIcon?: React.ReactNode;
  wrapperClassName?: string;
  inputClassName?: string;
  resetKey?: string | number | boolean;
  toggleLabelContext?: string;
}

/**
 * Reusable password input with an independent right-side Eye / EyeOff visibility toggle.
 * Defaults to hidden (`type="password"`). Resets to hidden whenever `resetKey` changes.
 */
export function PasswordInput({
  leftIcon,
  wrapperClassName = '',
  inputClassName = '',
  resetKey,
  toggleLabelContext,
  disabled,
  ...inputProps
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(false);
  }, [resetKey]);

  const actionLabel = visible
    ? toggleLabelContext
      ? `Hide ${toggleLabelContext}`
      : 'Hide password'
    : toggleLabelContext
    ? `Show ${toggleLabelContext}`
    : 'Show password';

  return (
    <div className={`relative flex items-center ${wrapperClassName}`}>
      {leftIcon && (
        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none flex items-center text-slate-400">
          {leftIcon}
        </span>
      )}
      <input
        {...inputProps}
        disabled={disabled}
        type={visible ? 'text' : 'password'}
        className={`w-full ${leftIcon ? 'pl-10' : 'pl-3.5'} pr-11 py-2.5 text-sm rounded-lg border border-[#CBDDF5] dark:border-slate-700 bg-white dark:bg-slate-800 text-[#172B4D] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2196F3] disabled:opacity-60 ${inputClassName}`}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => setVisible((prev) => !prev)}
        aria-label={actionLabel}
        aria-pressed={visible}
        title={visible ? 'Hide password' : 'Show password'}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:text-[#172B4D] dark:hover:text-white hover:bg-[#F3F8FF] dark:hover:bg-slate-700/70 focus:outline-none focus:ring-2 focus:ring-[#2196F3] transition-colors disabled:opacity-40"
      >
        {visible ? (
          <EyeOff className="w-4 h-4" aria-hidden="true" />
        ) : (
          <Eye className="w-4 h-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
