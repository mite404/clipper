// Recomputes PWTEST_SHARD_WEIGHTS in .github/workflows/ci.yml from measured test times.
//
// 1. Time a full serial run (about an hour):
//    CI=1 PLAYWRIGHT_JSON_OUTPUT_NAME=timings.json bun run test:ui --workers=1 --reporter=json
// 2. bun run shard:weights timings.json [shards=6]
//
// Prints the weights, then each shard's estimated minutes with these weights and with equal
// shards, and whether every test lands in exactly one shard. Paste the weights into ci.yml.
//
// Playwright cuts its test-group order into contiguous shards sized by PWTEST_SHARD_WEIGHTS, read
// as test counts and rescaled to the current total, so coverage never depends on the weights.
// This file is also the --list reporter that prints that order.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);
const cli = path.resolve(path.dirname(self), '../node_modules/@playwright/test/cli.js');

// project|file:line|title, the key shared by the timings file and the listings.
const id = (project, file, line, title) => `${project}|${file}:${line}|${title}`;
const fileOf = (key) => key.split('|')[1].replace(/:\d+$/, '');
const walk = (suite) => [...(suite.specs || []), ...(suite.suites || []).flatMap(walk)];
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;

// Lists tests without running them; CI=1 so the config matches CI. The JSON reporter's output
// variables are dropped so a listing goes to stdout and never overwrites the timings file.
const baseEnv = { ...process.env };
delete baseEnv.PLAYWRIGHT_JSON_OUTPUT_NAME;
delete baseEnv.PLAYWRIGHT_JSON_OUTPUT_FILE;
const playwright = (args, env = {}) =>
  execFileSync(process.execPath, [cli, 'test', '--list', ...args], {
    encoding: 'utf8',
    env: { ...baseEnv, CI: '1', ...env },
    maxBuffer: 1 << 28,
  });

// Seconds per test id from a JSON report → Map<string, number>; listed-only tests are skipped.
function readTimings(file) {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  const seconds = new Map();
  for (const spec of report.suites.flatMap(walk))
    for (const t of spec.tests)
      if (t.results.length)
        seconds.set(
          id(t.projectName, spec.file, spec.line, spec.title),
          t.results.reduce((s, r) => s + r.duration, 0) / 1000,
        );
  if (![...seconds.values()].some((v) => v > 0))
    throw new Error(`${file} has no measured test times; pass the report of a timed run`);
  return seconds;
}

// Tests missing from the timings get their file's mean, or the suite's mean for a new file.
function estimator(seconds) {
  const measured = [...seconds];
  const overall = mean(measured.map(([, v]) => v));
  const byFile = Map.groupBy(measured, ([key]) => fileOf(key));
  const fileMean = new Map([...byFile].map(([f, xs]) => [f, mean(xs.map(([, v]) => v))]));
  return (key) => seconds.get(key) ?? fileMean.get(fileOf(key)) ?? overall;
}

/**
 * Groups listed tests the way Playwright's sharding does: a project's tests by worker hash (first
 * seen), then by file. Shards cut only between groups.
 * @param lines `key<TAB>workerHash` lines from {@link ShardOrderReporter}, in listing order.
 * @param estimate Seconds for a test key.
 * @returns Groups in shard order, each with its test count and estimated seconds.
 */
export function groupsInShardOrder(lines, estimate) {
  const tests = lines.map((line) => {
    const [key, hash] = line.split('\t');
    return { key, scope: `${key.split('|')[0]}|${hash}`, file: fileOf(key) };
  });
  const firstSeen = new Map();
  tests.forEach((t, i) => firstSeen.has(t.scope) || firstSeen.set(t.scope, i));
  tests.sort((a, b) => firstSeen.get(a.scope) - firstSeen.get(b.scope)); // stable within a scope
  const groups = [];
  for (const t of tests) {
    const last = groups.at(-1);
    if (last && last.scope === t.scope && last.file === t.file) {
      last.count++;
      last.time += estimate(t.key);
    } else groups.push({ scope: t.scope, file: t.file, count: 1, time: estimate(t.key) });
  }
  return groups;
}

/**
 * Splits groups into contiguous shards of near-equal time: shard k closes once its time is nearer
 * k/N of the total than it would be with the next group.
 * @returns Each shard's test count, the PWTEST_SHARD_WEIGHTS values.
 */
export function cut(groups, shards) {
  const total = groups.reduce((s, g) => s + g.time, 0);
  const weights = Array(shards).fill(0);
  let k = 0;
  let running = 0;
  for (const g of groups) {
    const target = (total * (k + 1)) / shards;
    if (
      k < shards - 1 &&
      running > 0 &&
      Math.abs(running - target) < Math.abs(running + g.time - target)
    )
      k++;
    weights[k] += g.count;
    running += g.time;
  }
  return weights;
}

// Lists each shard as CI will run it → { minutes: string[], once: boolean }
function check(weights, shards, projects, estimate, allKeys) {
  const seen = [];
  const minutes = [];
  for (let s = 1; s <= shards; s++) {
    const listing = JSON.parse(
      playwright(['--reporter=json', `--shard=${s}/${shards}`, ...projects], {
        PWTEST_SHARD_WEIGHTS: weights,
      }),
    );
    let time = 0;
    for (const spec of listing.suites.flatMap(walk))
      for (const t of spec.tests) {
        const key = id(t.projectName, spec.file, spec.line, spec.title);
        seen.push(key);
        time += estimate(key);
      }
    minutes.push((time / 60).toFixed(1));
  }
  return { minutes, once: JSON.stringify(seen.sort()) === JSON.stringify([...allKeys].sort()) };
}

/** Playwright reporter: prints each listed test as `key<TAB>workerHash` in sharding order. */
export default class ShardOrderReporter {
  onBegin(config, root) {
    for (const project of root.suites)
      for (const t of project.allTests()) {
        const file = path.relative(config.rootDir, t.location.file);
        console.log(`${id(project.title, file, t.location.line, t.title)}\t${t._workerHash}`);
      }
  }
  printsToStdio() {
    return true;
  }
}

function main() {
  const [timingsFile, shardsArg = '6'] = process.argv.slice(2);
  if (!timingsFile) throw new Error('usage: bun run shard:weights <timings.json> [shards=6]');
  const shards = Number(shardsArg);
  const seconds = readTimings(timingsFile);
  const estimate = estimator(seconds);
  const projects = JSON.parse(playwright(['--reporter=json']))
    .config.projects.map((p) => p.name)
    .filter((name) => name !== 'performance')
    .map((name) => `--project=${name}`);
  const lines = playwright([`--reporter=${self}`, ...projects])
    .trim()
    .split('\n');
  const keys = lines.map((line) => line.split('\t')[0]);
  const weights = cut(groupsInShardOrder(lines, estimate), shards).join(':');

  const missing = keys.filter((key) => !seconds.has(key)).length;
  console.error(`${keys.length} tests, ${missing} without a measured time`);
  console.log(weights);
  for (const w of [weights, '']) {
    const { minutes, once } = check(w, shards, projects, estimate, keys);
    console.error(
      `${w || 'equal'}: shard minutes ${minutes.join(' / ')}; every test exactly once: ${once}`,
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === self) main();
