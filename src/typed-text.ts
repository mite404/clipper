import { typingLane, typingRanges } from './typing-ranges';

const splitter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const segments = (text: string) => Array.from(splitter.segment(text), (part) => part.segment);
const lineBreak = (glyph: string) => /^[\r\n]+$/.test(glyph);

/** Counts typing beats, including spaces but excluding line breaks. */
export const characterCount = (text: string) =>
  segments(text).filter((glyph) => !lineBreak(glyph)).length;

/** The integer count drawn at this selector percentage. */
export const visibleCount = (count: number, percent: number) =>
  Math.floor((count * percent) / 100 + 1e-9);

/** Average number of newly shown (or removed) characters per second between two keys. */
export const typingRate = (beats: number, frames: number, fps: number) => (beats * fps) / frames;

/** Retimes the second key without leaving its clip or crossing the following key. */
export const typingEnd = (beats: number, rate: number, fps: number, start: number, last: number) =>
  Math.min(last, start + Math.max(1, Math.round((beats * fps) / rate)));

const registration =
  '@property --clipper-typed {syntax:"<number>"; inherits:true; initial-value:100;}';

/** Animatable custom properties must register in the document, outside the preview shadow root. */
export function registerTypeProperty() {
  if (document.head.querySelector('[data-type-registration]')) return;
  const style = document.createElement('style');
  style.dataset.typeRegistration = '';
  style.textContent = registration;
  document.head.append(style);
}

/** Expand only at render time. The inspector always edits the original, unsplit string. */
export function renderTypedText(doc: Document) {
  const typed = doc.querySelectorAll<HTMLElement>(
    ':is([data-type-points]:not([data-type-points=""]),[data-typing-ranges]) > [data-layer-id]',
  );
  if (!typed.length) return;
  const style = doc.createElement('style');
  style.dataset.typeRender = '';
  style.textContent = registration;
  doc.head.append(style);
  for (const layer of typed) renderLayer(layer);
}

function renderLayer(layer: HTMLElement) {
  const doc = layer.ownerDocument;
  const text = layer.textContent;
  const ranges = typingRanges(layer.parentElement, characterCount(text));
  let index = 0;
  const children = doc.createDocumentFragment();
  let parent: DocumentFragment | HTMLSpanElement = children;
  let previous: number | undefined;
  for (const glyph of segments(text)) {
    if (lineBreak(glyph)) {
      parent.append(glyph);
      continue;
    }
    const range = ranges.find((r) => r.from <= index && index < r.to);
    if (range?.id !== previous) {
      parent = children;
      previous = range?.id;
      if (range?.id) {
        parent = doc.createElement('span');
        parent.dataset.typingGroup = typingLane(range.id);
        parent.style.cssText = 'display:contents;--clipper-typed:100';
        children.append(parent);
      }
    }
    const span = doc.createElement('span');
    span.dataset.glyph = '';
    span.textContent = glyph;
    if (range)
      // Chromium serializes animated percentages to six significant digits. Compare at that
      // precision so 33.3333% of six characters includes the second character on its frame.
      span.style.opacity = `calc(1 + min(0, sign(var(--clipper-typed) - ${Number((((index - range.from + 1) * 100) / (range.to - range.from)).toPrecision(6))})))`;
    parent.append(span);
    index++;
  }
  layer.replaceChildren(children);
}
