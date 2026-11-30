export class ObjectUrlLease {
  private readonly owned = new Set<string>();

  constructor(private readonly revoke: (url: string) => void = (url) => URL.revokeObjectURL(url)) {}

  adopt(url: string): string {
    if (url.startsWith('blob:') && !this.owned.has(url)) {
      let shared = sharedObjectUrlOwners.get(url);
      if (!shared) {
        shared = { owners: 0, revoke: this.revoke };
        sharedObjectUrlOwners.set(url, shared);
      }
      shared.owners += 1;
      this.owned.add(url);
    }
    return url;
  }

  /** Re-adopting the current URL must not revoke the resource being retained. */
  replace(previousUrl: string | null | undefined, nextUrl: string): string {
    if (previousUrl === nextUrl) return this.adopt(nextUrl);
    this.release(previousUrl);
    return this.adopt(nextUrl);
  }

  /**
   * Transfer ownership without revoking the URL. Supplying a destination
   * adopts before relinquishing the source; omitting it hands ownership to
   * an external consumer, which must keep the URL alive and eventually revoke it.
   */
  transfer(url: string, destination?: ObjectUrlLease): boolean {
    if (!this.owned.has(url)) return false;
    if (destination === this) return true;
    // Adopt first when the receiver is known, so a ref handoff never creates
    // a moment with no owner and never revokes the live Blob URL.
    destination?.adopt(url);
    this.owned.delete(url);
    const shared = sharedObjectUrlOwners.get(url);
    if (shared) {
      shared.owners = Math.max(0, shared.owners - 1);
      // A legacy transfer without a receiver intentionally relinquishes the
      // URL to external ownership. Drop an otherwise orphaned registry entry;
      // a later adopt() can establish a fresh owner without a stale callback.
      if (shared.owners === 0 && !destination) sharedObjectUrlOwners.delete(url);
    }
    return true;
  }

  release(url: string | null | undefined): boolean {
    if (!url || !this.owned.delete(url)) return false;
    const shared = sharedObjectUrlOwners.get(url);
    if (!shared) {
      this.revoke(url);
      return true;
    }
    shared.owners = Math.max(0, shared.owners - 1);
    if (shared.owners === 0) {
      sharedObjectUrlOwners.delete(url);
      shared.revoke(url);
    }
    return true;
  }

  releaseAll(): string[] {
    const released = [...this.owned];
    // One broken revoke must not prevent the remaining large Blob URLs from
    // being released during project teardown or component unmount.
    for (const url of released) {
      try { this.release(url); } catch { /* ownership is already relinquished */ }
    }
    return released;
  }

  has(url: string): boolean {
    return this.owned.has(url);
  }
}

interface SharedObjectUrlOwners {
  owners: number;
  /** The revoker belonging to the original URL owner is authoritative. */
  revoke: (url: string) => void;
}

// Blob URLs are process-wide resources. A URL may be adopted by two React
// owners at once (e.g. overlapping preview elements during a ref handoff), so
// revocation is deferred until the final independent lease releases it.
const sharedObjectUrlOwners = new Map<string, SharedObjectUrlOwners>();
