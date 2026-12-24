export function acquireDispatchLock(ids: string[], mutate: (ops: unknown[]) => Promise<unknown>, now?: number): Promise<() => Promise<unknown>>;
