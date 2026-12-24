// Where the left edge of a line of text looks to be. A round, slanted or T-shaped letter reaches its
// edge at only a point or two, so in large type it looks indented beside small type at the same
// left. Lining up what the eye sees means hanging the larger line a few pixels further out.

/** One left-aligned text layer at rest, in stage pixels. */
export type LeftEdge = {
  layer: string;
  size: number;
  // The left of its text box, and of its first letter as the eye reads it.
  left: number;
  optical: number;
  // A layer to line others up with, never to move.
  fixed: boolean;
};

const SAMPLE = 200; // px the letter is drawn at to be measured
// How far into a letter, as a share of the type size, a gap at its edge still counts.
// ponytail: chosen by eye on round capitals in Inter. Raise it to hang large letters further out.
const DEPTH = 0.1;
// Lefts this close were meant to be one edge; further apart is an indent.
const SAME_EDGE = 8;
// A smaller correction cannot be seen.
const LEAST = 1;

const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
const insets = new Map<string, number>(); // font and letter → its inset

/** How far inside its text box a letter's left edge looks to be, as a share of the type size. */
export function opticalInset(
  face: { family: string; weight: string; style: string },
  letter: string,
) {
  const font = `${face.style} ${face.weight} ${SAMPLE}px ${face.family}`;
  const key = `${font}\n${letter}`;
  const known = insets.get(key);
  if (known !== undefined) return known;
  const [width, height] = [(pen.canvas.width = SAMPLE * 2), (pen.canvas.height = SAMPLE * 2)];
  pen.font = font; // sizing the canvas resets it
  pen.fillText(letter, SAMPLE / 2, SAMPLE * 1.4);
  const { data } = pen.getImageData(0, 0, width, height);
  const starts = Array.from({ length: height }, (_, y) => {
    for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3]! > 127) return x;
    return -1;
  }).filter((x) => x >= 0); // the first inked pixel of each row that has any
  const ink = Math.min(...starts);
  const mean =
    starts.reduce((sum, x) => sum + Math.min(x - ink, DEPTH * SAMPLE), 0) / starts.length;
  const inset = starts.length ? (ink - SAMPLE / 2 + mean) / SAMPLE : 0;
  insets.set(key, inset);
  return inset;
}

/**
 * How far to move each layer so that lines meant to share a left edge look as if they do. They meet
 * at a fixed layer if there is one, else at the smallest type, whose own edge is the truest.
 */
export function edgeShifts(edges: LeftEdge[]): Map<string, number> {
  const shifts = new Map<string, number>(); // layer → px, negative to the left
  let rest = [...edges].sort((a, b) => a.left - b.left);
  while (rest.length) {
    const from = rest[0]!.left;
    const column = rest.filter(({ left }) => left - from <= SAME_EDGE);
    rest = rest.slice(column.length);
    const [anchor] = [...column].sort(
      (a, b) => Number(b.fixed) - Number(a.fixed) || a.size - b.size,
    );
    for (const { layer, size, optical, fixed } of column) {
      const shift = anchor!.optical - optical;
      // Lines of one size, such as a list's, keep the edge they were given.
      if (!fixed && size !== anchor!.size && Math.abs(shift) >= LEAST) shifts.set(layer, shift);
    }
  }
  return shifts;
}
