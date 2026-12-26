import { expect, test } from 'bun:test';
import { cp } from 'node:fs/promises';
import path from 'node:path';
import { createRepoFixture } from '../support/fixtures';

test('bundled setup installs without a build step or a memory CLI', async () => {
  const source = await createRepoFixture('ah-bundle-');
  const target = await createRepoFixture('ah-destination-');
  try {
    const root = path.resolve(import.meta.dir, '../..');
    const setup = source.filePath('bin/setup');
    await cp(path.join(root, 'bin/setup'), setup);
    await source.writeText('skills/ah-example/SKILL.md.liquid', 'Sample {{ path }}');
    const result = Bun.spawnSync([process.execPath, setup, '--yes', '--overwrite'], {
      cwd: target.rootDir,
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, HOME: target.rootDir, PATH: '' },
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(await Bun.file(target.filePath('.agents/skills/example/SKILL.md')).text()).toBe('Sample .agent-harness');
    expect(await Bun.file(target.filePath('.agent-harness/bin/ah-memory')).exists()).toBe(false);
  } finally {
    await source.cleanup();
    await target.cleanup();
  }
});
