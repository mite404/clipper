// The fonts an Infographics scene may use. Clipper serves every face itself from public/fonts/scene
// (git-ignored, filled by npm run fetch:scene-fonts) and never asks Google for a font at runtime.
// Each face is a Fontsource file at a pinned version, checked against its SHA-256. Types only, no
// other TypeScript syntax: scripts/fetch-scene-fonts.mjs imports this file in Node as it is.

/** One downloadable face of a scene font: a latin-subset woff2. */
export type SceneFace = { file: string; weight: string; url: string; sha256: string };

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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/inter:vf@5.3.1/latin-wght-normal.woff2',
        sha256: '3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/roboto:vf@5.3.1/latin-wght-normal.woff2',
        sha256: '1404ca348bd75ef836f4dd8b6f2cc719458642d1237c368296b2fc652dca47dc',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/open-sans:vf@5.3.1/latin-wght-normal.woff2',
        sha256: 'd8e4fe0452aa2076429a9bb5d8757d00a994dd95986cf950e9a1a371b9a072a0',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/lato@5.3.1/latin-400-normal.woff2',
        sha256: '918b7dc3e2e2d015c16ce08b57bcb64d2253bafc1707658f361e72865498e537',
      },
      {
        file: 'lato-700.woff2',
        weight: '700',
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/lato@5.3.1/latin-700-normal.woff2',
        sha256: 'c447dd7677b419db7b21dbdfc6277c7816a913ffda76fd2e52702df538de0e49',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/montserrat:vf@5.3.1/latin-wght-normal.woff2',
        sha256: '06b16db7a969135d48d38c49183be7fb88d4452e2a3011957c7851941f4e4879',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/poppins@5.3.1/latin-400-normal.woff2',
        sha256: '7d93459d86585bfcdbb7e0376056226adb25821ee54b96236fe2123e9560929f',
      },
      {
        file: 'poppins-700.woff2',
        weight: '700',
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/poppins@5.3.1/latin-700-normal.woff2',
        sha256: '9338e65fc077355c7a87ae0d64cc101e23b9bf8ad78ae65f0f319c857311b526',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/nunito:vf@5.3.1/latin-wght-normal.woff2',
        sha256: 'ba344451eab25b217a165363b1982048a5e5830a0daf36577973955a04cac793',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/work-sans:vf@5.3.1/latin-wght-normal.woff2',
        sha256: '1dd49afc07fb2231b2ff686cbf007725fb2742271bb1f28ebd98f22a0d817343',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/dm-sans:vf@5.3.1/latin-wght-normal.woff2',
        sha256: '9fea608a947e67020c33cad9a6fe3d60c54119dfb8cff87768a8117a15ed7543',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/manrope:vf@5.3.2/latin-wght-normal.woff2',
        sha256: '8c2def024c1bf31aacf3624ae3c4d701269b4ec3dc765c04830839f0d36b2d9e',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/source-sans-3:vf@5.3.2/latin-wght-normal.woff2',
        sha256: '19143dca075972bc84e3fd9eab7416dd40cc565dccb2435a044bdfabe060c7d5',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/space-grotesk:vf@5.3.1/latin-wght-normal.woff2',
        sha256: '0640890476fc1198ab4de571fb658de443c4d85b66466ec09534a8737ab1ce9d',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/ibm-plex-sans:vf@5.3.1/latin-wght-normal.woff2',
        sha256: 'e2291e842cf5af167122a22881a740c7f2dda7716f1e8cd76680264f4a859470',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/oswald:vf@5.3.1/latin-wght-normal.woff2',
        sha256: 'bd73278ee0c50041b91b4c03d1229e35b501637f46b6409e7da2d3a758446ea5',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/playfair-display:vf@5.3.1/latin-wght-normal.woff2',
        sha256: 'e0c764a8e9e1cce92163c55bac4b2ad6cd4cf8c696ce2289ab5c41565e65b7e2',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/merriweather:vf@5.3.1/latin-wght-normal.woff2',
        sha256: '4fbe8dd9c23b1fd62a988bb8a69b8e692d810f773d9ef6ebca2ba2760c7b11ee',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/lora:vf@5.3.1/latin-wght-normal.woff2',
        sha256: 'ddb8c66035104e233fc024669183aad3738b6daa16deee2ebb1241bd0f98ace1',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/source-serif-4:vf@5.3.2/latin-wght-normal.woff2',
        sha256: '382475f38242c52d42a3e5ff8dc69b5d73f10d0d21e4550b5fe232984688779a',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/dm-serif-display@5.3.1/latin-400-normal.woff2',
        sha256: 'fdf61e20fd2c0108e0ea28da4daca0035205b4b7fc031a3974b865b704de160a',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/fraunces:vf@5.3.1/latin-wght-normal.woff2',
        sha256: '7f9d191d999336d3b9790afa72e1358e50a13b06d4f289341e92a311967a80f9',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/jetbrains-mono:vf@5.3.1/latin-wght-normal.woff2',
        sha256: '18be452724bfdc236c074ca94a249a7f41a86752c7d04ab258ce9ed5651f6a7e',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/ibm-plex-mono@5.3.2/latin-400-normal.woff2',
        sha256: '7ced53420784c93cecccb7c27237594f0e41e5a7990581565f0aef8eda9e9d2f',
      },
      {
        file: 'ibm-plex-mono-700.woff2',
        weight: '700',
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/ibm-plex-mono@5.3.2/latin-700-normal.woff2',
        sha256: '6409ea2f83985da94a62b576ba4faa8753e3a512e79a6d072acddb8e425e5ba5',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/roboto-mono:vf@5.3.1/latin-wght-normal.woff2',
        sha256: 'b81cd55177300649be8f95b3b747d721ce607e8ed2856e25bd0c630cfd631faf',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/caveat:vf@5.3.1/latin-wght-normal.woff2',
        sha256: '891951df5e8b5b0f0bc760d31375405e795c666b5add70437de12d4a6482b33f',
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
        url: 'https://cdn.jsdelivr.net/fontsource/fonts/bebas-neue@5.3.1/latin-400-normal.woff2',
        sha256: 'a7c90c89240c134f7fdd33d40c000ec90b79d675ea53e8cc5a6d423c073de412',
      },
    ],
  },
];
