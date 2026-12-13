import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

/**
 * GET a path and keep the result. `reload()` fetches again (pull to refresh, after a change);
 * coming back to the screen refreshes too. `path` null skips the request.
 */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!path) return;
    let ignore = false;
    api<T>(path)
      .then((d) => {
        if (ignore) return;
        setData(d);
        setError("");
      })
      .catch((e) => !ignore && setError(e instanceof Error ? e.message : "Could not load"))
      .finally(() => !ignore && setRefreshing(false));
    return () => {
      ignore = true;
    };
  }, [path, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const refresh = useCallback(() => {
    setRefreshing(true);
    setVersion((v) => v + 1);
  }, []);

  // Back on this screen after editing elsewhere: refresh (not on the first focus).
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focused.current) setVersion((v) => v + 1);
      focused.current = true;
    }, [])
  );

  return { data, setData, error, loading: !data && !error, refreshing, refresh, reload };
}
