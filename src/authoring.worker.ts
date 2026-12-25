// Runs one authoring script in Psychoscript, a JavaScript interpreter with no network, DOM, storage
// or timers. Its only way out is `call`, which asks the page to run a Clipper operation; the page
// answers a call or ends this worker.
import { Host, Runtime } from 'psychoscript';

type Start = { code: string; names: string[] };
type Reply = { id: number; value: unknown };

const waiting = new Map<number, (value: unknown) => void>();
let calls = 0;

const call = (name: string, args: unknown) =>
  new Promise<unknown>((done) => {
    const id = calls++;
    waiting.set(id, done);
    self.postMessage({ call: { id, name, args } });
  });

function settle({ id, value }: Reply) {
  waiting.get(id)?.(value);
  waiting.delete(id);
}

async function execute({ code, names }: Start) {
  const runtime = Runtime.make({
    // The page ends a script that runs too long: a limit here would also count waits for measure.
    limits: { maxOutputBytes: 16_000, maxValueDepth: 16 },
    globals: () =>
      Object.fromEntries(names.map((name) => [name, Host.fn(([args]) => call(name, args))])),
  });
  const result = await runtime.execute(code);
  self.postMessage({ end: result.ok ? {} : { error: result.error.message } });
}

self.onmessage = ({ data }: MessageEvent<{ start: Start } | { reply: Reply }>) => {
  if ('reply' in data) settle(data.reply);
  else
    execute(data.start).catch((error: unknown) =>
      self.postMessage({ end: { error: error instanceof Error ? error.message : String(error) } }),
    );
};
