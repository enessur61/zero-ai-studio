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
}

export async function executeOrderedMediaWork<T, R>(items: readonly T[], tools: OrderedMediaTools<T, R>) {
  const completed = new Map<string, R>();
  let stopped = false, requested = 0, accepted = 0, reused = 0;
  for (const item of items) {
    tools.check?.();
    if (tools.pending && !tools.pending(item)) continue;
    const key = tools.key?.(item);
    if (key !== undefined && completed.has(key)) {
      await tools.accept(item, completed.get(key)!, true);
      tools.check?.();
      accepted++; reused++;
      continue;
    }
    if (stopped) { tools.onStopped?.(item); continue; }
    if (tools.resolveExisting) {
      const existing = await tools.resolveExisting(item);
      tools.check?.();
      if (existing !== undefined) {
        await tools.accept(item, existing.result, true);
        tools.check?.();
        accepted++; reused++;
        // Unlike fresh explicitly equivalent results, an archive is not
        // automatically eligible to fill a different scene's slot.
        continue;
      }
    }
    if (tools.beforeRequest && !tools.beforeRequest(item)) continue;
    tools.check?.();
    let result: R;
    try {
      requested++;
      result = await tools.execute(item);
      tools.check?.();
    } catch (error) {
      tools.check?.();
      stopped = tools.onFailure(item, error);
      continue;
    }
    await tools.accept(item, result, false);
    tools.check?.();
    accepted++;
    // Record only after successful result acceptance. Never replay a failed
    // write, unreviewed output or unknown provider job into another slot.
    if (key !== undefined && (!tools.reusable || tools.reusable(result))) completed.set(key, result);
  }
  tools.check?.();
  return { requested, accepted, reused, stopped };
}
