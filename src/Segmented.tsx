import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import './publish-dialog.css';

/** A ui-sdk segmented control in Clipper's look: one value from a short row. */
export function Segmented<T extends string>({
  label,
  value,
  onValueChange,
  items,
}: {
  label: string;
  value: T;
  onValueChange: (value: T) => void;
  items: { value: T; label: string; disabled?: boolean }[];
}) {
  return (
    <SegmentedControl
      className="pd-seg"
      aria-label={label}
      value={value}
      onValueChange={(next) => next !== null && onValueChange(next)}
    >
      <SegmentedControlIndicator className="pd-seg-indicator" />
      {items.map((item) => (
        <SegmentedControlItem
          key={item.value}
          className="pd-seg-item"
          value={item.value}
          disabled={item.disabled}
        >
          {item.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}
