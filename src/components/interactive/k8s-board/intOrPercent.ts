/** An `IntOrString` field such as `maxSurge: 1` or `maxSurge: 25%`. */
export type IntOrPercent =
  | { readonly kind: "int"; readonly value: number }
  | { readonly kind: "percent"; readonly value: number };

export type ParseResult =
  | { readonly ok: true; readonly value: IntOrPercent }
  | { readonly ok: false; readonly error: string };

const INT_PATTERN = /^\d+$/;
const PERCENT_PATTERN = /^(\d+)%$/;
const MAX_INPUT_VALUE = 1000;

/** Parses "3" or "25%". Negative numbers and fractions are rejected. */
export function parseIntOrPercent(raw: string, field: string): ParseResult {
  const text = raw.trim();
  const invalid = {
    ok: false,
    error: `${field}는 0 이상의 정수(예: 1)나 퍼센트(예: 25%)로 씁니다.`,
  } as const;
  if (INT_PATTERN.test(text)) {
    const value = Number(text);
    if (value > MAX_INPUT_VALUE) return invalid;
    return { ok: true, value: { kind: "int", value } };
  }
  const percent = PERCENT_PATTERN.exec(text);
  if (percent) {
    const value = Number(percent[1]);
    if (value > MAX_INPUT_VALUE) return invalid;
    return { ok: true, value: { kind: "percent", value } };
  }
  return invalid;
}

/**
 * Same as `intstr.GetScaledValueFromIntOrPercent`: an int is used as is, a
 * percent of `total` is rounded up or down.
 */
export function scaledValue(
  value: IntOrPercent,
  total: number,
  roundUp: boolean
): number {
  if (value.kind === "int") return value.value;
  const exact = (value.value * total) / 100;
  return roundUp ? Math.ceil(exact) : Math.floor(exact);
}

export function formatIntOrPercent(value: IntOrPercent): string {
  return value.kind === "int" ? `${value.value}` : `${value.value}%`;
}

export function isZero(value: IntOrPercent): boolean {
  return value.value === 0;
}

/** Text of the rounding, e.g. "ceil(25% x 3 = 0.75) = 1". */
export function describeScaling(
  value: IntOrPercent,
  total: number,
  roundUp: boolean
): string {
  const result = scaledValue(value, total, roundUp);
  if (value.kind === "int") return `${result}`;
  const exact = (value.value * total) / 100;
  const fn = roundUp ? "ceil" : "floor";
  return `${fn}(${value.value}% x ${total} = ${exact}) = ${result}`;
}
