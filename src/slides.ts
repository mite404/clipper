// Slides: this project's Infographics scenes, listed in the media pool beside its footage. Each is
// one scene file's text, kept on this device.
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@ui-sdk/react/toast';
import { cleanScene, requireEditableScene, setSceneRate, type Layer } from './scene-stage';
import { restoreLayerIds } from './scene-source';
import { sceneRate, type SceneRate } from './scene';

export type Slide = { id: string; name: string; html: string };
type Deck = { slides: Slide[]; open: string | null; lastRate: SceneRate };

const STORE = 'clipper.slides';
const EMPTY: Deck = { slides: [], open: null, lastRate: '30' };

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
        const html = restoreLayerIds(slide.html);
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

/** The project's slides and the one open in Infographics, with the edits the pool and the mode make. */
export function useSlides() {
  const [initial] = useState(stored);
  const [deck, setDeck] = useState(initial.deck);
  const latest = useRef(initial.deck);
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
      localStorage.setItem(STORE, JSON.stringify(deck));
    } catch {
      toast.error('The slides no longer fit in this browser. Download the ones you need.', {
        duration: Infinity,
      });
    }
  }, [deck, initial]);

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
      update((d) => ({
        ...d,
        slides: d.slides.filter((s) => s.id !== slide.id),
        open: d.open === slide.id ? null : d.open,
      }));
      toast(`Removed slide ${slide.name}.`, {
        action: {
          label: 'Undo',
          onAction: () => update((d) => ({ ...d, slides: [...d.slides, slide] })),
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
