/**
 * Parsing and formatting of Kubernetes resource quantities for the QoS
 * calculator. Only the forms people write for CPU and memory are accepted:
 * CPU as cores (`0.5`, `2`) or millicores (`250m`), memory as plain bytes or
 * with a decimal (`k`, `M`, `G`, `T`) or binary (`Ki`, `Mi`, `Gi`, `Ti`)
 * suffix. Like `Quantity.MilliValue()` and `Quantity.Value()`, finer values
 * round up to the next millicore or byte.
 */

/** 1000 cores. Far above any real node, but keeps every product exact. */
export const MAX_MILLI_CPU = 1_000_000;
/** 4Ti. `1000 * bytes` must stay below Number.MAX_SAFE_INTEGER. */
export const MAX_MEMORY_BYTES = 4 * 1024 ** 4;

const MEMORY_UNITS: Readonly<Record<string, number>> = {
  "": 1,
  k: 1000,
  M: 1000 ** 2,
  G: 1000 ** 3,
  T: 1000 ** 4,
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
};

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;
const CPU_PATTERN = /^(\d+(?:\.\d+)?)(m?)$/;
const MEMORY_PATTERN = /^(\d+(?:\.\d+)?)(Ki|Mi|Gi|Ti|k|M|G|T)?$/;
const MILLI_MEMORY_PATTERN = /^(\d+(?:\.\d+)?)m$/;

export type QuantityResult =
  | { readonly ok: true; readonly value: number | null }
  | { readonly ok: false; readonly error: string };

/**
 * `whole.fraction * scale`, rounded up, computed on digits so that `0.1`
 * does not turn into 100.00000000000001.
 */
function scaleDecimalUp(text: string, scale: number): number {
  const match = DECIMAL.exec(text);
  if (!match) return Number.NaN;
  const [, whole, fraction = ""] = match;
  const denominator = 10 ** fraction.length;
  const numerator = Number(whole) * denominator + Number(fraction || "0");
  return Math.ceil((numerator * scale) / denominator);
}

/** Millicores, or null for an empty field (not specified). */
export function parseCpu(raw: string): QuantityResult {
  const text = raw.trim();
  if (text === "") return { ok: true, value: null };
  const match = CPU_PATTERN.exec(text);
  if (!match) {
    return {
      ok: false,
      error: `CPU 값 "${text}"를 읽을 수 없습니다. 250m, 0.5, 2처럼 쓰세요.`,
    };
  }
  const [, amount, milli] = match;
  const value = scaleDecimalUp(amount, milli ? 1 : 1000);
  if (value <= 0) {
    return {
      ok: false,
      error: "CPU 값은 0보다 커야 합니다. 비우면 미지정입니다.",
    };
  }
  if (value > MAX_MILLI_CPU) {
    return { ok: false, error: "CPU 값은 1000코어 이하로 입력하세요." };
  }
  return { ok: true, value };
}

/** Bytes, or null for an empty field (not specified). */
export function parseMemory(raw: string): QuantityResult {
  const text = raw.trim();
  if (text === "") return { ok: true, value: null };
  const milliMatch = MILLI_MEMORY_PATTERN.exec(text);
  if (milliMatch) {
    const amount = milliMatch[1];
    return {
      ok: false,
      error: `메모리의 소문자 m은 밀리바이트(0.001바이트)입니다. ${amount}Mi나 ${amount}M을 쓰세요.`,
    };
  }
  const match = MEMORY_PATTERN.exec(text);
  if (!match) {
    return {
      ok: false,
      error: `메모리 값 "${text}"를 읽을 수 없습니다. 64Mi, 1Gi, 128M처럼 쓰세요.`,
    };
  }
  const [, amount, unit = ""] = match;
  const value = scaleDecimalUp(amount, MEMORY_UNITS[unit]);
  if (value <= 0) {
    return {
      ok: false,
      error: "메모리 값은 0보다 커야 합니다. 비우면 미지정입니다.",
    };
  }
  if (value > MAX_MEMORY_BYTES) {
    return { ok: false, error: "메모리 값은 4Ti 이하로 입력하세요." };
  }
  return { ok: true, value };
}

/** Whole cores as `2`, anything else in millicores as `1500m`. */
export function formatCpu(milli: number): string {
  return milli % 1000 === 0 ? String(milli / 1000) : `${milli}m`;
}

const BINARY_STEPS: readonly (readonly [string, number])[] = [
  ["Ti", 1024 ** 4],
  ["Gi", 1024 ** 3],
  ["Mi", 1024 ** 2],
  ["Ki", 1024],
];

/** Largest binary unit not above the value; one decimal when inexact. */
export function formatMemory(bytes: number): string {
  const step = BINARY_STEPS.find(([, size]) => bytes >= size);
  if (!step) return `${bytes}B`;
  const [unit, size] = step;
  const amount = bytes % size === 0 ? bytes / size : (bytes / size).toFixed(1);
  return `${amount}${unit}`;
}
