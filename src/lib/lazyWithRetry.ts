import React from 'react';

export interface RetryImportOptions {
  retries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export function isTransientModuleFetchError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|NetworkError when attempting to fetch resource|Load failed/i.test(
    msg,
  );
}

/**
 * Retries a dynamic ES module import on transient network or dev-server restart errors.
 * Keeps React.lazy() from permanently caching a one-off rejected fetch promise.
 */
export async function retryDynamicImport<T>(
  loader: () => Promise<T>,
  options: RetryImportOptions = {},
): Promise<T> {
  const retries = options.retries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 300;
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await loader();
    } catch (err) {
      lastError = err;
      if (attempt >= retries || !isTransientModuleFetchError(err)) {
        throw err;
      }
      await sleep(baseDelayMs * Math.pow(2, attempt));
    }
  }
  throw lastError;
}

export function lazyWithRetry<T extends React.ComponentType<any>>(
  loader: () => Promise<{default: T}>,
  options?: RetryImportOptions,
): React.LazyExoticComponent<T> {
  return React.lazy(() => retryDynamicImport(loader, options));
}
