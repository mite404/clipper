import { test, expect } from '@playwright/test';
import { motionCursorFixture } from '../src/cursor.fixture';
import { choose, expectChoice } from './choice';

// The cold play's gates read the renderer main thread's own CPU time from a trace, not wall time,
// so a host that steals the CPU cannot fail the stall gate and a real stall cannot hide behind it.
// Over 4x-throttled plays on a 2-CPU orb, the longest task used 57 to 139 ms alone and 57 to 118
// ms beside an `npm test` loop (where its wall time reached 241 ms); a 300 ms stall at play start
// used 347 to 367 ms.
const TASK_CPU_MS = 200;
// The share of the play's wall time the main thread spent on CPU: 0.66 to 0.85 alone and 0.60 to
// 0.72 beside `npm test`, then 0.93 to 0.98 once 30 ms of work is added to every frame, which drops
// the play from 30 to 15-20 fps. The rAF loop runs on this thread, so work the app adds to every
// frame shows here. Host starvation can lower the share, so a starved run may hide a slowdown.
// ponytail: provisional bound from a few dozen runs; tighten once CI history shows its spread.
const BUSY_SHARE = 0.88;
// Marks the page sets around the play: they name the renderer and the window the gates read.
const PLAY_MARKS = ['clipper-play-start', 'clipper-play-end'];
const MIN_TASKS = 100; // timed main-thread tasks a five-second play has at the very least
const MIN_PLAY_US = 4_000_000; // the play runs five seconds; less is not the whole play

type TraceEvent = {
  name: string;
  ph: string;
  ts: number; // µs
  dur?: number; // wall µs
  tdur?: number; // thread CPU µs
  pid: number;
  tid: number;
  args?: { name?: string };
};

const lacks = (detail: string) => new Error(`The trace lacks thread CPU time: ${detail}.`);

// trace → the longest task's CPU and the busy share of the thread that set PLAY_MARKS, over the
// tasks that overlap the window between them. Chrome omits the CPU time of a task too short to
// measure (under 10 µs of wall time, even beside `npm test`), so such a task counts at its wall
// time, which can only push a gate toward failing. Throws unless both marks are on one thread at
// least MIN_PLAY_US apart with MIN_TASKS timed tasks between them and no task of 1 ms or more
// without CPU time, so a trace that cannot be read fails the gates instead of passing them.
function mainThreadCpu(events: TraceEvent[]): { taskCpuMs: number; busyShare: number } {
  const [start, end] = PLAY_MARKS.map((name) => events.find((e) => e.name === name));
  if (!start || !end) throw lacks('the play marks are missing');
  if (start.pid !== end.pid || start.tid !== end.tid)
    throw lacks('the play marks are on two threads');
  const window = end.ts - start.ts; // → µs
  if (!(window >= MIN_PLAY_US)) throw lacks(`the play window is ${window} µs`);
  const tasks = events.filter(
    (e) =>
      e.pid === start.pid &&
      e.tid === start.tid &&
      e.name === 'RunTask' &&
      e.ph === 'X' &&
      e.ts < end.ts &&
      e.ts + (e.dur ?? 0) > start.ts,
  );
  const timed = tasks.filter((t) => typeof t.tdur === 'number').length;
  const untimed = tasks.filter((t) => typeof t.tdur !== 'number' && (t.dur ?? 0) >= 1000).length;
  if (timed < MIN_TASKS || untimed)
    throw lacks(`${timed} timed and ${untimed} untimed tasks of 1 ms or more in the play`);
  const cpuOf = (t: TraceEvent) => t.tdur ?? t.dur ?? 0; // → µs
  return {
    taskCpuMs: Math.max(...tasks.map(cpuOf)) / 1000,
    busyShare: tasks.reduce((sum, t) => sum + cpuOf(t), 0) / window,
  };
}

type Perf = {
  start: number;
  done: boolean;
  firstAdvance: number;
  frames: number[];
  longTasks: { startTime: number; duration: number }[];
};

// Synthetic traces: a decoy renderer listed first, then the play's renderer with its marks five
// seconds apart and 200 tasks of 23.75 ms CPU each, busy for 0.95 of the play.
test.describe('mainThreadCpu reads only the marked play', () => {
  const play = { pid: 2, tid: 7 };
  const decoy = { pid: 1, tid: 1 };
  const trace = (): TraceEvent[] => [
    { name: 'thread_name', ph: 'M', ts: 0, ...decoy, args: { name: 'CrRendererMain' } },
    ...Array.from({ length: 200 }, (_, i) => ({
      name: 'RunTask',
      ph: 'X',
      ts: 1_000_000 + i * 25_000,
      dur: 100,
      tdur: 100,
      ...decoy,
    })),
    { name: 'thread_name', ph: 'M', ts: 0, ...play, args: { name: 'CrRendererMain' } },
    { name: PLAY_MARKS[0], ph: 'R', ts: 1_000_000, ...play },
    ...Array.from({ length: 200 }, (_, i) => ({
      name: 'RunTask',
      ph: 'X',
      ts: 1_000_000 + i * 25_000,
      dur: 24_000,
      tdur: 23_750,
      ...play,
    })),
    { name: PLAY_MARKS[1], ph: 'R', ts: 6_000_000, ...play },
  ];
  const without = (drop: (e: TraceEvent) => boolean) => trace().filter((e) => !drop(e));

  test('measures the renderer holding the marks, not the first one listed', () => {
    const cpu = mainThreadCpu(trace());
    expect(cpu.busyShare).toBeCloseTo(0.95, 5);
    expect(cpu.taskCpuMs).toBeCloseTo(23.75, 5);
  });

  test('needs no animation-frame events', () => {
    const cpu = mainThreadCpu(without((e) => e.name === 'FireAnimationFrame'));
    expect(cpu.busyShare).toBeGreaterThan(BUSY_SHARE);
  });

  test('throws without both marks', () => {
    for (const mark of PLAY_MARKS)
      expect(() => mainThreadCpu(without((e) => e.name === mark))).toThrow(/lacks thread CPU/);
  });

  test('throws on an empty window', () => {
    const shut = trace().map((e) => (e.name === PLAY_MARKS[1] ? { ...e, ts: 1_000_000 } : e));
    expect(() => mainThreadCpu(shut)).toThrow(/lacks thread CPU/);
    const idle = without((e) => e.name === 'RunTask' && e.pid === play.pid);
    expect(() => mainThreadCpu(idle)).toThrow(/lacks thread CPU/);
  });

  test('throws when the marks are on two threads or its tasks have no CPU time', () => {
    const split = trace().map((e) => (e.name === PLAY_MARKS[1] ? { ...e, ...decoy } : e));
    expect(() => mainThreadCpu(split)).toThrow(/lacks thread CPU/);
    const bare = trace().map(({ tdur: _cpu, ...e }) => e);
    expect(() => mainThreadCpu(bare)).toThrow(/lacks thread CPU/);
  });
});

for (const follow of [false, true]) {
  test(`play starts promptly without monopolizing the browser thread${follow ? ' with cursor follow' : ''}`, async ({
    page,
  }) => {
    // Setup, then one traced five-second play, which a starved orb stretches well past that.
    test.setTimeout(60_000);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Performance.enable');
    const url = process.env.PERF_URL || (process.env.CI ? 'http://127.0.0.1:5173' : '/');
    await page.goto(url);
    await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
    if (follow) {
      await page.getByLabel('Attach cursor sidecar').setInputFiles({
        name: 'synthetic-motion.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(motionCursorFixture)),
      });
      const stabilize = page.getByLabel('Stabilize recorded shapes', { exact: true });
      await stabilize.check();
      await expect(stabilize).toBeChecked();
      const rotate = page.getByLabel('Rotate with movement', { exact: true });
      await rotate.check();
      await expect(rotate).toBeChecked();
      const animation = page.getByLabel('Cursor animation style', { exact: true });
      await choose(animation, 'rapid');
      await expectChoice(animation, 'rapid');
      // Frozen legacy ten-second-hold workload, including its two original source anchors.
      const zooms = [
        {
          id: 'auto-s1-0',
          start: 0,
          duration: 180,
          scale: 1.8,
          x: 50,
          y: 50,
          follow: 'focused',
          source: { assetId: 'landscape', clipId: 's1', start: 0, x: 0.5, y: 0.5 },
        },
        {
          id: 'auto-s2-246',
          start: 216,
          duration: 144,
          scale: 1.8,
          x: 61.64026050666017,
          y: 30.71365766142443,
          follow: 'focused',
          source: {
            assetId: 'landscape',
            clipId: 's2',
            start: 246,
            x: 0.5823132707256684,
            y: 0.3071365766142443,
          },
        },
      ];
      const downloadEvent = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Save project', exact: true }).click();
      const stream = await (await downloadEvent).createReadStream();
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const project = JSON.parse(Buffer.concat(chunks).toString());
      await page.getByLabel('Open local project').setInputFiles({
        name: 'frozen-legacy-performance.clipper.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...project, zooms })),
      });
      await expect(page.getByRole('button', { name: 'Select zoom', exact: true })).toHaveCount(2);
      await page.getByRole('button', { name: 'Select zoom', exact: true }).first().click();
      await expectChoice(page.getByLabel('Camera follow'), 'focused');
    }
    // Sampling is armed before the click, so a stall inside the click itself is measured too.
    const sample = async () => {
      await page.evaluate(() => {
        const perf: Perf = { start: 0, done: false, firstAdvance: 0, frames: [], longTasks: [] };
        const observer = new PerformanceObserver((list) => {
          perf.longTasks.push(
            ...list.getEntries().map(({ startTime, duration }) => ({ startTime, duration })),
          );
        });
        observer.observe({ type: 'longtask', buffered: false });
        const onClick = (event: MouseEvent) => {
          const play =
            event.target instanceof Element &&
            event.target.closest('[aria-label="Play composition"]');
          if (!play || perf.start) return;
          perf.start = performance.now();
          performance.mark('clipper-play-start');
          let previous = perf.start;
          const tick = (now: number) => {
            perf.frames.push(now - previous); // → ms since the previous animation frame
            previous = now;
            const video = document.querySelector<HTMLVideoElement>(
              '[data-testid="screen-mask"] video',
            );
            if (!perf.firstAdvance && video && !video.paused && video.currentTime > 0.05)
              perf.firstAdvance = now - perf.start;
            if (now - perf.start < 5000) requestAnimationFrame(tick);
            else {
              performance.mark('clipper-play-end');
              perf.done = true;
            }
          };
          requestAnimationFrame(tick);
        };
        document.addEventListener('click', onClick, true);
        Object.assign(window, { __perf: perf });
      });
      const events: TraceEvent[] = [];
      cdp.on('Tracing.dataCollected', ({ value }) =>
        events.push(...(value as unknown as TraceEvent[])),
      );
      const traced = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
      await cdp.send('Tracing.start', {
        categories: 'toplevel,blink.user_timing,disabled-by-default-devtools.timeline',
        transferMode: 'ReportEvents',
      });
      const before = await cdp.send('Performance.getMetrics');
      await page.getByRole('button', { name: 'Play composition', exact: true }).click();
      const result = await page.evaluate(async () => {
        const perf = (window as unknown as { __perf: Perf }).__perf;
        if (!perf.start) throw new Error('The Play click was never observed.');
        while (!perf.done) await new Promise((resolve) => setTimeout(resolve, 100));
        const sorted = [...perf.frames].sort((a, b) => a - b);
        return {
          firstAdvance: perf.firstAdvance,
          rafP75: sorted[Math.floor(sorted.length * 0.75)],
          rafP95: sorted[Math.floor(sorted.length * 0.95)],
          rafMax: sorted.at(-1) ?? Infinity,
          rafCount: sorted.length,
          // Long tasks that ran during the five seconds after the click, not during page load.
          longTaskMax: Math.max(
            0,
            ...perf.longTasks
              .filter((task) => task.startTime + task.duration > perf.start)
              .map((task) => task.duration),
          ),
        };
      });
      const after = await cdp.send('Performance.getMetrics');
      await cdp.send('Tracing.end');
      await traced;
      const cpu = mainThreadCpu(events); // → { taskCpuMs, busyShare }
      const metric = (metrics: { name: string; value: number }[], name: string) =>
        metrics.find((m) => m.name === name)?.value ?? 0;
      console.log(
        JSON.stringify({
          ...result,
          ...cpu,
          scriptSeconds:
            metric(after.metrics, 'ScriptDuration') - metric(before.metrics, 'ScriptDuration'),
          taskSeconds:
            metric(after.metrics, 'TaskDuration') - metric(before.metrics, 'TaskDuration'),
          cpuThrottle: 4,
          follow,
          url: new URL(page.url()).origin,
        }),
      );
      await page.keyboard.press('k');
      return { ...result, ...cpu };
    };

    // The first, cold play must start promptly, never stall and keep up its cadence. Wall-clock
    // frame and task times are logged above, not asserted: a busy host moves them.
    const first = await sample();
    expect(first.firstAdvance).toBeGreaterThan(0);
    expect(first.firstAdvance).toBeLessThan(1000);
    expect(first.taskCpuMs).toBeLessThan(TASK_CPU_MS);
    expect(first.busyShare).toBeLessThan(BUSY_SHARE);
  });
}

for (const cpuThrottle of [4, 1]) {
  test(`rewind readouts stay bounded while transport keeps seeking at every speed${cpuThrottle === 1 ? ' without CPU throttling' : ''}`, async ({
    page,
  }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottle });
    await page.goto(process.env.PERF_URL || (process.env.CI ? 'http://127.0.0.1:5173' : '/'));
    await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
    const playhead = page.getByRole('slider', { name: 'Timeline playhead' });
    for (const presses of [1, 2, 3]) {
      await playhead.fill('330');
      await page.locator('.app-header').click({ position: { x: 4, y: 4 } });
      for (let press = 0; press < presses; press++) await page.keyboard.press('j');
      const speed = 2 ** (presses - 1);
      await expect(page.getByTestId('transport-state')).toHaveText(`Rewinding · ${speed}×`);
      const sample = await page.getByTestId('timecode').evaluate(async (readout) => {
        let changes = 0;
        const observer = new MutationObserver(() => changes++);
        observer.observe(readout, { subtree: true, childList: true, characterData: true });
        const start = performance.now();
        await new Promise((resolve) => setTimeout(resolve, 1500));
        observer.disconnect();
        return { changes, elapsed: performance.now() - start };
      });
      await page.keyboard.press('k');
      await expect(page.getByTestId('transport-state')).toHaveText('Paused');
      const held = Number(await playhead.inputValue());
      expect(held).toBeLessThan(330 - 30 * speed);
      expect(held).toBeGreaterThan(0);
      expect(sample.changes).toBeGreaterThan(5);
      // One in-flight paint may straddle the observation window.
      expect(sample.changes).toBeLessThanOrEqual(Math.ceil(sample.elapsed / 100) + 1);
      await expect
        .poll(() =>
          page
            .locator('[data-testid="camera-mask"] video:visible')
            .evaluate((video: HTMLVideoElement) => Math.round(video.currentTime * 30)),
        )
        .toBe(held);
      console.log(JSON.stringify({ ...sample, speed, held, cpuThrottle }));
    }
  });
}
