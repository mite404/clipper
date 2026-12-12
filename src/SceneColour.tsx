import { useEffect, useState, type RefObject } from 'react';
import { formatColor, parseColor } from '@ui-sdk/core/color';
import { Button } from '@ui-sdk/react/button';
import {
  ColorPicker,
  ColorPickerArea,
  ColorPickerAreaThumb,
  ColorPickerInput,
  ColorPickerSlider,
  ColorPickerSliderThumb,
  ColorPickerSwatch,
  ColorPickerSwatches,
  ColorPickerSwatchItem,
} from '@ui-sdk/react/color-picker';
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@ui-sdk/react/popover';
import { SlidersHorizontal, X } from 'lucide-react';
import { graphicBehavior, SCENE_CONTROLS } from './agent';

const recentKey = 'clipper.recentColours';
const readRecent = () =>
  (localStorage.getItem(recentKey) ?? '')
    .split(' ')
    .filter((c) => /^#[\da-f]{6}([\da-f]{2})?$/i.test(c))
    .slice(0, 4);

function collectSvgPaints(el: Element, s: CSSStyleDeclaration, paints: Set<string>) {
  if (el instanceof SVGGeometryElement || el instanceof SVGTextContentElement) {
    paints.add(s.fill);
    paints.add(s.stroke);
  }
  if (el instanceof SVGStopElement) paints.add(s.stopColor);
}

function collectPaints(el: Element, paints: Set<string>) {
  const s = getComputedStyle(el);
  if (s.display === 'none' || s.visibility === 'hidden') return;
  paints.add(s.backgroundColor);
  if ([...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))
    paints.add(s.color);
  for (const side of ['top', 'right', 'bottom', 'left'])
    if (parseFloat(s.getPropertyValue(`border-${side}-width`)))
      paints.add(s.getPropertyValue(`border-${side}-color`));
  collectSvgPaints(el, s, paints);
  for (const paint of `${s.backgroundImage} ${s.boxShadow} ${s.textShadow}`.match(
    /(?:rgba?|color|oklch|oklab|lab|lch)\([^()]*\)/gi,
  ) ?? [])
    paints.add(paint);
}

// Read paints from the mounted composition so inherited styles, variables and SVG resolve.
function sceneColours(root: ShadowRoot | null | undefined) {
  const paints = new Set<string>();
  root?.querySelectorAll('.scene, .scene *').forEach((el) => collectPaints(el, paints));
  return [
    ...new Set(
      [...paints].flatMap((p) => {
        const c = parseColor(p);
        return c?.alpha ? [formatColor(c, 'hex')] : [];
      }),
    ),
  ];
}

function Swatches({ label, colours }: { label: string; colours: string[] }) {
  return (
    <div className="ig-swatches">
      <strong>{label}</strong>
      {colours.length ? (
        <ColorPickerSwatches aria-label={label}>
          {colours.map((c) => (
            <ColorPickerSwatchItem key={c} value={c} aria-label={c} title={c} />
          ))}
        </ColorPickerSwatches>
      ) : (
        <small>No colours yet</small>
      )}
    </div>
  );
}

/** A single click opens saved swatches; a double click opens the channel controls. */
export function SceneColour({
  value,
  onChange,
  host,
  html,
}: {
  value: string;
  onChange: (v: string) => void;
  host: RefObject<HTMLDivElement | null>;
  html: string;
}) {
  const [mode, setMode] = useState<'closed' | 'quick' | 'full'>('closed');
  const [recent, setRecent] = useState(readRecent);
  const [canvas, setCanvas] = useState<string[]>([]);
  useEffect(() => {
    if (mode === 'closed') return;
    const raf = requestAnimationFrame(() => setCanvas(sceneColours(host.current?.shadowRoot)));
    return () => cancelAnimationFrame(raf);
  }, [host, html, mode]);
  const remember = (c: string) => {
    const next = [c, ...readRecent().filter((other) => other !== c)].slice(0, 4);
    localStorage.setItem(recentKey, next.join(' '));
    setRecent(next);
  };
  return (
    <ColorPicker
      className="ig-colour"
      aria-label={SCENE_CONTROLS.colour}
      value={value}
      format="hex"
      onValueChange={(c, details) => {
        onChange(c);
        if (details.source === 'agent') remember(c);
      }}
      onValueCommit={remember}
    >
      <span className="ig-param-label">colour</span>
      <Popover open={mode !== 'closed'} onOpenChange={(open) => setMode(open ? 'quick' : 'closed')}>
        <PopoverTrigger
          className="ig-param-field"
          aria-label={SCENE_CONTROLS.swatches}
          aria-description={graphicBehavior.get(SCENE_CONTROLS.swatches)}
          onDoubleClick={() => setMode('full')}
        >
          <ColorPickerSwatch />
          {value.toUpperCase()}
        </PopoverTrigger>
        <PopoverContent
          className="ig-palette"
          side="left"
          align="start"
          sideOffset={10}
          collisionPadding={10}
        >
          <header>
            <PopoverTitle>{mode === 'full' ? 'Custom colour' : 'Colour swatches'}</PopoverTitle>
            {mode !== 'full' && (
              <Button
                aria-label={SCENE_CONTROLS.fullPalette}
                title="Full palette"
                onClick={() => setMode('full')}
              >
                <SlidersHorizontal size={14} />
              </Button>
            )}
            <PopoverClose aria-label="Close palette">
              <X size={15} />
            </PopoverClose>
          </header>
          {mode === 'full' && (
            <div className="ig-colour-tools">
              <ColorPickerArea>
                <ColorPickerAreaThumb />
              </ColorPickerArea>
              {(['hue', 'alpha'] as const).map((channel) => (
                <ColorPickerSlider key={channel} channel={channel}>
                  <ColorPickerSliderThumb
                    aria-label={channel === 'hue' ? 'Hue' : 'Colour opacity'}
                  />
                </ColorPickerSlider>
              ))}
              <label>
                Hex
                <ColorPickerInput aria-label="Hex" />
              </label>
            </div>
          )}
          <Swatches label="Recent colours" colours={recent} />
          <Swatches label="On this canvas" colours={canvas} />
        </PopoverContent>
      </Popover>
    </ColorPicker>
  );
}
