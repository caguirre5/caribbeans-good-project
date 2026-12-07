export interface PublicImage {
  src: string;
  srcSet: string;
  width: number;
  height: number;
}

export function publicImageProps(image: PublicImage, sizes: string, priority = false) {
  return {
    ...image,
    sizes,
    loading: priority ? 'eager' as const : 'lazy' as const,
    decoding: 'async' as const,
    ...(priority ? { fetchpriority: 'high' } : {}),
  };
}
