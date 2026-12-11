/** Request-local Executive Producer for ordered media slots. The existing
 * adapters remain responsible for provider approval, identity and validation.
 * A key is an explicit declaration that the result can fill equivalent slots,
 * never an authorization to generate or to trust an external archive. */
export interface OrderedMediaTools<T, R> {
  key?(item: T): string | undefined;
  pending?(item: T): boolean;
  beforeRequest?(item: T): boolean;
  /** Resolve already accepted, identity-checked media before dispatching a tool.
   * A miss is undefined; an archive/read failure is terminal, never a miss.
   * This callback must not submit or retry a generation job. */
  resolveExisting?(item: T): Promise<{ result: R } | undefined>;
  execute(item: T): Promise<R>;
  /** Includes per-slot checkpointing. Failures here are terminal, not provider failures. */
  accept(item: T, result: R, reused: boolean): Promise<void> | void;
  reusable?(result: R): boolean;
  onFailure(item: T, error: unknown): boolean;
  onStopped?(item: T): void;
  check?(): void;
  /** Optional slot ownership; must await run exactly once while holding the
   * lock, including resolution, execution, review and durable acceptance. */
  withItem?(item: T, run: () => Promise<void>): Promise<void>;
}

export async function executeOrderedMediaWork<T, R>(items: readonly T[], tools: OrderedMediaTools<T, R>) {
  const completed = new Map<string, R>();
  let stopped = false, requested = 0, accepted = 0, reused = 0;
  async function processItem(item: T) {
    tools.check?.();
    if (tools.pending && !tools.pending(item)) return;
    const key = tools.key?.(item);
    if (key !== undefined && completed.has(key)) {
      await tools.accept(item, completed.get(key)!, true);
      tools.check?.();
      accepted++; reused++;
      return;
    }
    if (stopped) { tools.onStopped?.(item); return; }
    if (tools.resolveExisting) {
      const existing = await tools.resolveExisting(item);
      tools.check?.();
      if (existing !== undefined) {
        await tools.accept(item, existing.result, true);
        tools.check?.();
        accepted++; reused++;
        // Unlike fresh explicitly equivalent results, an archive is not
        // automatically eligible to fill a different scene's slot.
        return;
      }
    }
    if (tools.beforeRequest && !tools.beforeRequest(item)) return;
    tools.check?.();
    let result: R;
    try {
      requested++;
      result = await tools.execute(item);
      tools.check?.();
    } catch (error) {
      tools.check?.();
      stopped = tools.onFailure(item, error);
      return;
    }
    await tools.accept(item, result, false);
    tools.check?.();
    accepted++;
    // Record only after successful result acceptance. Never replay a failed
    // write, unreviewed output or unknown provider job into another slot.
    if (key !== undefined && (!tools.reusable || tools.reusable(result))) completed.set(key, result);
  }
  for (const item of items) {
    if (tools.withItem) {
      tools.check?.();
      await tools.withItem(item, () => processItem(item));
    } else await processItem(item);
  }
  tools.check?.();
  return { requested, accepted, reused, stopped };
}
