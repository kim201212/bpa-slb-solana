/**
 * The coupon schedule as the page shows it: quarter names, the quarterly rate,
 * one cell per quarter, and paid coupons grouped into runs.
 * Pure: no chain calls. The caller passes the program's per-unit formula.
 */

/** The schedule and the coupon rule, from the bond when it exists and from the demo constants before. */
export interface BondTerms {
  totalPeriods: number;
  couponsPerYear: number;
  /** Zero-based index of the one quarter that tests the KPI. */
  observationPeriod: number;
  baseRateBps: number;
  stepUpBps: number;
}

/** `12분기` for index 11. Quarters are counted from one on screen. */
export function quarterName(index: number): string {
  return `${index + 1}분기`;
}

/** `1~11분기` for indexes 0 to 10, `12분기` for one quarter. */
export function quarterRange(first: number, last: number): string {
  return first === last ? quarterName(first) : `${first + 1}~${last + 1}분기`;
}

/** `3년차 말` for index 11 of a quarterly bond; `3년차 2분기` for index 9. */
export function quarterInYear(index: number, couponsPerYear: number): string {
  const perYear = Math.max(1, couponsPerYear);
  const year = Math.floor(index / perYear) + 1;
  const slot = (index % perYear) + 1;
  return slot === perYear ? `${year}년차 말` : `${year}년차 ${slot}분기`;
}

/** `1.25%` for 500 bp paid four times a year, `1.3125%` for 525 bp. Two to four decimals. */
export function periodPercent(rateBps: number, couponsPerYear: number): string {
  const percent = rateBps / (100 * Math.max(1, couponsPerYear));
  return `${percent.toFixed(4).replace(/0{1,2}$/, "")}%`;
}

/** One paid coupon. The fields of `CouponBeat` this file reads. */
export interface PaidCoupon {
  periodIndex: number;
  rateBps: number;
  perUnit: number;
  amount: number;
}

export interface ScheduleInput {
  totalPeriods: number;
  observationPeriod: number;
  baseRateBps: number;
  /** The bond's coupon now. Quarters after the observation quarter are paid at it. */
  currentRateBps: number;
  /** The observation quarter is closed, so the rate of the quarters after it is known. */
  observationClosed: boolean;
  /** Units the coupon is paid on. */
  units: number;
  /** Coupons the chain has recorded, in quarter order. */
  coupons: readonly PaidCoupon[];
  /**
   * Coupons confirmed so far. It can run ahead of `coupons` while a click is
   * still sending and the polled view has not caught up.
   */
  paidCount: number;
  /** The program's coupon per unit for an annual rate. */
  perUnit: (rateBps: number) => number;
}

export interface QuarterCell {
  index: number;
  paid: boolean;
  /** The rate of this quarter's coupon. `null` while the KPI result that sets it is still open. */
  rateBps: number | null;
  perUnit: number | null;
  /** Paid to every holder. `null` with `rateBps`. */
  amount: number | null;
  /** Paid, or to be paid, above the base rate. */
  stepped: boolean;
  observation: boolean;
}

/**
 * One cell per quarter. A recorded coupon gives its own figures. Any other
 * quarter gets the rate it will be paid at: the base rate up to and including
 * the observation quarter, the bond's current rate after it.
 */
export function scheduleCells(input: ScheduleInput): QuarterCell[] {
  const recorded = new Map(input.coupons.map((coupon) => [coupon.periodIndex, coupon]));
  const paidCount = Math.max(input.paidCount, input.coupons.length);
  const cells: QuarterCell[] = [];
  for (let index = 0; index < input.totalPeriods; index += 1) {
    const coupon = recorded.get(index);
    const observation = index === input.observationPeriod;
    if (coupon !== undefined) {
      cells.push({
        index,
        paid: true,
        rateBps: coupon.rateBps,
        perUnit: coupon.perUnit,
        amount: coupon.amount,
        stepped: coupon.rateBps > input.baseRateBps,
        observation,
      });
      continue;
    }
    const rateBps =
      index <= input.observationPeriod ? input.baseRateBps : input.observationClosed ? input.currentRateBps : null;
    const perUnit = rateBps === null ? null : input.perUnit(rateBps);
    cells.push({
      index,
      paid: index < paidCount,
      rateBps,
      perUnit,
      amount: perUnit === null ? null : perUnit * input.units,
      stepped: rateBps !== null && rateBps > input.baseRateBps,
      observation,
    });
  }
  return cells;
}

/** Consecutive quarters with the same rate, amount and state, as one table row. */
export interface CouponGroup {
  first: number;
  last: number;
  count: number;
  paid: boolean;
  rateBps: number | null;
  perUnit: number | null;
  /** One quarter's coupon. */
  amount: number | null;
  /** `amount` times `count`. */
  total: number | null;
  stepped: boolean;
}

export function couponGroups(cells: readonly QuarterCell[]): CouponGroup[] {
  const groups: CouponGroup[] = [];
  for (const cell of cells) {
    const tail = groups[groups.length - 1];
    if (
      tail !== undefined &&
      tail.last + 1 === cell.index &&
      tail.paid === cell.paid &&
      tail.rateBps === cell.rateBps &&
      tail.amount === cell.amount
    ) {
      tail.last = cell.index;
      tail.count += 1;
      tail.total = tail.amount === null ? null : tail.amount * tail.count;
      continue;
    }
    groups.push({
      first: cell.index,
      last: cell.index,
      count: 1,
      paid: cell.paid,
      rateBps: cell.rateBps,
      perUnit: cell.perUnit,
      amount: cell.amount,
      total: cell.amount,
      stepped: cell.stepped,
    });
  }
  return groups;
}

/** The sum of the paid cells. */
export function paidTotal(cells: readonly QuarterCell[]): number {
  return cells.reduce((sum, cell) => sum + (cell.paid && cell.amount !== null ? cell.amount : 0), 0);
}
