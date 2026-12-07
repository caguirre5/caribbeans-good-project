import { useEffect, useRef, useState } from 'react';

export function useInViewport<T extends Element>(rootMargin = '0px', once = false) {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
      if (once && entry.isIntersecting) observer.disconnect();
    }, { rootMargin });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [rootMargin, once]);
  return { ref, visible };
}

export function useMediaPlaybackAllowed() {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setAllowed(!document.hidden && !query.matches);
    update();
    document.addEventListener('visibilitychange', update);
    query.addEventListener('change', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      query.removeEventListener('change', update);
    };
  }, []);
  return allowed;
}
