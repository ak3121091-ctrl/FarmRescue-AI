"use client";

import { useCallback, useState } from "react";
import { getReadableApiError } from "@/lib/api/client";

export interface AsyncActionState<TData> {
  data: TData | null;
  error: string | null;
  isLoading: boolean;
}

export function useAsyncAction<TArgs extends unknown[], TData>(
  action: (...args: TArgs) => Promise<TData>,
) {
  const [state, setState] = useState<AsyncActionState<TData>>({
    data: null,
    error: null,
    isLoading: false,
  });

  const execute = useCallback(
    async (...args: TArgs): Promise<TData | null> => {
      setState((prev) => ({ ...prev, isLoading: true, error: null }));
      try {
        const result = await action(...args);
        setState({ data: result, error: null, isLoading: false });
        return result;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          setState((prev) => ({ ...prev, isLoading: false }));
          return null;
        }
        setState((prev) => ({
          ...prev,
          error: getReadableApiError(err),
          isLoading: false,
        }));
        return null;
      }
    },
    [action],
  );

  const reset = useCallback(() => {
    setState({ data: null, error: null, isLoading: false });
  }, []);

  return {
    ...state,
    execute,
    reset,
  };
}
