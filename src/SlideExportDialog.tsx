import { useEffect, useRef, useState } from 'react';
import { Button } from '@ui-sdk/react/button';
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { toast } from '@ui-sdk/react/toast';
import { SCENE_CONTROLS, errorMessage } from './agent';
import { Segmented } from './Segmented';
import { download, packScene } from './scene-stage';
import type { Slide } from './slides';

type Format = '422' | '4444' | 'html';
const formats: { value: Format; label: string }[] = [
  { value: '422', label: '422' },
  { value: '4444', label: '4444 alpha' },
  { value: 'html', label: 'Portable HTML' },
];
const formatInfo = {
  '422': { extension: '.mov', note: 'MOV · ProRes 422 with the scene background.' },
  '4444': { extension: '.mov', note: 'MOV · ProRes 4444 without the scene background.' },
  html: { extension: '.html', note: 'Includes the slide’s fonts and animation.' },
};

type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;

type Phase = 'idle' | 'preparing' | 'writing';

function ExportStatus({
  phase,
  progress,
  error,
}: {
  phase: Phase;
  progress: number | null;
  error: string;
}) {
  if (error)
    return (
      <p className="pd-note" data-tone="error" role="alert">
        {error}
      </p>
    );
  if (phase === 'idle') return null;
  let status = 'Preparing export…';
  if (phase === 'writing') status = 'Saving file…';
  else if (progress !== null) status = `Rendering ${Math.round(progress * 100)}%`;
  return (
    <p className="pd-foot" role="status">
      {status}
    </p>
  );
}

async function pickFile(picker: SavePicker, filename: string, html: boolean) {
  try {
    return await picker({
      suggestedName: filename,
      types: [
        html
          ? { description: 'Portable HTML slide', accept: { 'text/html': ['.html'] } }
          : { description: 'QuickTime movie', accept: { 'video/quicktime': ['.mov'] } },
      ],
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
}

type Props = {
  alpha: boolean;
  slide: Slide;
  progress: number | null;
  onExport: (alpha: boolean, signal: AbortSignal) => Promise<Blob>;
  onClose: () => void;
};

export function SlideExportDialog({ alpha, slide, progress, onExport, onClose }: Props) {
  const [format, setFormat] = useState<Format>(alpha ? '4444' : '422');
  const [base, setBase] = useState(slide.name);
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);
  const html = format === 'html';
  const { extension, note } = formatInfo[format];
  const stem = base
    .trim()
    .replace(/\.(mov|html)$/i, '')
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/[. ]+$/, '');
  const filename = stem + extension;
  const browser = window as Window & { showSaveFilePicker?: SavePicker };
  const close = () => {
    if (phase === 'writing') return;
    task.current?.abort();
    onClose();
  };
  const save = async (picker?: SavePicker) => {
    if (!stem || task.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    task.current = controller;
    setError('');
    setPhase('preparing');
    try {
      // Ask before rendering or packing fonts: the native picker needs this click's activation.
      const handle = picker ? await pickFile(picker, filename, html) : undefined;
      if (handle === null) return;
      signal.throwIfAborted();
      const blob = html
        ? new Blob([await packScene(slide.html)], { type: 'text/html' })
        : await onExport(format === '4444', signal);
      signal.throwIfAborted();
      if (handle) {
        setPhase('writing');
        const stream = await handle.createWritable();
        // pipeTo aborts the temporary write on failure and closes it only on success.
        await blob.stream().pipeTo(stream, { signal });
        toast.success(`Saved ${handle.name}.`);
      } else {
        download(blob, filename);
        toast.success(`Download started: ${filename}`);
      }
      onClose();
    } catch (reason) {
      if (!signal.aborted) setError(errorMessage(reason));
    } finally {
      task.current = null;
      setPhase('idle');
    }
  };
  const busy = phase !== 'idle';
  const disabled = busy || !stem;
  const native = typeof browser.showSaveFilePicker === 'function';
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogBackdrop className="pd-backdrop" />
      <DialogContent className="pd-root" initialFocus="[data-slot=input]">
        <section className="pd-surface pd-form">
          <DialogTitle>Export slide</DialogTitle>
          <DialogDescription>
            Save a ProRes movie or a self-contained HTML slide on this device.
          </DialogDescription>
          <div className="pd-field">
            <span className="pd-label">{SCENE_CONTROLS.exportFormat}</span>
            <Segmented
              label={SCENE_CONTROLS.exportFormat}
              value={format}
              onValueChange={setFormat}
              items={formats.map((item) => ({ ...item, disabled: busy }))}
            />
          </div>
          <p className="pd-note">{note}</p>
          <Field className="pd-field">
            <FieldLabel className="pd-label">{SCENE_CONTROLS.exportFilename}</FieldLabel>
            <Input
              className="pd-input"
              aria-label={SCENE_CONTROLS.exportFilename}
              value={base}
              onValueChange={setBase}
              disabled={busy}
            />
          </Field>
          <p className="pd-note">{stem ? `Output: ${filename}` : 'Enter a filename.'}</p>
          <p className="pd-foot">
            {native
              ? 'Save As lets you choose a folder. Download file uses your browser’s download location.'
              : 'Your browser will save the file to its download location.'}
          </p>
          <ExportStatus phase={phase} progress={progress} error={error} />
          <div className="pd-actions">
            <Button className="pd-text-button" disabled={phase === 'writing'} onClick={close}>
              {busy ? SCENE_CONTROLS.cancel : SCENE_CONTROLS.exportClose}
            </Button>
            <Button
              className={native ? 'pd-text-button' : 'pd-primary'}
              disabled={disabled}
              onClick={() => void save()}
            >
              {SCENE_CONTROLS.exportDownload}
            </Button>
            {native && (
              <Button
                className="pd-primary"
                disabled={disabled}
                onClick={() => void save(browser.showSaveFilePicker?.bind(browser))}
              >
                {SCENE_CONTROLS.exportSaveAs}
              </Button>
            )}
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
}
