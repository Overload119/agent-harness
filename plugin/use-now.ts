import { useEffect, useState } from 'react';

// Minute precision is enough for elapsed times, so a 30 s re-render keeps them
// current. Read the clock at render time so newly loaded data is never behind it.
export function useNow(enabled: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), 30_000);
    return () => clearInterval(timer);
  }, [enabled]);
  return Date.now();
}
