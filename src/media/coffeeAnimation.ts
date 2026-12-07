import lottie from 'lottie-web/build/player/lottie_light';
import animationData from '../assets/animations/coffee-beans.json';

const beanColors = [
  [233 / 255, 203 / 255, 117 / 255, 1],
  [198 / 255, 216 / 255, 187 / 255, 1],
  [243 / 255, 238 / 255, 215 / 255, 1],
  [134 / 255, 191 / 255, 165 / 255, 1],
];

function recolorFills(value: unknown, color: number[]) {
  if (!value || typeof value !== 'object') return;
  const shape = value as { ty?: string; c?: { a?: number; k?: unknown }; it?: unknown[] };
  if (shape.ty === 'fl' && shape.c?.a === 0) shape.c.k = [...color];
  shape.it?.forEach(child => recolorFills(child, color));
}

export function createCoffeeAnimation(container: HTMLElement) {
  const themedAnimation = structuredClone(animationData);
  // Recolor only fills; preserve paths, timing and the supplied original file.
  for (const layer of themedAnimation.layers) {
    layer.shapes.filter(shape => shape.ty === 'gr').forEach((bean, index) => {
      recolorFills(bean, beanColors[index % beanColors.length]);
    });
  }
  return lottie.loadAnimation({
    container,
    animationData: themedAnimation,
    renderer: 'svg',
    loop: true,
    autoplay: false,
    rendererSettings: {
      viewBoxSize: '0 160 500 190',
      preserveAspectRatio: 'xMidYMid meet',
      progressiveLoad: false,
    },
  });
}
