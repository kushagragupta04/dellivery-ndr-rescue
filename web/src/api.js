import { useCallback, useEffect, useRef, useState } from 'react';

export async function api(path, body) {
  const res = await fetch(`/api${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => { throw new Error('No connection. Please check your internet and try again.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Something went wrong. Please try again.'), { status: res.status });
  return data;
}

/** Loads a path now and again every few seconds. Answers to an older path are dropped. */
export function useLive(path, ms = 4000) {
  const [state, setState] = useState({ data: null, error: null });
  const current = useRef(path);
  current.current = path;
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      const data = await api(path);
      if (current.current === path) setState({ data, error: null });
    } catch (error) {
      if (current.current === path) setState((s) => ({ ...s, error }));
    }
  }, [path]);
  useEffect(() => {
    reload();
    const timer = setInterval(() => { if (!document.hidden) reload(); }, ms);
    return () => clearInterval(timer);
  }, [reload, ms]);
  return { ...state, reload, set: (data) => setState({ data, error: null }) };
}
