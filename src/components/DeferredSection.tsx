import type { CSSProperties, ReactNode } from 'react';
import { useInViewport } from '../hooks/useMediaVisibility';

export default function DeferredSection({ children, style }: { children: ReactNode; style: CSSProperties }) {
  const { ref, visible } = useInViewport<HTMLDivElement>('300px', true);
  return <div ref={ref} style={style}>{visible ? children : null}</div>;
}
