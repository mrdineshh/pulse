interface Props {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
}

/** Shared on/off switch (docs/10-OPEN-DECISIONS.md §M9) — replaces ad-hoc "Activate"/"Deactivate"
 * links and raw checkboxes for boolean admin toggles across the app.
 *
 * Track and knob are sized in the same unit (pixels): the app's smaller text size shrinks rem sizes, and with the knob moving in pixels
 * it used to run off the end of the track. */
export function Toggle({ checked, onChange, disabled, label }: Props) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative inline-block shrink-0 rounded-full align-middle transition-colors disabled:cursor-not-allowed disabled:opacity-50"
      style={{ width: 38, height: 22, padding: 0, border: 0, background: checked ? 'var(--brand)' : 'var(--line-strong)' }}
    >
      <span
        aria-hidden
        className="absolute rounded-full bg-white shadow transition-all"
        style={{ width: 16, height: 16, top: 3, left: checked ? 19 : 3 }}
      />
    </button>
  );
}
