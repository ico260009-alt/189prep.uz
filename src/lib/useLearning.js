import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { learningApi } from './learningApi';

// Loads one thing for a screen: { data, error, loading, reload, setData }. A reload keeps the old
// data on screen. deps: values that make it load again.
export function useLearningData(load, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const loader = useRef(load);
  useEffect(() => { loader.current = load; });
  const run = useRef(0);
  const reload = useCallback(async () => {
    const id = ++run.current;
    setState((s) => ({ ...s, error: null, loading: true }));
    try {
      const data = await loader.current();
      if (id === run.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (id === run.current) setState((s) => ({ ...s, error, loading: false }));
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); return () => { run.current += 1; }; }, [reload, ...deps]);
  const setData = useCallback((data) => setState((s) => ({ ...s, data: typeof data === 'function' ? data(s.data) : data })), []);
  return { ...state, reload, setData };
}

const START = { daily: learningApi.startDaily, practice: learningApi.startPractice, review: learningApi.startReview, retry: learningApi.startRetry };

// Creates a set and opens it. start(kind, body, key): key marks which of several buttons is busy.
// problem is the LearningApiError of a refused start; show it with <StartProblem>.
export function useStartSet() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(null);
  const [problem, setProblem] = useState(null);
  const running = useRef(false);
  const start = useCallback(async (kind, body = {}, key = kind) => {
    if (running.current) return;
    running.current = true; setBusy(key); setProblem(null);
    try {
      const set = await START[kind](body);
      navigate(`/practice/session/${set.sessionId}`, { state: { limitedBy: set.limitedBy || null, requested: set.requested, count: set.count } });
    } catch (err) { setProblem(err); } finally { running.current = false; setBusy(null); }
  }, [navigate]);
  return { start, busy, problem, clearProblem: useCallback(() => setProblem(null), []) };
}
