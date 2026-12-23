// Runs real models through the three authoring routes and measures the result. It costs money: the
// run stops at MOTION_EVAL_USD (default 3). Needs the dev server and OPENROUTER_API_KEY.
//   node scripts/motion-eval.mjs <cases.json> <output folder> [case ids…]
// The cases file is { model, brand, start, briefs: {id: text}, edits: {id: text} }. Briefs start from
// an empty slide. Edits run in order on `start`, each on the result of the last one that passed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const [casesPath, out, ...only] = process.argv.slice(2);
const { model, brand, start, briefs, edits } = JSON.parse(readFileSync(casesPath, 'utf8'));
const budget = Number(process.env.MOTION_EVAL_USD ?? 3);
const base = process.env.BASE_URL ?? 'http://localhost:5173';
const reps = Number(process.env.MOTION_EVAL_REPS ?? 1);
const ROUTES = ['html', 'operations', 'script'];
const wanted = (id) => only.length === 0 || only.includes(id);
const EMPTY = `<!doctype html><html><head><style>.scene { position: relative; width: 1920px; height: 1080px; background: #101010; color: #ffffff; font-family: 'Inter', sans-serif; }</style></head><body><main class="scene" data-duration="6" data-fps="30"></main></body></html>`;

mkdirSync(out, { recursive: true });
let spent = 0;
const results = [];
const browser = await chromium.launch({ channel: 'chromium' });

// Sends one intercepted request on to OpenRouter. The key stays in this process, never in the page.
async function relay(handler, calls) {
  if (spent >= budget)
    return handler.fulfill({ status: 402, json: { error: { message: 'Over the budget.' } } });
  const from = Date.now();
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
    },
    body: JSON.stringify({ ...handler.request().postDataJSON(), usage: { include: true } }),
  });
  const json = await response.json();
  const { prompt_tokens: input, completion_tokens: output, cost: usd = 0 } = json.usage ?? {};
  spent += usd;
  const reply = json.choices?.[0]?.message?.content;
  calls.push({ ms: Date.now() - from, input, output, usd, reply });
  return handler.fulfill({ status: response.status, json });
}

// One request through a route, as the prompt box sends it.
async function attempt(route, request, html) {
  const page = await browser.newPage();
  const calls = [];
  await page.route('**/chat/completions', (handler) => relay(handler, calls));
  await page.goto(base);
  const outcome = await page.evaluate(
    async ({ route, model, request, html }) => {
      const { draftComposition } = await import('/src/authoring.ts');
      const { cleanScene, parseScene } = await import('/src/scene-stage.ts');
      const { listLayers } = await import('/src/scene-operations.ts');
      const { getDecl } = await import('/src/scene.ts');
      // What an edit may or may not touch, per layer.
      const state = (scene) =>
        listLayers(scene).map((layer) => ({
          ...layer,
          color: getDecl(scene, `#${layer.id}`, 'color'),
          size: getDecl(scene, `#${layer.id}`, 'font-size'),
        }));
      const before = cleanScene(html, parseScene(html).layers, '30');
      const problems = [];
      const provider = { baseUrl: 'https://openrouter.ai/api/v1', model, key: '' };
      const { signal } = new AbortController();
      try {
        const draft = await draftComposition(route, provider, request, before, signal, (problem) =>
          problems.push(problem),
        );
        return { html: draft.html, problems, before: state(before), after: state(draft.html) };
      } catch (error) {
        return { html: null, problems, error: String(error) };
      }
    },
    { route, model, request, html },
  );
  await page.close();
  return { ...outcome, calls };
}

function record(id, route, rep, outcome) {
  const name = `${id}-${route}-${rep}`;
  const { html, ...rest } = outcome;
  if (html) writeFileSync(`${out}/${name}.html`, html);
  const row = { id, route, rep, passed: Boolean(html), ...rest };
  results.push(row);
  writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2));
  const first = rest.problems[0] === '';
  console.log(name, html ? (first ? 'first try' : 'repaired') : 'FAILED', `$${spent.toFixed(2)}`);
}

const jobs = [];
for (let rep = 1; rep <= reps; rep++)
  for (const route of ROUTES) {
    for (const [id, text] of Object.entries(briefs).filter(([id]) => wanted(id)))
      jobs.push(async () =>
        record(id, route, rep, await attempt(route, `${text}\n\n${brand}`, EMPTY)),
      );
    const chain = Object.entries(edits).filter(([id]) => wanted(id));
    if (chain.length)
      jobs.push(async () => {
        let html = start;
        for (const [id, text] of chain) {
          const outcome = await attempt(route, text, html);
          record(id, route, rep, outcome);
          html = outcome.html ?? html;
        }
      });
  }
const worker = async () => {
  for (let job = jobs.shift(); job && spent < budget; job = jobs.shift()) await job();
};
await Promise.all(Array.from({ length: 3 }, worker));
if (jobs.length) console.log(`Stopped at the budget with ${jobs.length} jobs unrun.`);
await browser.close();
