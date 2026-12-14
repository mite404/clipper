// Slides: this project's Infographics scenes, listed in the media pool beside its footage. Each is
// one scene file's text, kept on this device.
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@ui-sdk/react/toast';
import {
  cleanScene,
  omitted,
  requireEditableScene,
  setSceneRate,
  unpackScene,
  type Layer,
} from './scene-stage';
import { convertEntrances } from './scene-keyframes';
import { restoreLayerIds } from './scene-source';
import { sceneRate, type SceneRate } from './scene';

export type Slide = { id: string; name: string; html: string };
type Deck = { slides: Slide[]; open: string | null; lastRate: SceneRate };

const STORE = 'clipper.slides';
const EMPTY: Deck = { slides: [], open: null, lastRate: '30' };
// The demo slides bundled beside the starter scene, as the media pool's demo clips are.
const DEMO = ['headline', 'statistic', 'product-card'];
const demoId = (name: string) => `demo-${name}`;

const isSlide = (value: unknown): value is Slide =>
  typeof value === 'object' &&
  value !== null &&
  (['id', 'name', 'html'] as const).every(
    (key) => typeof (value as Record<string, unknown>)[key] === 'string',
  );

const isDeck = (value: unknown): value is Deck =>
  typeof value === 'object' && value !== null && Array.isArray((value as Deck).slides);

// The deck this device kept: its slides that still read as slides, or an empty deck. A stale
// `open` is harmless, since the first slide stands in for it.
function stored() {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    if (isDeck(kept)) {
      let migrated = false;
      const slides = kept.slides.filter(isSlide).map((slide) => {
        const stamped = restoreLayerIds(slide.html);
        const html = omitted(stamped).length ? stamped : convertEntrances(stamped);
        migrated ||= html !== slide.html;
        return { ...slide, html };
      });
      return { deck: { ...kept, lastRate: sceneRate(kept.lastRate), slides }, migrated };
    }
  } catch {
    /* Leave unreadable storage untouched. */
  }
  return { deck: EMPTY, migrated: false };
}

// The bundled demo slides, read as a slide opened from a file is. A file that is absent or is not
// an editable scene is left out, so a build without them starts empty.
async function demoSlides(rate: SceneRate): Promise<Slide[]> {
  const settled = await Promise.allSettled(
    DEMO.map(async (name) => {
      const response = await fetch(`${import.meta.env.BASE_URL}scenes/demo/${name}.html`);
      if (!response.ok) throw new Error(response.statusText);
      const file = unpackScene(await response.text()); // → { html, rate, layers }
      requireEditableScene(file.html);
      const html = cleanScene(file.html, file.layers, file.rate ?? rate);
      return { id: demoId(name), name, html };
    }),
  );
  return settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
}

// The slides with the demo ones leading in their own order, ahead of any slide made on this
// device, which keeps its place after them.
function demoFirst(slides: Slide[]) {
  // → a demo slide's place in DEMO; a slide made on this device sorts after them all
  const rank = ({ id }: Slide) =>
    DEMO.findIndex((name) => demoId(name) === id) + 1 || DEMO.length + 1;
  return [...slides].sort((a, b) => rank(a) - rank(b)); // stable
}

// The deck with any of `demo` it lacks added. The slide on view stays on view: the open one
// when the deck still has it or the merge brings it, else the one standing in for it until now.
function withDemo(deck: Deck, demo: Slide[]): Deck {
  const fresh = demo.filter((slide) => !deck.slides.some((kept) => kept.id === slide.id));
  const slides = demoFirst([...deck.slides, ...fresh]);
  if (slides.every((slide, at) => slide === deck.slides[at])) return deck;
  const shown = deck.slides.find((slide) => slide.id === deck.open) ?? deck.slides[0];
  const open = slides.some((slide) => slide.id === deck.open) ? deck.open : (shown?.id ?? null);
  return { ...deck, slides, open };
}

/** The project's slides and the one open in Infographics, with the edits the pool and the mode make. */
export function useSlides() {
  const [initial] = useState(stored);
  const [deck, setDeck] = useState(initial.deck);
  const latest = useRef(initial.deck);
  // The bundled demo slides' sources. A demo slide still equal to its source is not user data: it
  // is read again on every load, so it never takes room from the deck in storage.
  const bundled = useRef(new Map<string, string>());
  // The slides removed in this session. A demo slide removed before the bundled files arrive must
  // stay out when they do; it returns on the next load.
  const removed = useRef(new Set<string>());
  // Writes can arrive from a previous editor mount or before React renders the last change.
  const update = useCallback((change: (current: Deck) => Deck) => {
    latest.current = change(latest.current);
    setDeck(latest.current);
  }, []);

  useEffect(() => {
    if (deck === initial.deck && !initial.migrated) return;
    // ponytail: localStorage holds about 5 MB. Move slides to IndexedDB, or into the project file,
    // when a deck outgrows it.
    try {
      const slides = deck.slides.filter((slide) => bundled.current.get(slide.id) !== slide.html);
      localStorage.setItem(STORE, JSON.stringify({ ...deck, slides }));
    } catch {
      toast.error('The slides no longer fit in this browser. Download the ones you need.', {
        duration: Infinity,
      });
    }
  }, [deck, initial]);

  // A removed demo slide returns on the next load, as a removed demo clip does.
  useEffect(() => {
    void demoSlides(initial.deck.lastRate).then((demo) => {
      for (const slide of demo) bundled.current.set(slide.id, slide.html);
      update((d) =>
        withDemo(
          d,
          demo.filter((slide) => !removed.current.has(slide.id)),
        ),
      );
    });
  }, [initial, update]);

  const add = useCallback(
    (name: string, html: string, rate = deck.lastRate, layers: Layer[] = []) => {
      const slide = { id: crypto.randomUUID(), name, html: cleanScene(html, layers, rate) };
      update((d) => ({ ...d, slides: [...d.slides, slide], open: slide.id }));
    },
    [deck.lastRate, update],
  );
  const open = useCallback((id: string) => update((d) => ({ ...d, open: id })), [update]);
  const edit = useCallback(
    (id: string, change: (html: string) => string, expectedHtml?: string) => {
      try {
        const slide = latest.current.slides.find((s) => s.id === id);
        if (expectedHtml !== undefined && slide?.html !== expectedHtml)
          throw new Error('The slide changed. Send the request again.');
        if (!slide) return false;
        const html = change(slide.html);
        requireEditableScene(html);
        update((d) => ({
          ...d,
          slides: d.slides.map((s) => (s === slide ? { ...s, html } : s)),
        }));
        return true;
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'The slide was not changed.');
        return false;
      }
    },
    [update],
  );
  const remove = useCallback(
    (slide: Slide) => {
      removed.current.add(slide.id);
      update((d) => ({
        ...d,
        slides: d.slides.filter((s) => s.id !== slide.id),
        open: d.open === slide.id ? null : d.open,
      }));
      toast(`Removed slide ${slide.name}.`, {
        action: {
          label: 'Undo',
          onAction: () => {
            removed.current.delete(slide.id);
            update((d) =>
              d.slides.some((s) => s.id === slide.id)
                ? d
                : { ...d, slides: demoFirst([...d.slides, slide]) },
            );
          },
        },
      });
    },
    [update],
  );

  return {
    slides: deck.slides,
    lastRate: deck.lastRate,
    setRate: (rate: SceneRate, slide?: Slide) => {
      if (slide && !edit(slide.id, (html) => setSceneRate(html, rate))) return;
      update((d) => ({ ...d, lastRate: rate }));
    },
    /** The slide Infographics shows: the one last opened, else the first. */
    current: deck.slides.find((slide) => slide.id === deck.open) ?? deck.slides[0],
    add,
    open,
    edit,
    remove,
  };
}

export type Slides = ReturnType<typeof useSlides>;
