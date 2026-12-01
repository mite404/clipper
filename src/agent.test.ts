import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  agentName,
  connectSession,
  disconnectSession,
  getSession,
  noteSessionCall,
  runRequest,
  subscribeSession,
  timelineLines,
  toolsFor,
  type ToolRunner,
} from './agent';
import type { Asset } from './media';
import type { Clip } from './timeline-model';

const provider = { baseUrl: 'https://openrouter.ai/api/v1/', model: 'm', key: 'sk' };
const reply = (message: object) => new Response(JSON.stringify({ choices: [{ message }] }));

afterEach(() => vi.unstubAllGlobals());

describe('timelineLines', () => {
  it('moves source-time lines to timeline time and cuts them to the clip', () => {
    // Plays source 2-6 s at timeline 10-14 s.
    const clip = { id: 'a', assetId: 's', track: 'camera', start: 300, duration: 120, offset: 60 };
    const asset = {
      id: 's',
      transcript: {
        model: 'w',
        segments: [
          { start: 0, end: 1, text: 'before' },
          { start: 1.5, end: 3, text: ' hello ' },
          { start: 5, end: 8, text: 'tail' },
        ],
      },
    };
    expect(timelineLines([clip as Clip], [asset as unknown as Asset], () => 'A')).toEqual([
      { clip: 'A', start: 10, end: 11, text: 'hello' },
      { clip: 'A', start: 13, end: 14, text: 'tail' },
    ]);
  });
});

describe('timelineLines at a speed', () => {
  it('puts each line where a retimed clip plays it, and cuts it to the source the clip keeps', () => {
    // 2x: source 2 to 6 s plays in timeline 10 to 12 s.
    const clip = {
      id: 'a',
      assetId: 's',
      track: 'camera',
      start: 300,
      duration: 60,
      offset: 60,
      speed: 2,
    };
    const asset = {
      id: 's',
      transcript: {
        model: 'w',
        segments: [
          { start: 1.5, end: 3, text: ' hello ' },
          { start: 5, end: 8, text: 'tail' },
        ],
      },
    };
    expect(timelineLines([clip as Clip], [asset as unknown as Asset], () => 'A')).toEqual([
      { clip: 'A', start: 10, end: 10.5, text: 'hello' },
      { clip: 'A', start: 11.5, end: 12, text: 'tail' },
    ]);
  });
});

describe('timelineLines at the end of a retimed clip', () => {
  it('stops at the clip: 85 source frames at 4x are 21 frames, 0.7 s, never 0.71', () => {
    const clip = {
      id: 'a',
      assetId: 's',
      track: 'camera',
      start: 0,
      duration: 21,
      offset: 0,
      speed: 4,
      sourceEnd: 85,
    };
    const asset = {
      id: 's',
      transcript: {
        model: 'w',
        segments: [
          { start: 80 / 30, end: 3, text: 'tail' },
          { start: 2.8, end: 2.9, text: 'sliver' },
        ],
      },
    };
    // The sliver starts a frame short of the end and shrinks to nothing, so it is dropped.
    expect(timelineLines([clip as Clip], [asset as unknown as Asset], () => 'A')).toEqual([
      { clip: 'A', start: 0.67, end: 0.7, text: 'tail' },
    ]);
  });
});

describe('timelineLines rounding', () => {
  it('drops a line that rounds to an empty range: 2.79 to 3 s on 85 frames at 4x', () => {
    const clip = {
      id: 'a',
      assetId: 's',
      track: 'camera',
      start: 0,
      duration: 21,
      offset: 0,
      speed: 4,
      sourceEnd: 85,
    };
    const asset = {
      id: 's',
      transcript: { model: 'w', segments: [{ start: 2.79, end: 3, text: 'x' }] },
    };
    expect(timelineLines([clip as Clip], [asset as unknown as Asset], () => 'A')).toEqual([]);
  });
});

describe('session', () => {
  afterEach(() => disconnectSession());

  it('names an agent from its model id', () => {
    expect(agentName('anthropic/claude-sonnet-5.5')).toBe('Claude Sonnet 5.5');
    expect(agentName('llama3.2')).toBe('Llama3.2');
  });

  it('counts calls live from connect to disconnect and notifies listeners', () => {
    const seen: (number | null)[] = [];
    const stop = subscribeSession(() => seen.push(getSession()?.calls ?? null));
    expect(getSession()).toBeNull();
    connectSession('Claude Sonnet 5.5');
    noteSessionCall();
    noteSessionCall();
    expect(getSession()).toEqual({ name: 'Claude Sonnet 5.5', calls: 2 });
    disconnectSession();
    noteSessionCall();
    expect(getSession()).toBeNull();
    expect(seen).toEqual([0, 1, 2, null]);
    stop();
  });
});

describe('runRequest', () => {
  it('offers the transcript tool only when opted in', () => {
    expect(toolsFor(false).map((t) => t.function.name)).not.toContain('transcript');
    expect(toolsFor(true).map((t) => t.function.name)).toContain('transcript');
  });

  it('runs tool calls until the model answers, and reports a tool error to the model', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        reply({
          role: 'assistant',
          content: null,
          tool_calls: [{ id: '1', type: 'function', function: { name: 'act', arguments: '{}' } }],
        }),
      )
      .mockResolvedValueOnce(reply({ role: 'assistant', content: ' Cut it. ' }));
    vi.stubGlobal('fetch', fetch);
    const run = vi.fn<ToolRunner>().mockRejectedValue(new Error('refused'));
    const words = await runRequest(
      provider,
      'cut',
      { transcript: false, run, onStep: () => {} },
      new AbortController().signal,
    );
    expect(words).toBe('Cut it.');
    expect(fetch.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/chat/completions');
    const second = JSON.parse(fetch.mock.calls[1][1]?.body as string) as {
      messages: { role: string; content: string }[];
    };
    expect(second.messages.at(-1)).toMatchObject({ role: 'tool', content: '{"error":"refused"}' });
  });

  it('surfaces the provider error message', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ error: { message: 'Bad key' } }), { status: 401 }),
        ),
    );
    await expect(
      runRequest(
        provider,
        'cut',
        { transcript: false, run: vi.fn<ToolRunner>(), onStep: () => {} },
        new AbortController().signal,
      ),
    ).rejects.toThrow('Bad key');
  });
});
