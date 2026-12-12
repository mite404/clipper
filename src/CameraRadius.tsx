import type { StepRange } from '@ui-sdk/core/number';
import { CAMERA_RADIUS_MAX, panelRadius, withCameraRadius, type Layout } from './stage';

/**
 * The camera's own corner radius, under the shared Corner radius. It shows the radius the camera
 * has now, its own or the shared one it follows; a value equal to the shared radius makes it
 * follow again. `drag` makes the label scrub, as the Inspector's other fields do.
 */
export function CameraRadius({
  layout,
  onLayout,
  drag,
}: {
  layout: Layout;
  onLayout: (layout: Layout) => void;
  drag: (
    value: number,
    range: StepRange,
    onScrub: (value: number) => void,
  ) => Record<string, unknown>;
}) {
  const value = panelRadius('camera', layout);
  const set = (radius: number) => onLayout(withCameraRadius(layout, radius));
  return (
    <label
      className="slider-label"
      {...drag(value, { min: 0, max: CAMERA_RADIUS_MAX, step: 1 }, set)}
    >
      Camera radius <output>{value}px</output>
      <input
        aria-label="Camera radius"
        type="range"
        min="0"
        max={CAMERA_RADIUS_MAX}
        value={value}
        onChange={(event) => set(Number(event.target.value))}
      />
    </label>
  );
}
