import { useContext, useEffect, useRef, useState } from 'react';
import type { AnimationItem } from 'lottie-web';
import { useInViewport, useMediaPlaybackAllowed } from '../hooks/useMediaVisibility';
import { LoadingScreenContext } from '../contexts/LoadingScreenContext';
import './Loader.css';

interface LoaderProps {
  variant?: 'screen' | 'section' | 'inline';
  label?: string;
  showLabel?: boolean;
  className?: string;
}

export default function Loader({ variant = 'section', label = 'Loading...', showLabel = true, className = '' }: LoaderProps) {
  const container = useRef<HTMLSpanElement | null>(null);
  const player = useRef<AnimationItem | null>(null);
  const [ready, setReady] = useState(false);
  const near = useInViewport<HTMLSpanElement>('200px', true);
  const view = useInViewport<HTMLSpanElement>();
  const playbackAllowed = useMediaPlaybackAllowed();
  const registerScreen = useContext(LoadingScreenContext);
  const statusLabel = variant === 'screen' && label === 'Loading...' ? 'Just a moment...' : label;

  useEffect(() => {
    if (!near.visible || !container.current || (variant === 'screen' && registerScreen)) return;
    let disposed = false;
    let animation: AnimationItem | undefined;
    // Keep the Lottie renderer out of the normal page-entry bundle.
    void import('../media/coffeeAnimation').then(({ createCoffeeAnimation }) => {
      if (disposed || !container.current) return;
      animation = createCoffeeAnimation(container.current);
      player.current = animation;
      animation.addEventListener('DOMLoaded', () => {
        if (!disposed) setReady(true);
      });
    }).catch(() => { /* The static bean fallback remains available offline. */ });
    return () => {
      disposed = true;
      animation?.destroy();
      player.current = null;
    };
  }, [near.visible, variant, registerScreen]);

  useEffect(() => {
    if (!ready || !player.current) return;
    if (view.visible && playbackAllowed) player.current.play();
    else player.current.pause();
  }, [ready, view.visible, playbackAllowed]);

  useEffect(() => {
    if (variant === 'screen' && registerScreen) return registerScreen();
  }, [variant, registerScreen]);

  return <span className={`coffee-loader coffee-loader--${variant}${showLabel ? '' : ' coffee-loader--icon'} ${className}`}
    role={showLabel ? 'status' : undefined} aria-live={showLabel ? 'polite' : undefined}
    aria-atomic={showLabel ? true : undefined} aria-hidden={!showLabel || undefined}>
    {variant === 'screen' && <span className="coffee-loader__signature" aria-hidden="true">
      <span className="coffee-loader__origin">Guatemala / United Kingdom</span>
      <span className="coffee-loader__wordmark"><span>Caribbean</span><span>Goods</span></span>
    </span>}
    <span className="coffee-loader__stage" aria-hidden="true"
      ref={element => { near.ref.current = element; view.ref.current = element; }}>
      {!ready && <span className="coffee-loader__fallback"><i /><i /><i /><i /></span>}
      <span ref={container} className={`coffee-loader__animation${ready ? ' is-ready' : ''}`} />
    </span>
    {showLabel && <span className="coffee-loader__label">{statusLabel}</span>}
  </span>;
}
