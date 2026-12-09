export class DeadlineExceededError extends Error {
  constructor(ms: number) {
    super(`Operation exceeded deadline of ${String(ms)}ms`);
    this.name = "DeadlineExceededError";
  }
}

function resolveDeadlineArgs<T>(
  signalOrFn: AbortSignal | undefined | ((signal: AbortSignal) => Promise<T>),
  maybeFn?: (signal: AbortSignal) => Promise<T>
): { parentSignal: AbortSignal | undefined; fn: (signal: AbortSignal) => Promise<T> } {
  if (typeof signalOrFn === "function") {
    return { parentSignal: undefined, fn: signalOrFn };
  }
  if (!maybeFn) {
    throw new TypeError("withDeadline requires a callback function.");
  }
  return { parentSignal: signalOrFn, fn: maybeFn };
}

function linkParentSignal(
  parentSignal: AbortSignal | undefined,
  controller: AbortController
): () => void {
  if (!parentSignal) {
    return (): void => undefined;
  }
  if (parentSignal.aborted) {
    controller.abort(parentSignal.reason);
    return (): void => undefined;
  }
  const onAbort = (): void => {
    controller.abort(parentSignal.reason);
  };
  parentSignal.addEventListener("abort", onAbort, { once: true });
  return (): void => {
    parentSignal.removeEventListener("abort", onAbort);
  };
}

function createTimeoutRace(
  ms: number,
  controller: AbortController
): { promise: Promise<never>; clear: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => {
        const err = new DeadlineExceededError(ms);
        controller.abort(err);
        reject(err);
      },
      Math.max(1, ms)
    );
  });
  return {
    promise,
    clear: (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    },
  };
}

export function withDeadline<T>(
  ms: number,
  signal: AbortSignal | undefined,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T>;
export function withDeadline<T>(ms: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T>;
/**
 * Runs an async callback under a hard millisecond deadline, aborting the
 * provided AbortSignal and rejecting promptly with DeadlineExceededError if exceeded.
 */
export async function withDeadline<T>(
  ms: number,
  signalOrFn: AbortSignal | undefined | ((signal: AbortSignal) => Promise<T>),
  maybeFn?: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const { parentSignal, fn } = resolveDeadlineArgs(signalOrFn, maybeFn);
  if (parentSignal?.aborted) {
    throw new DeadlineExceededError(ms);
  }
  const controller = new AbortController();
  const unlink = linkParentSignal(parentSignal, controller);
  const timeout = createTimeoutRace(ms, controller);
  const taskPromise = fn(controller.signal);
  taskPromise.catch(() => undefined);

  try {
    return await Promise.race([taskPromise, timeout.promise]);
  } finally {
    timeout.clear();
    unlink();
  }
}
