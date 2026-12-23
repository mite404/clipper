// Infographics mode (prototype): a slide is one HTML and CSS scene file, drawn into a canvas with
// Chromium's HTML-in-Canvas API, edited from a timeline, an inspector and a prompt, and exported
// as ProRes. The file's text is the slide's only state; see scene.ts for its conventions.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SceneWorkspace, type ChatSlot } from './SceneWorkspace';
import { SendHorizontal, Undo2, X } from 'lucide-react';
import { Button } from '@ui-sdk/react/button';
import { ModelFields, composeKey, type Preset } from './AgentPanel';
import { OPENROUTER_MODELS, PRESETS, SCENE_CONTROLS, complete, errorMessage } from './agent';
import { checkDraft, draftComposition, experimentRoute, type Route } from './authoring';
import { describeFindings, passes } from './design-rules';
import { IconButton } from './components';
import { FullscreenControl, useFullscreen } from './fullscreen';
import { MobilePreview } from './MobilePreview';
import { clampPan } from './framing';
import { SceneActions } from './SceneActions';
import { SceneHandles } from './SceneHandles';
import { ExportControls, LayerInspector, SlideFiles } from './SceneInspector';
import { ScenePicker } from './ScenePicker';
import { timecode } from './timeline-model';
import { SceneTimeline } from './SceneTimeline';
import { renderedLayer, resolvedLanes } from './scene-keyframes';
import {
  SCENE,
  SCENE_PROMPT,
  frameTime,
  getDecl,
  getRule,
  getText,
  setText,
  setDecl,
  misnamed,
  offVocabulary,
  sceneFromReply,
  withoutStills,
  type SceneRate,
} from './scene';
import {
  cleanScene,
  download,
  layerAt,
  layerOf,
  omitted,
  packScene,
  parseScene,
  requireEditableScene,
  supportsHtmlInCanvas,
  unpackScene,
  usePlayback,
  useStage,
  type Layer,
} from './scene-stage';
import type { Slide, Slides } from './slides';
import './infographics-mode.css';

type Model = { baseUrl: string; model: string; key: string };
// Takes a draft; `layers` are its own identities when the draft already has them.
type OnScene = (next: string, layers?: Layer[]) => boolean;
type Reference = { uid: string; id: string; name: string; frame: number; fps: number };
// The model the prompt box talks to. The key is held only in memory.
type Choice = { preset: Preset; model: string; key: string };

const MODELS = { openrouter: OPENROUTER_MODELS[0], ollama: 'llama3.2' } as const; // each server's first model
const DEFAULT_SCENE = `${import.meta.env.BASE_URL}scenes/agent-flow.html`;

// Apply only inspector values to the attached layer. The model never chooses a selector.
async function draftLayer(
  model: Model,
  request: string,
  html: string,
  ref: Reference,
  signal: AbortSignal,
) {
  const selector = `#${ref.id}`;
  const parsed = parseScene(html);
  if (parsed.fps !== ref.fps || !parsed.layers.some((l) => l.uid === ref.uid && l.id === ref.id))
    throw new Error('Reference changed. Pick the layer again.');
  const reply = await complete(
    model,
    [
      {
        role: 'system',
        content:
          'Edit the attached graphic layer. Return only a JSON object with the changed fields: text (plain string), color (#rrggbb), durationFrames or delayFrames (whole frames), easing (linear, ease-in, ease-out, or ease-in-out). On connectors with --return-head, returnArrow (boolean) shows or hides the reply direction. Frame is the author’s time reference; change the delay only if requested.',
      },
      {
        role: 'user',
        // Each text field loses its media before serializing, so JSON escapes cannot hide a URL's end.
        content: JSON.stringify(
          {
            request,
            reference: ref,
            frames: parsed.frames,
            rule: getRule(html, selector),
            text: getText(html, ref.id),
          },
          (_, value: unknown) => (typeof value === 'string' ? withoutStills(value).short : value),
        ),
      },
    ],
    [],
    signal,
  );
  const patch: unknown = JSON.parse((reply.content ?? '').replace(/^```(?:json)?\s*|\s*```$/g, ''));
  if (!patch || typeof patch !== 'object' || !Object.keys(patch).length)
    throw new Error('No layer edit returned.');
  const unsupported = (): never => {
    throw new Error('Unsupported layer edit. Try text, colour, timing or easing.');
  };
  const seconds = (v: unknown) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= parsed.frames
      ? frameTime(v, ref.fps)
      : unsupported();
  const fields: Record<string, (scene: string, v: unknown) => string> = {
    text: (s, v) =>
      typeof v === 'string' && getText(s, ref.id) !== undefined
        ? setText(s, ref.id, v)
        : unsupported(),
    color: (s, v) =>
      typeof v === 'string' && /^#[\da-f]{6}$/i.test(v)
        ? setDecl(s, selector, 'color', v)
        : unsupported(),
    returnArrow: (s, v) =>
      typeof v === 'boolean' && getDecl(s, selector, '--return-head') !== undefined
        ? setDecl(s, selector, '--return-head', v ? '1' : '0')
        : unsupported(),
    easing: (s, v) =>
      typeof v === 'string' && ['linear', 'ease-in', 'ease-out', 'ease-in-out'].includes(v)
        ? setDecl(s, selector, 'animation-timing-function', v)
        : unsupported(),
    durationFrames: (s, v) => setDecl(s, selector, 'animation-duration', seconds(v)),
    delayFrames: (s, v) => setDecl(s, selector, 'animation-delay', seconds(v)),
  };
  return Object.entries(patch).reduce(
    (s, [k, v]) => (Object.hasOwn(fields, k) ? fields[k]!(s, v) : unsupported()),
    html,
  );
}

// One plain completion that returns the whole scene file.
async function draftScene(model: Model, request: string, html: string, signal: AbortSignal) {
  const { short, restore } = withoutStills(html); // pictures stay on this device
  const reply = await complete(
    model,
    [
      { role: 'system', content: SCENE_PROMPT },
      { role: 'user', content: `${request}\n\nCurrent scene file:\n\`\`\`html\n${short}\n\`\`\`` },
    ],
    [],
    signal,
  );
  return sceneFromReply(restore(reply.content ?? '')); // → validated scene text
}

// The authoring experiment, on only with `?authoring=html|operations|script` in the address.
const ROUTE = experimentRoute(window.location.search);

// A layer edit under the experiment meets the style guide too, or never reaches the preview.
async function requireGuide(scene: string, original: string) {
  const { findings } = await checkDraft(scene, original);
  if (!passes(findings)) throw new Error(describeFindings(findings));
}

// One whole-slide edit by the experiment's route, written only once it passes the style guide.
async function draftByRoute(
  route: Route,
  model: Model,
  request: string,
  html: string,
  signal: AbortSignal,
  onScene: OnScene,
) {
  const {
    html: next,
    layers,
    warnings,
  } = await draftComposition(route, model, request, html, signal);
  if (!onScene(next, layers)) throw new Error('The slide was not changed.');
  return `Scene updated. Undo restores the one before. ${describeFindings(warnings)}`.trim();
}

// The prompt box: a request and the scene file go out, a whole scene file comes back.
function ScenePrompt({
  html,
  selectedUid,
  reference,
  onRemove,
  choice,
  onChoice,
  onScene,
  onPreview,
}: {
  html: string;
  selectedUid: string | null;
  reference: Reference | null;
  onRemove: () => void;
  choice: Choice;
  onChoice: (next: Choice) => void;
  onScene: OnScene;
  onPreview: (next: string) => void;
}) {
  const { preset, model, key } = choice;
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [running, setRunning] = useState<AbortController | null>(null);

  const send = async () => {
    const request = draft.trim();
    if (!request || running) return;
    const controller = new AbortController();
    setRunning(controller);
    setNote('Drafting…');
    const provider = { baseUrl: PRESETS[preset].baseUrl, model, key };
    const targeted = selectedUid
      ? `${request}\n\nSelected layer (data-layer-id): ${selectedUid}`
      : request;
    if (ROUTE && !reference) {
      await draftByRoute(ROUTE, provider, targeted, html, controller.signal, onScene)
        .then((done) => {
          setDraft('');
          setNote(done);
        })
        .catch((error: unknown) =>
          setNote(controller.signal.aborted ? 'Stopped.' : errorMessage(error)),
        );
      setRunning(null);
      return;
    }
    await (
      reference
        ? draftLayer(provider, request, html, reference, controller.signal)
        : draftScene(provider, targeted, html, controller.signal)
    )
      .then(async (scene) => {
        requireEditableScene(scene);
        if (reference) {
          if (ROUTE) await requireGuide(scene, html);
          onPreview(scene);
          setNote('Review this layer edit on the stage.');
          return;
        }
        if (!onScene(scene)) throw new Error('The slide was not changed.');
        setDraft('');
        // The reply's names, checked against the shared vocabulary.
        const flags = [
          ['Named as the wrong kind', misnamed(scene)] as const,
          ['Not in the vocabulary', offVocabulary(scene)] as const,
        ].flatMap(([label, names]) => (names.length ? [` ${label}: ${names.join(', ')}.`] : []));
        setNote(`Scene updated. Undo restores the one before.${flags.join('')}`);
      })
      .catch((error: unknown) =>
        setNote(controller.signal.aborted ? 'Stopped.' : errorMessage(error)),
      );
    setRunning(null);
  };

  return (
    <section className="ig-prompt" aria-label="Scene prompt">
      <h3>Prompt</h3>
      <ModelFields
        preset={preset}
        model={model}
        apiKey={key}
        onPreset={(next) => {
          onChoice({ ...choice, preset: next, model: MODELS[next] });
          setNote('');
        }}
        onModel={(next) => onChoice({ ...choice, model: next })}
        onKey={(next) => onChoice({ ...choice, key: next })}
      />
      {reference && (
        <div className="ig-ref-chip">
          <span>
            {reference.name} · {timecode(reference.frame, Math.round(reference.fps))}
          </span>
          <Button aria-label="Remove reference" onClick={onRemove}>
            <X size={12} />
          </Button>
        </div>
      )}
      <form
        className="assistant-compose"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          aria-label="Describe the scene or a change"
          placeholder="Draft a scene, or ask for a change"
          rows={4}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => composeKey(event, () => void send())}
        />
        {running ? (
          <IconButton label="Stop" onClick={() => running.abort()}>
            <X size={14} aria-hidden="true" />
          </IconButton>
        ) : (
          <IconButton label="Send prompt" disabled={!draft.trim()} onClick={() => void send()}>
            <SendHorizontal size={14} aria-hidden="true" />
          </IconButton>
        )}
      </form>
      <p className="ig-note" role="status">
        {note ||
          `Sends your request and ${reference ? 'the referenced layer' : 'the scene file'} to ${PRESETS[preset].label}.`}
      </p>
    </section>
  );
}

// Names what the stage leaves out of this slide, so unsupported styling is never silently lost.
function Omitted({ html }: { html: string }) {
  const left = useMemo(() => omitted(html), [html]); // → feature names
  if (left.length === 0) return null;
  return (
    <p className="ig-note" role="status">
      Not shown in preview or export: {left.join(', ')}
    </p>
  );
}

// The slide's file controls. A new slide starts from the example scene.
function Files({
  deck,
  slide,
  rate = deck.lastRate,
}: {
  deck: Slides;
  slide?: Slide;
  rate?: SceneRate;
}) {
  const create = () =>
    fetch(DEFAULT_SCENE)
      .then((response) => response.text())
      .then((html) => deck.add(`Slide ${deck.slides.length + 1}`, html));
  return (
    <SlideFiles
      rate={rate}
      onRate={(value) => deck.setRate(value, slide)}
      onDownload={
        slide &&
        (async () =>
          download(
            new Blob([await packScene(slide.html)], { type: 'text/html' }),
            `${slide.name}.html`,
          ))
      }
      onOpen={async (file) => {
        const { html, rate, layers } = unpackScene(await file.text());
        deck.add(file.name.replace(/\.html?$/i, ''), html, rate, layers);
      }}
      onNew={create}
    />
  );
}

// Zoom the displayed canvas about the pointer without touching the scene or its render dimensions.
function previewWheelZoom(panel: HTMLDivElement | null) {
  if (!panel) return;
  const canvas = panel.querySelector('canvas')!;
  let scale = 1,
    x = 0,
    y = 0;
  const wheel = (event: WheelEvent) => {
    // Fullscreen shows the whole composition, so the zoom waits unseen for the exit.
    if (!event.deltaY || panel.matches(':fullscreen')) return;
    event.preventDefault();
    const unit = [1, 16, panel.clientHeight][event.deltaMode] ?? 1;
    const next = Math.max(0.25, Math.min(8, scale * 2 ** ((-event.deltaY * unit) / 500)));
    const box = canvas.getBoundingClientRect();
    const shift = (scale - next) * 100;
    x = clampPan(x + ((event.clientX - box.left) / box.width - 0.5) * shift, next, 0, 100);
    y = clampPan(y + ((event.clientY - box.top) / box.height - 0.5) * shift, next, 0, 100);
    canvas.style.transform = `translate(${x}%, ${y}%) scale(${next})`;
    scale = next;
  };
  panel.addEventListener('wheel', wheel, { passive: false });
  return () => panel.removeEventListener('wheel', wheel);
}

// Editing marks and gestures (layer boxes, the picker) are off while the composition is on show.
const unlessShown = (on: boolean, shown: boolean) => on && !shown;

// A composition on show is not edited: a click on it leaves the selection where it was.
const keepWhile = (shown: boolean, was: string | null, next: string | null) => (shown ? was : next);

// The stage's one stable ref: the wheel zoom binds once, and the stage is the fullscreen element.
function useStageScreen() {
  const stage = useRef<HTMLDivElement | null>(null);
  const stageRef = useCallback((panel: HTMLDivElement | null) => {
    stage.current = panel;
    return previewWheelZoom(panel);
  }, []);
  const { active, toggle } = useFullscreen(stage);
  // A phone's full-screen panel is not the stage, so MobilePreview reports it here.
  const [phoneFull, setPhoneFull] = useState(false);
  const clear = active || phoneFull;
  return {
    stageRef,
    fullscreen: active,
    toggleFullscreen: toggle,
    clear,
    setPhoneFull,
  };
}

function useLayerReview(
  html: string,
  reference: Reference | null,
  picked: string | null,
  edit: (change: (scene: string) => string) => void,
) {
  const [proposal, setProposal] = useState<{
    base: string;
    next: string;
    ref: Reference | null;
  } | null>(null);
  const pending = proposal?.base === html && proposal.ref === reference ? proposal.next : null;
  return {
    pending,
    shown: pending ?? html,
    preview: (next: string) => setProposal({ base: html, next, ref: reference }),
    discard: () => setProposal(null),
    inspect:
      proposal && pending && picked === reference?.uid
        ? (change: (scene: string) => string) => setProposal({ ...proposal, next: change(pending) })
        : edit,
  };
}

function useSceneHistory(
  html: string,
  scene: ReturnType<typeof parseScene>,
  edit: (change: (s: string) => string, expectedHtml?: string) => boolean,
  inspect: (change: (s: string) => string) => void,
) {
  const [past, setPast] = useState<{ html: string; updated: string; label: string }[]>([]);
  const latest = useRef(html);
  const written = useRef(html); // → the scene the last Inspector edit wrote
  useEffect(() => {
    latest.current = html;
  }, [html]);
  const requireCurrent = () => {
    if (latest.current !== html) throw new Error('The slide changed. Send the request again.');
  };
  const settle = (from: string) => {
    const updated = written.current;
    if (from !== updated)
      setPast((p) => [...p, { html: from, updated, label: SCENE_CONTROLS.undoLayer }]);
  };
  const record = (change: (s: string) => string) => {
    if (edit((s) => (written.current = change(s)))) settle(html);
  };
  const before = past.at(-1);
  return {
    requireCurrent,
    undoLabel: before?.label ?? SCENE_CONTROLS.undo,
    canUndo: before?.updated === html,
    replace: (
      next: string,
      label: string = SCENE_CONTROLS.undo,
      layers: Layer[] = scene.layers,
    ) => {
      requireCurrent();
      const updated = cleanScene(next, layers, scene.rate);
      if (!edit(() => updated, html)) return false;
      setPast((p) => [...p, { html, updated, label }]);
      return true;
    },
    // Inspector edits go live as they happen; `settle` makes the finished interaction one step.
    track: (change: (s: string) => string) => (s: string) => (written.current = change(s)),
    settle,
    inspectorSettle: inspect === edit ? settle : undefined,
    keyEdit: inspect === edit ? record : inspect,
    record,
    undo: () => {
      if (before?.updated !== html) return;
      if (edit((current) => (current === before.updated ? before.html : current)))
        setPast((p) => p.slice(0, -1));
    },
  };
}

// Dropping a layer from a draft also drops its selection. Picking hides the canvas outlines.
function selection(
  scene: ReturnType<typeof parseScene>,
  picked: string | null,
  picking: boolean,
  boxes: boolean,
) {
  const selected = scene.layers.find((layer) => layer.uid === picked);
  const id = selected?.id;
  return {
    selected,
    id,
    uid: selected?.uid ?? null,
    outline: picking ? null : (id ?? null),
    ringed: boxes && !picking,
  };
}

// The layer that stage edits act on: none while a preview, the picker or an export holds the stage.
const editable = <T,>(
  selected: T,
  pending: string | null,
  picking: boolean,
  progress: number | null,
) => (pending || picking || progress !== null ? undefined : selected);

function useResolvedLanes(
  host: React.RefObject<HTMLDivElement | null>,
  id: string | undefined,
  scene: ReturnType<typeof parseScene>,
  frame: number,
  alpha: boolean,
  progress: number | null,
) {
  const [resolved, setResolved] = useState<ReturnType<typeof resolvedLanes>>();
  useEffect(() => {
    // Read after useStage mounts and seeks, without cascading a render from this effect.
    const sample = requestAnimationFrame(() => {
      const layer = id && renderedLayer(host.current, id);
      setResolved(layer ? resolvedLanes(layer) : undefined);
    });
    return () => cancelAnimationFrame(sample);
  }, [host, id, scene, frame, alpha, progress]);
  return resolved;
}

function selectedSceneActions(
  source: React.ComponentProps<typeof SceneActions>['source'] | undefined,
  props: Omit<React.ComponentProps<typeof SceneActions>, 'source'>,
) {
  return source && <SceneActions key={source.uid} source={source} {...props} />;
}

function Editor({
  slide,
  deck,
  choice,
  onChoice,
  chat,
}: {
  slide: Slide;
  deck: Slides;
  choice: Choice;
  onChoice: (next: Choice) => void;
  chat: ChatSlot;
}) {
  const { html } = slide;
  const [reference, setReference] = useState<Reference | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [time, setTime] = useState(Number.MAX_SAFE_INTEGER); // frames; clamped, so it opens on the end
  const [playing, setPlaying] = useState(false);
  const [alpha, setAlpha] = useState(false);
  const { stageRef, fullscreen, toggleFullscreen, clear, setPhoneFull } = useStageScreen();

  const edit = (change: (html: string) => string, expectedHtml?: string) =>
    deck.edit(slide.id, change, expectedHtml);
  const { pending, shown, preview, discard, inspect } = useLayerReview(
    html,
    reference,
    picked,
    edit,
  );
  const scene = useMemo(() => parseScene(shown), [shown]);
  const now = Math.min(Math.floor(time), scene.frames - 1);
  const [boxes, setBoxes] = useState(true);
  const { selected, id, uid, outline, ringed } = selection(scene, picked, picking, boxes);
  const { canvasRef, hostRef, progress, exportMov } = useStage(
    scene,
    alpha,
    outline,
    now,
    unlessShown(ringed, clear),
  );
  const resolved = useResolvedLanes(hostRef, id, scene, now, alpha, progress);
  const playback = usePlayback(playing, scene.frames, scene.fps, now, setTime, () =>
    setPlaying(false),
  );

  const history = useSceneHistory(html, scene, edit, inspect);
  const { requireCurrent, replace, undo, undoLabel, canUndo, track, settle, record } = history;
  const direct = editable(selected, pending, picking, progress);
  const handled = editable(selected, pending, !unlessShown(ringed, fullscreen), progress);

  const attach = (el: Element) => {
    const target = layerOf(el);
    setPicked(target.uid);
    setReference({ ...target, name: target.name || target.preview, frame: now, fps: scene.fps });
    chat.show();
  };

  return (
    <>
      {createPortal(
        <>
          <ScenePrompt
            html={html}
            selectedUid={uid}
            reference={reference}
            onRemove={() => setReference(null)}
            choice={choice}
            onChoice={onChoice}
            onScene={(next, layers) => replace(next, SCENE_CONTROLS.undo, layers)}
            onPreview={(next) => {
              requireCurrent();
              preview(next);
              setPicked(reference!.uid);
              setTime(reference!.frame);
              setPlaying(false);
            }}
          />
          <div className="ig-review" hidden={!pending}>
            <Button
              className="ig-button"
              data-primary=""
              onClick={() => {
                replace(pending!);
                discard();
              }}
            >
              Accept edit
            </Button>
            <Button className="ig-button" onClick={discard}>
              Discard preview
            </Button>
          </div>
        </>,
        chat.host,
      )}

      <MobilePreview playing={playing} onPlay={() => setPlaying(!playing)} onFull={setPhoneFull}>
        <div ref={stageRef} className="ig-stage" data-picking={picking} data-alpha={alpha}>
          <canvas
            ref={canvasRef}
            width={SCENE.width}
            height={SCENE.height}
            content="drawable"
            aria-label="Scene"
            onClick={(event) => {
              const layer = layerAt(event.nativeEvent, hostRef.current);
              setPicked((was) => keepWhile(clear, was, layer));
            }}
          >
            <div
              ref={hostRef}
              {...{ drawable: '' }}
              style={{ width: SCENE.width, height: SCENE.height }}
            />
          </canvas>
          <ScenePicker
            host={hostRef}
            active={unlessShown(picking, clear)}
            onActive={(active) => {
              setPicking(active);
              setPlaying(false);
            }}
            chatOpen={chat.open}
            onToggleChat={chat.toggle}
            onAttach={attach}
            boxes={boxes}
            onBoxes={setBoxes}
          />
          <SceneHandles
            host={hostRef}
            layer={handled}
            html={html}
            frame={now}
            fps={scene.fps}
            onPause={() => setPlaying(false)}
            onCommit={(next) => replace(next, SCENE_CONTROLS.undoLayer)}
          />
          <FullscreenControl active={fullscreen} onToggle={toggleFullscreen} />
        </div>
      </MobilePreview>

      <aside className="ig-side ig-inspector" aria-label="Inspector">
        <Omitted html={shown} />
        <Button className="ig-button" disabled={!canUndo} onClick={undo}>
          <Undo2 size={12} aria-hidden="true" /> {undoLabel}
        </Button>
        {selectedSceneActions(direct, {
          html,
          layers: scene.layers,
          frame: now,
          frames: scene.frames,
          fps: scene.fps,
          onTime: setTime,
          host: hostRef,
          onPause: () => setPlaying(false),
          onCommit: (next) => replace(next, SCENE_CONTROLS.undoLayer),
        })}
        <LayerInspector
          html={shown}
          host={hostRef}
          resolved={resolved}
          selected={selected}
          now={now}
          frames={scene.frames}
          fps={scene.fps}
          onEdit={(change) => inspect(track(change))}
          onKeyEdit={history.keyEdit}
          onSettle={history.inspectorSettle}
        />
        <ExportControls
          slide={slide}
          alpha={alpha}
          previewing={!!pending}
          onAlpha={setAlpha}
          progress={progress}
          onExport={(withAlpha, signal) => {
            setPlaying(false);
            return exportMov(withAlpha, signal);
          }}
        />
        <Files deck={deck} slide={slide} rate={scene.rate} />
      </aside>

      <SceneTimeline
        html={html}
        layers={scene.layers}
        host={hostRef}
        selected={uid}
        frames={scene.frames}
        fps={scene.fps}
        transport={{ now, playing, playback, onPlaying: setPlaying, onTime: setTime }}
        onSelect={setPicked}
        onEdit={record}
        onClipEdit={(change) => edit(track(change))}
        onClipSettle={settle}
      />
    </>
  );
}

/** The Infographics mode: stage, timeline, prompt, inspector and export for the open slide. */
export function Infographics({ deck, library }: { deck: Slides; library: React.ReactNode }) {
  const [supported] = useState(supportsHtmlInCanvas);
  // Above the slide's editor, so the model stays chosen from one slide to the next.
  const [choice, setChoice] = useState<Choice>({
    preset: 'openrouter',
    model: MODELS.openrouter,
    key: '',
  });
  const slide = deck.current;
  if (!supported)
    return (
      <section className="infographics ig-unsupported">
        Infographics needs a browser with HTML-in-Canvas: Chrome or Edge 157 or later.
      </section>
    );
  return (
    <SceneWorkspace library={library} name={slide?.name}>
      {(chat) =>
        slide ? (
          <Editor
            key={slide.id}
            slide={slide}
            deck={deck}
            choice={choice}
            onChoice={setChoice}
            chat={chat}
          />
        ) : (
          <div className="ig-empty">
            <p className="ig-note">This project has no slides yet.</p>
            <Files deck={deck} />
          </div>
        )
      }
    </SceneWorkspace>
  );
}
