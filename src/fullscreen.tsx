// Composition-only fullscreen, shared by Video and Graphics: the Fit button, the F key and Esc.
import { useCallback, useEffect, useState, type RefObject } from 'react';
import { Maximize2 } from 'lucide-react';

// Where a typed F belongs to the field or the open list, not to the stage.
const TYPING =
  'textarea, select, input:not([type="range"], [type="checkbox"], [type="radio"], [type="button"], [type="file"]), [role="textbox"], [role="combobox"], [role="dialog"], dialog, [role="menu"], [data-slot="select-content"], [data-slot="select-trigger"]';

const isPlainF = (event: KeyboardEvent) =>
  event.key.toLowerCase() === 'f' &&
  !event.shiftKey &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.altKey &&
  !event.repeat &&
  !event.isComposing &&
  !event.defaultPrevented;

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || !!target.closest(TYPING));

/**
 * Whether `stage` is the fullscreen element, and the toggle for it. F toggles it from anywhere
 * but a text field; Esc exits, which a browser without its own Esc handling (headless, embedded)
 * leaves to the page. `enabled` is false while the stage is hidden behind another mode.
 */
export function useFullscreen(stage: RefObject<HTMLElement | null>, enabled = true) {
  const [active, setActive] = useState(false);
  const toggle = useCallback(() => {
    const target = stage.current;
    if (!target) return;
    if (document.fullscreenElement === target) void document.exitFullscreen();
    else void target.requestFullscreen();
  }, [stage]);
  useEffect(() => {
    // A stage that is not mounted (another mode) is never the fullscreen element.
    const sync = () => setActive(!!stage.current && document.fullscreenElement === stage.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [stage]);
  useEffect(() => {
    if (!enabled) return;
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && stage.current && document.fullscreenElement === stage.current)
        void document.exitFullscreen().catch(() => {});
      else if (isPlainF(event) && !typing(event.target)) {
        event.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [enabled, stage, toggle]);
  return { active, toggle };
}

/** The Fit button; a static caption where the browser has no Fullscreen API. */
export function FitButton({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  return typeof document.documentElement.requestFullscreen === 'function' ? (
    <button
      type="button"
      className="fit-fullscreen"
      title="Play the composition fullscreen (F; Esc exits)"
      aria-keyshortcuts="F"
      aria-pressed={active}
      onClick={onToggle}
    >
      Fit <Maximize2 size={12} />
    </button>
  ) : (
    <span className="fit-fullscreen">
      Fit <Maximize2 size={12} />
    </span>
  );
}

/** Shown on entry; it starts fading after two seconds (see `.esc-pill`). */
export function FullscreenHint() {
  return <span className="esc-pill">Exit fullscreen - Esc</span>;
}

/** The stage's fullscreen chrome: the Fit button, or the exit hint while fullscreen. */
export function FullscreenControl({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  return active ? <FullscreenHint /> : <FitButton active={active} onToggle={onToggle} />;
}
