/**
 * Telemetry-only allow counter. Never read on the allow/estimate path.
 */
export class Oracle {
  private allowedTotal = 0;

  recordAllow(): void {
    this.allowedTotal += 1;
  }

  getAllowedTotal(): number {
    return this.allowedTotal;
  }

  reset(): void {
    this.allowedTotal = 0;
  }
}
