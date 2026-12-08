import Decimal from 'decimal.js';

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export function toReporting(amount: string, exchangeRate: string): string {
  return new D(amount).div(new D(exchangeRate)).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);
}

export function add(...values: (string | number)[]): string {
  return values.reduce<Decimal>((acc, v) => acc.plus(new D(v || 0)), new D(0)).toFixed(2);
}

export function sub(a: string, b: string): string {
  return new D(a || 0).minus(new D(b || 0)).toFixed(2);
}

export function gt(a: string, b: string): boolean {
  return new D(a || 0).gt(new D(b || 0));
}

export function fixed(value: string | number | null | undefined, places = 2): string {
  return new D(value ?? 0).toFixed(places);
}

export function ratio(part: string, whole: string): number {
  const w = new D(whole || 0);
  if (w.isZero()) return 0;
  return new D(part || 0).div(w).times(100).toDecimalPlaces(1).toNumber();
}
