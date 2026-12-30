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
    let disposed = false;
    let removed = false;
    let timer: number | undefined;

    const clearTimer = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    };
    const stopAnimation = () => {
      // MapContainer can remove Leaflet's panes before this child's cleanup.
      const shouldStop = animating && !removed && !!map.getPane('mapPane');
      animating = false;
      if (shouldStop) map.stop();
    };
    const cancel = () => {
      if (disposed || removed) return;
      finished.current = true;
      clearTimer();
      stopAnimation();
    };
    const finishAnimation = () => { animating = false; };
    const schedule = () => {
      clearTimer();
      if (disposed || removed || finished.current || !ready || !visible || document.hidden) return;
      // Give the initial country view a moment before focusing this farm.
      timer = window.setTimeout(() => {
        timer = undefined;
        if (disposed || removed || finished.current || document.hidden || !map.getPane('mapPane')) return;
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
    const onReady = () => { if (!disposed && !removed) { ready = true; schedule(); } };
    const onUnload = () => { removed = true; animating = false; clearTimer(); observer?.disconnect(); };
    const onVisibilityChange = () => {
      if (document.hidden && animating) cancel();
      else schedule();
    };

    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      if (disposed || removed || !entry) return;
      visible = entry.isIntersecting;
      schedule();
    }, { threshold: 0.2 });
    observer?.observe(container);
    map.on('unload', onUnload);
    map.whenReady(onReady);
    map.on('moveend', finishAnimation);
    map.on('dragstart', cancel);
    for (const event of ['pointerdown', 'wheel', 'keydown']) {
      container.addEventListener(event, cancel, { passive: true });
    }
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disposed = true;
      clearTimer();
      observer?.disconnect();
      map.off('load', onReady);
      map.off('moveend', finishAnimation);
      map.off('dragstart', cancel);
      map.off('unload', onUnload);
      for (const event of ['pointerdown', 'wheel', 'keydown']) container.removeEventListener(event, cancel);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stopAnimation();
    };
  }, [map, coordinates]);

  return null;
}
