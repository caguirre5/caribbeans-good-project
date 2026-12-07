declare module 'lottie-web/build/player/lottie_light' {
  import type { AnimationConfigWithData, AnimationItem, SVGRendererConfig } from 'lottie-web';
  const lottie: {
    loadAnimation(config: AnimationConfigWithData<'svg'> & { rendererSettings?: SVGRendererConfig }): AnimationItem;
  };
  export default lottie;
}
