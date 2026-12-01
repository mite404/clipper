import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { Textarea } from '@ui-sdk/react/textarea';
import {
  POSTER_BUDGET,
  encodeLink,
  estimateCost,
  formatUsd,
  intentUrl,
  toXeetPost,
  type SharedPost,
} from './post-preview';
import { encodePoster, measurePost, renderPost, type Measure, type Poster } from './xeet';
import './publish-dialog.css';

type Attachment = 'video' | 'frame' | 'none';
type Theme = 'light' | 'dark';

export type PublishDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Identity drawn on the preview. Nothing is sent to X with it. */
  author: { name: string; handle: string };
  /** Timeline length in frames, its frame rate, and the playhead: the poster's first frame. */
  frames: number;
  fps: number;
  playhead: number;
  /** One timeline frame as an image, through the same path as Copy frame. */
  renderFrame: (frame: number) => Promise<Blob>;
  /** Address of the static post page the preview link opens. */
  pageUrl: string;
  initialText?: string;
  /** Opens the X composer, as `window.open(url, '_blank', 'noopener')` does. */
  onOpenComposer: (url: string) => void;
  /** Puts the preview link on the clipboard, as `navigator.clipboard.writeText` does. */
  onCopyLink: (link: string) => Promise<void>;
};

const time = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, '0')}`;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function Segmented<T extends string>({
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

const ringColor = (left: number) => (left < 0 ? '#f08a8a' : left <= 20 ? '#e8c46c' : '#b2a0ed');
const UNMEASURED: Measure = { weighted: 0, limit: 280, link: false };

/** Remaining weight as a ring that fills toward X's limit. */
function Counter({ measure }: { measure: Measure | null }) {
  const { weighted, limit } = measure ?? UNMEASURED;
  const left = limit - weighted;
  return (
    <div className="pd-counter" data-over={left < 0 || undefined}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="7" fill="none" stroke="#ffffff1c" strokeWidth="2" />
        <circle
          cx="9"
          cy="9"
          r="7"
          fill="none"
          stroke={ringColor(left)}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="44"
          strokeDashoffset={44 - 44 * Math.min(1, weighted / limit)}
          transform="rotate(-90 9 9)"
        />
      </svg>
      <span aria-label="Characters left">{measure ? left : ''}</span>
    </div>
  );
}

// Something that resolves later: its value, or its failure, or nothing yet.
type Pending<T> = { value?: T; error?: string };

// `load()` re-run whenever one of `deps` changes; a stale result never lands.
function useLater<T>(deps: unknown[], load: () => Promise<T>): Pending<T> {
  const [state, setState] = useState<Pending<T>>({});
  useEffect(() => {
    let live = true;
    load().then(
      (value) => live && setState({ value }),
      (error: unknown) => live && setState({ error: message(error) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` name everything load reads
  }, deps);
  return state;
}

/** The post as xeet draws it, redrawn on every change; the last image stays until the next lands. */
function PostPreview({ post, theme }: { post: SharedPost; theme: Theme }) {
  const xeetPost = useMemo(() => toXeetPost(post), [post]);
  const shot = useLater([xeetPost, theme], () => renderPost(xeetPost, theme));
  const url = useMemo(
    () => shot.value && URL.createObjectURL(new Blob([shot.value.png], { type: 'image/png' })),
    [shot.value],
  );
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  if (shot.error)
    return (
      <p className="pd-note" data-tone="error" role="alert">
        Preview failed: {shot.error}
      </p>
    );
  if (!shot.value || !url) return <p className="pd-rendering">Drawing the post…</p>;
  return (
    <img
      className="pd-shot"
      src={url}
      width={shot.value.width}
      height={shot.value.height}
      alt="The post as X will draw it"
      data-png-bytes={shot.value.png.length}
    />
  );
}

function PostField({
  text,
  onChange,
  measure,
}: {
  text: string;
  onChange: (text: string) => void;
  measure: Measure | null;
}) {
  const over = measure && measure.weighted > measure.limit;
  return (
    <Field className="pd-field">
      <FieldLabel className="pd-label">Post</FieldLabel>
      <div className="pd-composer">
        <Textarea
          value={text}
          onValueChange={onChange}
          rows={5}
          autoResize
          placeholder="What is happening?!"
        />
        <Counter measure={measure} />
      </div>
      {over ? (
        <p className="pd-note" data-tone="error" role="alert">
          {measure.weighted - measure.limit} over the {measure.limit} limit. Links count as 23,
          emoji as 2.
        </p>
      ) : null}
    </Field>
  );
}

function PosterField({
  frame,
  onFrameChange,
  frames,
  fps,
  alt,
  onAltChange,
  poster,
}: {
  frame: number;
  onFrameChange: (frame: number) => void;
  frames: number;
  fps: number;
  alt: string;
  onAltChange: (alt: string) => void;
  poster: Pending<Poster>;
}) {
  return (
    <>
      <Field className="pd-field">
        <FieldLabel className="pd-label">Poster frame {time(frame / fps)}</FieldLabel>
        <input
          type="range"
          className="pd-frame"
          min={0}
          max={Math.max(0, frames - 1)}
          value={frame}
          onChange={(event) => onFrameChange(Number(event.target.value))}
        />
      </Field>
      {poster.error ? (
        <p className="pd-note" data-tone="error" role="alert">
          The poster frame failed: {poster.error}
        </p>
      ) : null}
      <Field>
        <FieldLabel className="pd-visually-hidden">Alt text</FieldLabel>
        <Input
          className="pd-alt-input"
          value={alt}
          onValueChange={onAltChange}
          placeholder="Alt text for screen readers (optional)"
        />
      </Field>
      <p className="pd-note" data-tone="info">
        X's composer and the preview link carry text and this still only. Export the video, then
        attach it in X.
      </p>
    </>
  );
}

function CostSummary({ measure, altText }: { measure: Measure | null; altText: boolean }) {
  const cost = estimateCost({ link: measure?.link ?? false, altText });
  return (
    <dl className="pd-cost" aria-label="Estimated API cost">
      <dt>If posted through the X API</dt>
      <dd>{formatUsd(cost.total)}</dd>
      <dd className="pd-cost-lines">
        {cost.lines.map((line) => `${line.label} ${formatUsd(line.usd)}`).join(' · ')}. Opening X's
        composer costs nothing; media upload calls are not priced by X.
      </dd>
    </dl>
  );
}

function Actions({
  text,
  blocked,
  link,
  onOpenComposer,
  onCopyLink,
}: {
  text: string;
  blocked: boolean;
  link: string | null;
  onOpenComposer: (url: string) => void;
  onCopyLink: (link: string) => Promise<void>;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = () =>
    link &&
    onCopyLink(link).then(
      () => setCopied(`Preview link copied (${link.length.toLocaleString('en')} characters).`),
      (error: unknown) => setCopied(`Copy failed: ${message(error)}`),
    );
  return (
    <>
      <div className="pd-actions">
        <DialogClose className="pd-text-button">Close</DialogClose>
        <button
          type="button"
          className="pd-text-button"
          disabled={blocked || !link}
          onClick={() => void copy()}
        >
          Copy preview link
        </button>
        <button
          type="button"
          className="pd-primary"
          disabled={blocked}
          onClick={() => onOpenComposer(intentUrl(text))}
        >
          Open in X
        </button>
      </div>
      <p className="pd-foot" role="status">
        {copied}
      </p>
    </>
  );
}

type Extra = { alt: string; seconds: number };

// The poster as the post's media: a video with its length, or a still.
function posterMedia(video: boolean, { bytes, width, height }: Poster, extra: Extra) {
  return {
    kind: video ? ('video' as const) : ('image' as const),
    width,
    height,
    duration: video ? extra.seconds : undefined,
    alt: extra.alt.trim() || undefined,
    poster: bytes,
  };
}

// The post the dialog shows and the link carries, from the form's state.
function sharedPost(
  text: string,
  author: SharedPost['author'],
  attachment: Attachment,
  poster: Poster | undefined,
  extra: Extra,
): SharedPost {
  if (attachment === 'none' || !poster) return { text, author };
  return { text, author, media: posterMedia(attachment === 'video', poster, extra) };
}

const blockedBy = (measure: Measure | null, text: string) =>
  !measure || measure.weighted > measure.limit || text.trim() === '';

// The form's state and what follows from it: X's count, the poster and the post.
function useDraft({
  author,
  frames,
  fps,
  playhead,
  renderFrame,
  initialText = '',
}: Pick<
  PublishDialogProps,
  'author' | 'frames' | 'fps' | 'playhead' | 'renderFrame' | 'initialText'
>) {
  const [text, setText] = useState(initialText);
  const [attachment, setAttachment] = useState<Attachment>('video');
  const [frame, setFrame] = useState(playhead);
  const [alt, setAlt] = useState('');
  const measure = useLater([text], () => measurePost(text)).value ?? null;
  const poster = useLater([frame, renderFrame], async () =>
    encodePoster(await renderFrame(frame), POSTER_BUDGET),
  );
  const { name, handle } = author;
  const seconds = frames / fps;
  const post = useMemo(
    () => sharedPost(text, { name, handle }, attachment, poster.value, { alt, seconds }),
    [text, name, handle, attachment, poster.value, alt, seconds],
  );
  const form = { text, setText, attachment, setAttachment, frame, setFrame, alt, setAlt };
  return { ...form, measure, poster, post, waiting: attachment !== 'none' && !poster.value };
}

function PreviewPanel({ waiting, post }: { waiting: boolean; post: SharedPost }) {
  const [theme, setTheme] = useState<Theme>('light');
  return (
    <aside className="pd-surface pd-preview" aria-label="Preview tweet">
      <div className="pd-preview-head">
        <h3>Preview tweet</h3>
        <Segmented
          label="Preview theme"
          value={theme}
          onValueChange={setTheme}
          items={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
      </div>
      <div className="pd-stage">
        {waiting ? (
          <p className="pd-rendering">Drawing the poster…</p>
        ) : (
          <PostPreview post={post} theme={theme} />
        )}
      </div>
      <p className="pd-foot">
        Drawn by xeet from X's own layout rules. Counts, time and link card text are placeholders.
      </p>
    </aside>
  );
}

/**
 * Publish dialog with a live "Preview tweet" panel beside it. The preview redraws the post, its
 * weight and its poster on every change. Nothing is uploaded: Open in X opens X's composer with
 * the text, and Copy preview link puts the whole post, poster included, in a link's `#` fragment.
 */
export function PublishDialog({
  open,
  onOpenChange,
  pageUrl,
  onOpenComposer,
  onCopyLink,
  ...source
}: PublishDialogProps) {
  const draft = useDraft(source);
  const { text, attachment, measure, post, waiting } = draft;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop className="pd-backdrop" />
      <DialogContent className="pd-root" initialFocus="[data-slot=textarea]">
        <section className="pd-surface pd-form">
          <DialogTitle>Share your cut.</DialogTitle>
          <DialogDescription>
            Write the post, then check it on the right exactly as X will draw it.
          </DialogDescription>
          <PostField text={text} onChange={draft.setText} measure={measure} />
          <div className="pd-field">
            <span className="pd-label">Attachment</span>
            <Segmented
              label="Attachment"
              value={attachment}
              onValueChange={draft.setAttachment}
              items={[
                { value: 'video', label: 'Video' },
                { value: 'frame', label: 'Still frame' },
                { value: 'none', label: 'None' },
              ]}
            />
          </div>
          {attachment !== 'none' && (
            <PosterField
              frame={draft.frame}
              onFrameChange={draft.setFrame}
              frames={source.frames}
              fps={source.fps}
              alt={draft.alt}
              onAltChange={draft.setAlt}
              poster={draft.poster}
            />
          )}
          <CostSummary measure={measure} altText={post.media?.alt !== undefined} />
          <Actions
            text={text}
            blocked={blockedBy(measure, text)}
            link={waiting ? null : encodeLink(pageUrl, post)}
            onOpenComposer={onOpenComposer}
            onCopyLink={onCopyLink}
          />
        </section>
        <PreviewPanel waiting={waiting} post={post} />
      </DialogContent>
    </Dialog>
  );
}
