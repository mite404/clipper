// The fonts an Infographics scene may use. Clipper serves every face itself from the committed
// public/fonts/scene and never asks Google for a font at runtime. Each face is a Fontsource woff2;
// public/licenses/scene-fonts.txt names its package and version and holds its licence.

/** One face of a scene font: a latin-subset woff2 in public/fonts/scene. */
export type SceneFace = { file: string; weight: string };

/** A font family Clipper ships for Infographics scenes. */
export type SceneFont = {
  family: string;
  fallback: 'sans-serif' | 'serif' | 'monospace' | 'cursive';
  license: string;
  faces: SceneFace[];
};

/** The curated scene fonts, in menu order. */
export const SCENE_FONTS: SceneFont[] = [
  {
    family: 'Inter',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'inter-wght.woff2',
        weight: '100 900',
      },
    ],
  },
  {
    family: 'Roboto',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'roboto-wght.woff2',
        weight: '100 900',
      },
    ],
  },
  {
    family: 'Open Sans',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'open-sans-wght.woff2',
        weight: '300 800',
      },
    ],
  },
  {
    family: 'Lato',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'lato-400.woff2',
        weight: '400',
      },
      {
        file: 'lato-700.woff2',
        weight: '700',
      },
    ],
  },
  {
    family: 'Montserrat',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'montserrat-wght.woff2',
        weight: '100 900',
      },
    ],
  },
  {
    family: 'Poppins',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'poppins-400.woff2',
        weight: '400',
      },
      {
        file: 'poppins-700.woff2',
        weight: '700',
      },
    ],
  },
  {
    family: 'Nunito',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'nunito-wght.woff2',
        weight: '200 1000',
      },
    ],
  },
  {
    family: 'Work Sans',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'work-sans-wght.woff2',
        weight: '100 900',
      },
    ],
  },
  {
    family: 'DM Sans',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'dm-sans-wght.woff2',
        weight: '100 1000',
      },
    ],
  },
  {
    family: 'Manrope',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'manrope-wght.woff2',
        weight: '200 800',
      },
    ],
  },
  {
    family: 'Source Sans 3',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'source-sans-3-wght.woff2',
        weight: '200 900',
      },
    ],
  },
  {
    family: 'Space Grotesk',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'space-grotesk-wght.woff2',
        weight: '300 700',
      },
    ],
  },
  {
    family: 'IBM Plex Sans',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'ibm-plex-sans-wght.woff2',
        weight: '100 700',
      },
    ],
  },
  {
    family: 'Oswald',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'oswald-wght.woff2',
        weight: '200 700',
      },
    ],
  },
  {
    family: 'Playfair Display',
    fallback: 'serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'playfair-display-wght.woff2',
        weight: '400 900',
      },
    ],
  },
  {
    family: 'Merriweather',
    fallback: 'serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'merriweather-wght.woff2',
        weight: '300 900',
      },
    ],
  },
  {
    family: 'Lora',
    fallback: 'serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'lora-wght.woff2',
        weight: '400 700',
      },
    ],
  },
  {
    family: 'Source Serif 4',
    fallback: 'serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'source-serif-4-wght.woff2',
        weight: '200 900',
      },
    ],
  },
  {
    family: 'DM Serif Display',
    fallback: 'serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'dm-serif-display-400.woff2',
        weight: '400',
      },
    ],
  },
  {
    family: 'Fraunces',
    fallback: 'serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'fraunces-wght.woff2',
        weight: '100 900',
      },
    ],
  },
  {
    family: 'JetBrains Mono',
    fallback: 'monospace',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'jetbrains-mono-wght.woff2',
        weight: '100 800',
      },
    ],
  },
  {
    family: 'IBM Plex Mono',
    fallback: 'monospace',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'ibm-plex-mono-400.woff2',
        weight: '400',
      },
      {
        file: 'ibm-plex-mono-700.woff2',
        weight: '700',
      },
    ],
  },
  {
    family: 'Roboto Mono',
    fallback: 'monospace',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'roboto-mono-wght.woff2',
        weight: '100 700',
      },
    ],
  },
  {
    family: 'Caveat',
    fallback: 'cursive',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'caveat-wght.woff2',
        weight: '400 700',
      },
    ],
  },
  {
    family: 'Bebas Neue',
    fallback: 'sans-serif',
    license: 'OFL-1.1',
    faces: [
      {
        file: 'bebas-neue-400.woff2',
        weight: '400',
      },
    ],
  },
];
