import React, { useEffect, useRef } from 'react';

interface SelectCheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: () => void;
  ariaLabel: string;
  title?: string;
  stopPropagation?: boolean;
}

export const SelectCheckbox: React.FC<SelectCheckboxProps> = ({
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
  ariaLabel,
  title,
  stopPropagation = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  return (
    <input
      ref={inputRef}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      onClick={(e) => {
        if (stopPropagation) {
          e.stopPropagation();
        }
      }}
      aria-label={ariaLabel}
      title={title}
      className="w-3.5 h-3.5 rounded border border-docker-border bg-docker-surface accent-[#0db7ed] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed align-middle"
    />
  );
};
