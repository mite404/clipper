import path from 'node:path';
import { fileURLToPath } from 'node:url';
import base from '../../../../playwright.config.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const journey = process.env.VERIFY_JOURNEY;
const build = process.env.VERIFY_BUILD_DIR;
const servers = [];
if (['export', 'slides', 'authoring', 'all'].includes(journey))
  servers.push({
    command: `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${new URL(process.env.BASE_URL).port} --strictPort`,
    url: process.env.BASE_URL,
    cwd: root,
    reuseExistingServer: false,
  });
// Each preview serves this run's own build, so overlapping runs never share output files.
for (const [enabled, url, directory, mode = ''] of [
  [process.env.VERIFY_PRODUCTION === '1', process.env.PERF_URL, 'editor'],
  [['storybook', 'publish', 'all'].includes(journey), process.env.STORYBOOK_URL, 'storybook'],
  [['publish', 'all'].includes(journey), process.env.SHARE_URL, 'share', ' --mode share'],
]) {
  if (enabled)
    servers.push({
      command: `node node_modules/vite/bin/vite.js preview${mode} --host 127.0.0.1 --port ${new URL(url).port} --strictPort --outDir ${JSON.stringify(path.join(build, directory))}`,
      url,
      cwd: root,
      reuseExistingServer: false,
    });
}

export default {
  ...base,
  testDir: path.join(root, 'tests'),
  forbidOnly: true,
  retries: 0,
  projects: base.projects,
  webServer: servers,
  use: {
    ...base.use,
    baseURL: process.env.BASE_URL,
    deviceScaleFactor: 2,
    trace: 'on',
    screenshot: 'on',
    // 'retain-on-failure' still runs an ffmpeg encoder in every test, and Close context waits on it with
    // no timeout: one that finished input and never exited ended a run at the 30s test timeout. The
    // trace and the final screenshot stay as the failure evidence.
    video: 'off',
  },
};
