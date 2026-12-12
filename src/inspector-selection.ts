import { isVoice, type TrackDef } from './timeline-model';

/** What the Inspector is showing the properties of. `source` is the library pick, or nothing. */
export type Selection =
  | 'screen'
  | 'camera'
  | 'background'
  | 'voice'
  | 'music'
  | 'zoom'
  | 'chapter'
  | 'caption'
  | 'source';

/** The Inspector's blocks that belong to some selections and not others. */
export type Block =
  | 'cursor'
  | 'composition'
  | 'screenFraming'
  | 'cameraFraming'
  | 'masks'
  | 'addZoom'
  | 'zoomEditor'
  | 'background'
  | 'cuts'
  | 'chapters';

// Composition, stage and backdrop stay with the screen and camera clips and with nothing selected;
// the crop, mask and camera rows follow the selected track's role. `background` is the Background
// clip's own image control; the others carry it inside the composition.
const SHOWS: Record<Selection, Block[]> = {
  screen: ['cursor', 'composition', 'screenFraming', 'masks', 'addZoom'],
  camera: ['composition', 'cameraFraming'],
  background: ['background'],
  voice: ['cuts'],
  music: [],
  zoom: ['zoomEditor'],
  chapter: ['chapters'],
  caption: [],
  source: [
    'cursor',
    'composition',
    'screenFraming',
    'cameraFraming',
    'masks',
    'addZoom',
    'cuts',
    'chapters',
  ],
};

/** Whether the Inspector shows `block` for this selection. */
export const shows = (selection: Selection, block: Block): boolean =>
  SHOWS[selection].includes(block);

const trackSelection = (track: TrackDef): Selection =>
  track.kind === 'visual' ? track.role : isVoice(track) ? 'voice' : 'music';

/**
 * What is selected, told by the clip track's role or kind and never by its ID, so a renamed or
 * added track behaves like a default one.
 * @param found.track The selected clip's track, when a clip is selected.
 */
export function selectionOf(found: {
  track?: TrackDef;
  zoom: boolean;
  chapter: boolean;
  caption: boolean;
}): Selection {
  if (found.track) return trackSelection(found.track);
  return (['zoom', 'chapter', 'caption'] as const).find((kind) => found[kind]) ?? 'source';
}
