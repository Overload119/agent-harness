import { chmod, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  exportHarnessSkills,
  exportPluginSkillNames,
  exportStandingInstructions,
  exportPortableSkills,
} from './export-skills';

const rootDir = path.resolve(import.meta.dir, '..');
const setup = path.join(rootDir, 'bin', 'setup');
const shebang = '#!/usr/bin/env bun';

await exportPluginSkillNames(await exportHarnessSkills());
await exportPortableSkills();
await exportStandingInstructions();

const result = await Bun.build({
  entrypoints: [path.join(rootDir, 'src', 'cli.ts')],
  format: 'esm',
  minify: true,
  sourcemap: 'none',
  target: 'bun',
  bundle: true,
  write: false,
});
if (!result.success || result.outputs.length !== 1) {
  throw new AggregateError(result.logs, 'Failed to build bin/setup');
}
const source = await result.outputs[0].text();
const body = source.startsWith(shebang) ? source.slice(shebang.length).replace(/^\r?\n/, '') : source;
await writeFile(setup, `${shebang}\n\n${body}`, 'utf8');
await chmod(setup, 0o755);
console.log('Built bin/setup');
