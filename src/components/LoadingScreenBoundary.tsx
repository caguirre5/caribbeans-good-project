import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence } from 'framer-motion';
import { LoadingScreenContext } from '../contexts/LoadingScreenContext';
import LoadingScreenTransition from './LoadingScreenTransition';

const MINIMUM_SCREEN_TIME = 1000;

export default function LoadingScreenBoundary({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState(0);
  const [visible, setVisible] = useState(true);
  const [leaving, setLeaving] = useState(false);
  const shownAt = useRef<number | null>(null);
  const requested = useRef(true);
  const activeLoads = useRef(0);
  const initialFinished = useRef(false);
  requested.current = visible;
  activeLoads.current = pending;
  const blocked = visible || leaving;

  const register = useCallback(() => {
    if (initialFinished.current) return () => {};
    setPending(count => count + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setPending(count => Math.max(0, count - 1));
    };
  }, []);

  useEffect(() => {
    const now = Date.now();
    if (shownAt.current === null) shownAt.current = now;
    if (pending > 0) {
      if (!visible) {
        shownAt.current = now;
        setVisible(true);
      }
      return;
    }
    if (!visible) return;
    const remaining = Math.max(0, MINIMUM_SCREEN_TIME - (now - shownAt.current));
    const timer = window.setTimeout(() => {
      setLeaving(true);
      setVisible(false);
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [pending, visible]);

  const finishExit = useCallback(() => {
    if (!requested.current && activeLoads.current === 0) {
      initialFinished.current = true;
      setLeaving(false);
    }
  }, []);

  return <>
    <LoadingScreenContext.Provider value={register}>
      <div {...(blocked ? { inert: '' } : {})} aria-hidden={blocked || undefined}>
        {children}
      </div>
    </LoadingScreenContext.Provider>
    <AnimatePresence initial={false} onExitComplete={finishExit}>
      {visible && <LoadingScreenTransition key="coffee-loading-screen" />}
    </AnimatePresence>
  </>;
}
