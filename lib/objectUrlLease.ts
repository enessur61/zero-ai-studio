export class ObjectUrlLease {
  private readonly owned = new Set<string>();

  constructor(private readonly revoke: (url: string) => void = (url) => URL.revokeObjectURL(url)) {}

  adopt(url: string): string {
    if (url.startsWith('blob:')) this.owned.add(url);
    return url;
  }

  /** Re-adopting the current URL must not revoke the resource being retained. */
  replace(previousUrl: string | null | undefined, nextUrl: string): string {
    if (previousUrl === nextUrl) return this.adopt(nextUrl);
    this.release(previousUrl);
    return this.adopt(nextUrl);
  }

  /** Transfer ownership to another component without revoking the URL. */
  transfer(url: string): boolean {
    return this.owned.delete(url);
  }

  release(url: string | null | undefined): boolean {
    if (!url || !this.owned.delete(url)) return false;
    this.revoke(url);
    return true;
  }

  releaseAll(): string[] {
    const released = [...this.owned];
    this.owned.clear();
    // One broken revoke must not prevent the remaining large Blob URLs from
    // being released during project teardown or component unmount.
    for (const url of released) {
      try { this.revoke(url); } catch { /* ownership is already relinquished */ }
    }
    return released;
  }

  has(url: string): boolean {
    return this.owned.has(url);
  }
}
