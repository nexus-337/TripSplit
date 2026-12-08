"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export function useCopyToClipboard(resetAfterMs = 2000) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const copy = useCallback(
    async (
      text: string,
      options?: { key?: string; onFallback?: () => void },
    ): Promise<boolean> => {
      const key = options?.key ?? "default";
      try {
        await navigator.clipboard.writeText(text);
        setCopiedKey(key);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          setCopiedKey((cur) => (cur === key ? null : cur));
        }, resetAfterMs);
        return true;
      } catch {
        options?.onFallback?.();
        return false;
      }
    },
    [resetAfterMs],
  );

  return {
    copied: copiedKey !== null,
    copiedKey,
    copy,
  };
}
