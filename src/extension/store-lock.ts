// The store's write lock.

// Serialize every read-modify-write of the structural rows (the
// collection index, collection rows, script rows, and each script's
// connect permissions). chrome.storage.local has no compare-and-swap,
// so two operations that each read a row, derive a new value, and write
// it back would otherwise drop one another's change — e.g. a user's
// enable toggle reverted by a refresh that captured the old flag before
// the fetch, or an addCollection racing a removeCollection on the shared
// index. Callers run their read AND write inside one `mutate()` so the
// pair is atomic with respect to other mutators.
//
// The critical sections here are short (no network) — slow fetches stay
// OUTSIDE the lock (refresh fetches, then re-reads + writes inside it),
// so this doesn't serialize I/O. IMPORTANT: a `mutate()` block must
// never call another mutator (refreshCollection / addCollection / a set*),
// since this mutex is non-reentrant — keep orchestrator calls outside.
//
// SCOPE: `mutateChain` is module state, so the lock covers one JS
// context. Only the service worker writes (docs/worker-writes.md): pages
// ask it, and `writeLocal` throws in a page. So every mutator is under
// this one lock. Two rules still hold:
//
//   - Re-read inside the lock and merge, rather than writing values
//     captured before it: a refresh fetches outside the lock, and an
//     edit made meanwhile has to survive its write. See
//     `preserveConcurrentEdits` and the joined/departed reconcile in
//     `writeRefreshedCollection`.
//   - Keep sections short: every write in the worker waits on them.
//
// See docs/storage.md#one-lock-in-the-worker.
// A section's writes must be awaited before it returns: the blob cleanup
// relies on no script row landing outside a section
// (`checkScriptRowWrite`), and a write left running would land after.
let mutateChain: Promise<unknown> = Promise.resolve();
// Whether a section is running: what `checkScriptRowWrite` asks.
let sectionsRunning = 0;
export function mutate<T>(fn: () => Promise<T>): Promise<T> {
  const section = async (): Promise<T> => {
    sectionsRunning++;
    try {
      return await fn();
    } finally {
      sectionsRunning--;
    }
  };
  // Run after the prior section settles, regardless of its outcome.
  const run = mutateChain.then(section, section);
  // Advance the chain, swallowing the result so one section's rejection
  // doesn't reject the next waiter's gate (the rejection still
  // propagates to THIS caller via `run`).
  mutateChain = run.then(() => undefined, () => undefined);
  return run;
}

// Whether some section is running, for `checkScriptRowWrite`.
export function sectionRunning(): boolean {
  return sectionsRunning > 0;
}
