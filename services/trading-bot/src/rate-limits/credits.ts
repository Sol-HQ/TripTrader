/**
 * Credit tracker — estimates monthly API credit burn and warns before limits.
 *
 * Helius and Birdeye both price calls in "credits" or "compute units."
 * This tracker keeps a running tally and exposes:
 *   - current usage
 *   - projected monthly burn (linear extrapolation)
 *   - percentage of budget used
 *   - alert thresholds (warn at 75%, hard-stop at 95%)
 */

export interface CreditTrackerOpts {
  /** Human-readable service name */
  name: string;
  /** Monthly credit budget */
  monthlyBudget: number;
  /** Warn at this fraction (0-1). Default 0.75 */
  warnThreshold?: number;
  /** Hard-stop at this fraction (0-1). Default 0.95 */
  stopThreshold?: number;
}

export class CreditTracker {
  readonly name: string;
  readonly monthlyBudget: number;
  readonly warnThreshold: number;
  readonly stopThreshold: number;

  private usedCredits = 0;
  private readonly startTime = Date.now();

  constructor(opts: CreditTrackerOpts) {
    this.name = opts.name;
    this.monthlyBudget = opts.monthlyBudget;
    this.warnThreshold = opts.warnThreshold ?? 0.75;
    this.stopThreshold = opts.stopThreshold ?? 0.95;
  }

  /** Record credits consumed by a single API call */
  record(credits: number) {
    this.usedCredits += credits;
  }

  /** Is the tracker over the hard-stop threshold? */
  isOverBudget(): boolean {
    return this.usedCredits >= this.monthlyBudget * this.stopThreshold;
  }

  /** Is the tracker over the warning threshold? */
  isWarning(): boolean {
    return this.usedCredits >= this.monthlyBudget * this.warnThreshold;
  }

  /** Reset counter (call at month rollover or manual reset) */
  reset() {
    this.usedCredits = 0;
  }

  stats() {
    const elapsedMs = Date.now() - this.startTime;
    const elapsedHours = elapsedMs / 3_600_000;
    const hoursInMonth = 730; // ~30.4 days
    const burnRatePerHour = elapsedHours > 0 ? this.usedCredits / elapsedHours : 0;
    const projectedMonthly = burnRatePerHour * hoursInMonth;

    return {
      name: this.name,
      used: this.usedCredits,
      budget: this.monthlyBudget,
      percentUsed: this.monthlyBudget > 0
        ? Math.round((this.usedCredits / this.monthlyBudget) * 10_000) / 100
        : 0,
      burnPerHour: Math.round(burnRatePerHour),
      projectedMonthly: Math.round(projectedMonthly),
      warning: this.isWarning(),
      overBudget: this.isOverBudget(),
    };
  }
}
