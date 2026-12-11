// Shared contract suites (SPEC §8.2) are functions that take a factory. Core may import nothing but zod, so a suite
// receives the test runner's describe/it and asserts with the helpers below; each package runs the suites from its
// own *.contract.test.ts, e.g. `fileStoreSuite({ describe, it }, () => new MemoryFileStore())`.

export interface SuiteApi {
  describe(name: string, fn: () => void): void;
  it(name: string, fn: () => void | Promise<void>): void;
}

export class ContractViolation extends Error {
  override name = 'ContractViolation';
}

export function check(condition: unknown, what: string): asserts condition {
  if (!condition) throw new ContractViolation(what);
}

export function checkEqual<T>(actual: T, expected: T, what: string): void {
  if (!deepEqual(actual, expected)) {
    throw new ContractViolation(`${what}: expected ${show(expected)}, got ${show(actual)}`);
  }
}

/** Asserts a Result failed with one of the given errors. */
export function checkError(
  result: { ok: true } | { ok: false; error: string },
  errors: string | readonly string[],
  what: string,
): void {
  const allowed = typeof errors === 'string' ? [errors] : errors;
  if (result.ok) throw new ContractViolation(`${what}: expected error ${allowed.join(' | ')}, got ok`);
  if (!allowed.includes(result.error)) {
    throw new ContractViolation(`${what}: expected error ${allowed.join(' | ')}, got ${result.error}`);
  }
}

export function checkOk<T>(result: { ok: true; value: T } | { ok: false; error: string }, what: string): T {
  if (!result.ok) throw new ContractViolation(`${what}: expected ok, got error ${result.error}`);
  return result.value;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    return x.length === y.length && x.every((v, i) => v === y[i]);
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function show(x: unknown): string {
  if (ArrayBuffer.isView(x)) return `${x.constructor.name}(${x.byteLength} bytes)`;
  try {
    return JSON.stringify(x) ?? String(x);
  } catch {
    return String(x);
  }
}

export const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
export const text = (b: Uint8Array | null): string | null => (b === null ? null : new TextDecoder().decode(b));
