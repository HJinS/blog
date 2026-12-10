import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import type { StepPlayer } from "./useStepPlayer";

/** Form pieces shared by the interactive widgets (cluster board, timeline). */

export const inputClass =
  "border-border bg-background text-foreground w-full min-w-0 rounded-md border px-2 py-1.5 font-mono text-sm";
export const primaryButton =
  "bg-accent text-accent-foreground rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-40";
export const secondaryButton =
  "border-border bg-muted text-foreground rounded-md border px-3 py-1.5 text-sm disabled:opacity-40";

/** Root of a board widget: theme colors, no prose styles, not indexed. */
export function WidgetFrame({
  label,
  children,
}: {
  label: string;
  children: ComponentChildren;
}) {
  return (
    <div
      class="not-prose border-border bg-background text-foreground my-8 rounded-xl border p-3 sm:p-5"
      data-pagefind-ignore
      role="group"
      aria-label={label}
    >
      {children}
    </div>
  );
}

export type Choice<T extends string> = {
  readonly value: T;
  readonly label: string;
};

export function ChoiceButtons<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly Choice<T>[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  const labelId = useId();
  return (
    <div class="flex flex-col gap-1 text-xs">
      <span id={labelId}>{label}</span>
      <div
        class="flex flex-wrap gap-1.5"
        role="group"
        aria-labelledby={labelId}
      >
        {options.map(option => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            class={option.value === value ? primaryButton : secondaryButton}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SelectField<T extends string | number>({
  label,
  value,
  options,
  onChange,
  width = "w-28",
}: {
  label: string;
  value: T;
  options: readonly Choice<string>[];
  onChange: (raw: string) => void;
  width?: string;
}) {
  return (
    <label class={`flex flex-col gap-1 text-xs ${width}`}>
      {label}
      <select
        class={inputClass}
        value={String(value)}
        onChange={event => onChange(event.currentTarget.value)}
      >
        {options.map(option => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function TextField({
  label,
  value,
  invalid,
  onInput,
  width = "w-28",
}: {
  label: string;
  value: string;
  invalid: boolean;
  onInput: (value: string) => void;
  width?: string;
}) {
  return (
    <label class={`flex flex-col gap-1 text-xs ${width}`}>
      {label}
      <input
        class={inputClass}
        value={value}
        spellcheck={false}
        autocomplete="off"
        aria-invalid={invalid ? true : undefined}
        onInput={event => onInput(event.currentTarget.value)}
      />
    </label>
  );
}

export function CheckboxField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label class="flex items-center gap-2 py-1.5 text-sm">
      <input
        type="checkbox"
        class="accent-accent size-4 shrink-0"
        checked={checked}
        onChange={event => onChange(event.currentTarget.checked)}
      />
      {label}
    </label>
  );
}

export function ErrorList({ errors }: { errors: readonly string[] }) {
  return (
    <ul
      class="mt-4 list-disc pl-5 text-sm text-red-600 dark:text-red-400"
      role="alert"
    >
      {errors.map(error => (
        <li key={error}>{error}</li>
      ))}
    </ul>
  );
}

export function rangeOptions(from: number, to: number): Choice<string>[] {
  return Array.from({ length: to - from + 1 }, (_, index) => {
    const value = String(from + index);
    return { value, label: value };
  });
}

/**
 * 처음/이전/자동 재생/다음/끝 for a `useStepPlayer` over `total` steps.
 * `children` go after the buttons, e.g. the current step in text.
 */
export function StepButtons({
  player,
  total,
  label = "단계 이동",
  children,
}: {
  player: StepPlayer;
  total: number;
  label?: string;
  children?: ComponentChildren;
}) {
  const position = Math.min(player.position, total);
  const atStart = position === 0;
  const atEnd = position >= total;
  return (
    <div
      class="flex flex-wrap items-center gap-2"
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        class={secondaryButton}
        disabled={atStart}
        onClick={() => player.goTo(0)}
      >
        처음
      </button>
      <button
        type="button"
        class={secondaryButton}
        disabled={atStart}
        onClick={() => player.goTo(position - 1)}
      >
        이전
      </button>
      <button
        type="button"
        class={primaryButton}
        aria-pressed={player.playing}
        onClick={player.togglePlay}
      >
        {player.playing ? "일시정지" : atEnd ? "다시 재생" : "자동 재생"}
      </button>
      <button
        type="button"
        class={secondaryButton}
        disabled={atEnd}
        onClick={() => player.goTo(position + 1)}
      >
        다음
      </button>
      <button
        type="button"
        class={secondaryButton}
        disabled={atEnd}
        onClick={() => player.goTo(total)}
      >
        끝
      </button>
      {children}
    </div>
  );
}
