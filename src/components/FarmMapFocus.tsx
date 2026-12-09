import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import { latLngBounds } from 'leaflet';

export default function FarmMapFocus({ coordinates }: { coordinates: [number, number][] }) {
  const map = useMap();
  const finished = useRef(false);

  useEffect(() => {
    if (finished.current || coordinates.length === 0) return;
    const container = map.getContainer();
    let ready = false;
    let visible = typeof IntersectionObserver === 'undefined';
    let animating = false;
    let timer: number | undefined;

    const clearTimer = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    };
    const cancel = () => {
      finished.current = true;
      clearTimer();
      if (animating) map.stop();
      animating = false;
    };
    const finishAnimation = () => { animating = false; };
    const schedule = () => {
      clearTimer();
      if (finished.current || !ready || !visible || document.hidden) return;
      // Give the initial country view a moment before focusing this farm.
      timer = window.setTimeout(() => {
        timer = undefined;
        if (finished.current || document.hidden) return;
        finished.current = true;
        map.invalidateSize({ pan: false });
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const options = { padding: [32, 32] as [number, number], maxZoom: 12, duration: 1.8 };
        animating = !reducedMotion;
        if (reducedMotion) {
          map.fitBounds(latLngBounds(coordinates), { ...options, animate: false });
        } else if (coordinates.length === 1) {
          map.flyTo(coordinates[0], 12, { duration: options.duration });
        } else {
          map.flyToBounds(latLngBounds(coordinates), options);
        }
      }, 500);
    };
    const onReady = () => { ready = true; schedule(); };
    const onVisibilityChange = () => {
      if (document.hidden && animating) cancel();
      else schedule();
    };

    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    }, { threshold: 0.2 });
    observer?.observe(container);
    map.whenReady(onReady);
    map.on('moveend', finishAnimation);
    map.on('dragstart', cancel);
    for (const event of ['pointerdown', 'wheel', 'keydown']) {
      container.addEventListener(event, cancel, { passive: true });
    }
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearTimer();
      observer?.disconnect();
      map.off('load', onReady);
      map.off('moveend', finishAnimation);
      map.off('dragstart', cancel);
      for (const event of ['pointerdown', 'wheel', 'keydown']) container.removeEventListener(event, cancel);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (animating) map.stop();
    };
  }, [map, coordinates]);

  return null;
}
