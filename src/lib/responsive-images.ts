import imageVariants from "./image-variants.json";

interface ResponsiveImage {
  width: number;
  height: number;
  variants: Array<{ width: number; src: string; bytes: number }>;
}

const images: Record<string, ResponsiveImage> = imageVariants;

// Match the article's 46rem reading column and the layout's mobile/desktop padding.
export const articleImageSizes = "(min-width: 54.125rem) 46rem, (min-width: 48rem) calc(100vw - 8rem - 2px), calc(100vw - 4rem)";

export function getResponsiveImage(src: string | undefined) {
  const image = src && Object.hasOwn(images, src) ? images[src] : undefined;
  const largest = image?.variants.at(-1);
  if (!image || !largest) {
    return undefined;
  }

  return {
    src: largest.src,
    srcset: image.variants.map((variant) => `${variant.src} ${variant.width}w`).join(", "),
    width: image.width,
    height: image.height,
  };
}
