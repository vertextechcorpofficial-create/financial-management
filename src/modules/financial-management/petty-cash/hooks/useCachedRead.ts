// Trusted shared kernel (Rule 2 exception, documented decision): stays in the Petty Cash
// feature folder — do not promote app-wide; sibling workspaces may import this file.
"use client";

import { useCallback, useEffect, useState } from "react";
import { usePettyCashReloadToken } from "../components/PettyCashReload";
import { sameResource } from "../utils/readResource";
import { isUnauthorized } from "../utils/sessionExpiry";

type Load<T> = (path: string, init?: RequestInit) => Promise<T>;
type State<T> = { path: string; key: string; data?: T; error?: Error; updatedAt?: number };

export function useCachedRead<T>({
  path,
  load,
  errorMessage,
  delay = 0,
  ignoreUnauthorized = false,
}: {
  namespace: string;
  path: string | null;
  load: Load<T>;
  errorMessage: string;
  delay?: number;
  ignoreUnauthorized?: boolean;
}) {
  const reloadToken = usePettyCashReloadToken();
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<State<T> | null>(null);
  const key = JSON.stringify([path, revision, reloadToken]);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      Promise.resolve().then(() => load(path, { signal: controller.signal })).then(data => {
        if (controller.signal.aborted) return;
        setResult({ path, key, data, updatedAt: Date.now() });
      }).catch(cause => {
        if (controller.signal.aborted || (ignoreUnauthorized && isUnauthorized(cause))) return;
        setResult(previous => ({
          path,
          key,
          data: previous?.path === path ? previous.data : undefined,
          updatedAt: previous?.path === path ? previous.updatedAt : undefined,
          error: cause instanceof Error ? cause : new Error(errorMessage),
        }));
      });
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, key, delay, load, errorMessage, ignoreUnauthorized, reloadToken]);

  const exact = result && result.path === path ? result : null;
  const active = exact ?? (result && path && sameResource(result.path, path) ? result : null);
  const current = active?.key === key;

  return {
    data: active?.data,
    updatedAt: active?.updatedAt ?? null,
    error: exact?.error,
    loading: path !== null && !active,
    refreshing: path !== null && Boolean(active) && !current,
    refresh: useCallback(() => {
      setRevision(value => value + 1);
    }, []),
  };
}
