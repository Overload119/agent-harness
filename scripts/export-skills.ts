import { rm } from 'node:fs/promises';
import path from 'node:path';
import { listSkillDirectories, writeSkillDirectory } from '../src/setup/skills';
import { TEMPLATE_VARIABLES } from '../src/setup/constants';
import { renderTemplateFile } from '../src/setup/template';

// This selection is exported separately for skills-only installation.
export const PORTABLE_SKILLS = [
  'be-ambitious',
  'completion-focus',
  'decisions',
  'explain-inline',
  'handoff',
  'plain-communication',
  'premortem',
  'r-plan',
  'r-teach',
  'restate',
  'side-chats',
  'sync-harness',
  'taste',
  'thread-routing',
  'unsure',
  'user-scenarios',
  'working-artifacts',
  'weekly-goals-brief',
] as const;

const rootDir = path.resolve(import.meta.dir, '..');

/**
 * The Mermaid helper ships as one bundled file, so the skill runs in a project with no `node_modules`.
 * Bun's bundler names and lays out the code it emits itself, so two Bun releases produce two different
 * files for the same input. That makes the committed bundle reproducible only when it is *reused*, never
 * when it is rebuilt: a build on another Bun would otherwise dirty the tree for every contributor and
 * fail the distribution test. So the bundle is treated as a versioned build product with a stamp of the
 * inputs it was built from, and it is rebuilt only when those inputs change.
 */
export const MERMAID_SKILL = 'ah-mermaid';
export const MERMAID_SCRIPT = 'scripts/render-mermaid.ts';
export const MERMAID_STAMP = `${MERMAID_SCRIPT}.build.json`;

/** What a committed Mermaid bundle was built from: its inputs' hash, and the Bun that emitted it. */
export type SkillBundleStamp = { source: string; bun: string };

/**
 * The hash of everything that changes the Mermaid bundle: the script and the dependency tree `bun.lock`
 * pins. A Bun upgrade alone does not change it, so it never rebuilds a bundle that is already current.
 */
export async function mermaidBundleSourceId(): Promise<string> {
  const hasher = new Bun.CryptoHasher('sha256');
  hasher.update(await Bun.file(path.join(rootDir, 'skills', MERMAID_SKILL, MERMAID_SCRIPT)).text());
  hasher.update('\0');
  hasher.update(await Bun.file(path.join(rootDir, 'bun.lock')).text());
  return hasher.digest('hex');
}

async function readCommittedBundle(outputDir: string): Promise<{ bundle: string; stamp: SkillBundleStamp } | null> {
  const scriptPath = path.join(outputDir, MERMAID_SKILL, MERMAID_SCRIPT);
  const stampPath = path.join(outputDir, MERMAID_SKILL, MERMAID_STAMP);
  if (!(await Bun.file(scriptPath).exists()) || !(await Bun.file(stampPath).exists())) return null;
  const stamp = (await Bun.file(stampPath).json()) as SkillBundleStamp;
  if (!stamp.source || !stamp.bun) return null;
  return { bundle: await Bun.file(scriptPath).text(), stamp };
}

/**
 * Writes the Mermaid bundle for one export. A bundle whose stamp matches the current inputs is reused as
 * it stands, which keeps a build on any Bun version free of drift. `AH_REBUILD_SKILL_BUNDLES=1` forces a
 * rebuild, which is what a maintainer needs after changing the renderer or a dependency it bundles.
 */
async function writeMermaidBundle(
  outputDir: string,
  previous: { bundle: string; stamp: SkillBundleStamp } | null,
): Promise<void> {
  const target = path.join(outputDir, MERMAID_SKILL, MERMAID_SCRIPT);
  const stampPath = path.join(outputDir, MERMAID_SKILL, MERMAID_STAMP);
  const source = await mermaidBundleSourceId();
  if (previous?.stamp.source === source && process.env.AH_REBUILD_SKILL_BUNDLES !== '1') {
    await Bun.write(target, previous.bundle);
    await Bun.write(stampPath, `${JSON.stringify(previous.stamp, null, 2)}\n`);
    return;
  }
  const bundle = await Bun.build({
    entrypoints: [path.join(rootDir, 'skills', MERMAID_SKILL, MERMAID_SCRIPT)],
    target: 'bun',
    format: 'esm',
    minify: true,
  });
  if (!bundle.success) throw new Error(`Mermaid bundle failed: ${bundle.logs.join('\n')}`);
  await Bun.write(target, await bundle.outputs[0].text());
  await Bun.write(stampPath, `${JSON.stringify({ source, bun: Bun.version }, null, 2)}\n`);
}

/** Renders every skill for the plugin and returns their frontmatter names in folder order. */
export async function exportHarnessSkills(outputDir = path.join(rootDir, 'dist', 'plugin-skills')): Promise<string[]> {
  const committed = await readCommittedBundle(outputDir);
  await rm(outputDir, { recursive: true, force: true });
  const names: string[] = [];
  for (const sourceDir of await listSkillDirectories(path.join(rootDir, 'skills'))) {
    const rendered = await renderTemplateFile(path.join(sourceDir, 'SKILL.md.liquid'), TEMPLATE_VARIABLES);
    const metadata = Bun.YAML.parse(rendered.match(/^---\n([\s\S]*?)\n---/)![1]) as { name: string };
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(metadata.name)) throw new Error(`Invalid skill name in ${sourceDir}`);
    names.push(metadata.name);
    const target = path.join(outputDir, metadata.name);
    await writeSkillDirectory(sourceDir, target, TEMPLATE_VARIABLES);
  }
  if (names.includes(MERMAID_SKILL)) await writeMermaidBundle(outputDir, committed);
  return names;
}

// `bb.agents.configure` selects skills by name, and a skill it leaves out reaches no thread, so the server needs the full list.
export async function exportPluginSkillNames(names: string[]): Promise<void> {
  await Bun.write(
    path.join(rootDir, 'src', 'plugin', 'skills.ts'),
    `// Generated by scripts/export-skills.ts from the skills/ folder.\nexport const PLUGIN_SKILLS: readonly string[] = ${JSON.stringify(names)};\n`,
  );
}

export async function exportStandingInstructions(): Promise<void> {
  const instructions = await Bun.file(path.join(rootDir, 'instructions', 'AGENTS.md')).text();
  if (instructions.length > 4096) throw new Error("Standing instructions exceed BB's 4096-character limit.");
  await Bun.write(
    path.join(rootDir, 'src', 'plugin', 'instructions.ts'),
    `// Generated by scripts/export-skills.ts; edit instructions/AGENTS.md.\nexport const STANDING_INSTRUCTIONS = ${JSON.stringify(instructions)};\n`,
  );
}

export async function exportPortableSkills(outputDir = path.join(rootDir, 'dist', 'skills')): Promise<void> {
  // This directory contains generated exports only; remove obsolete skills too.
  await rm(outputDir, { recursive: true, force: true });
  for (const name of PORTABLE_SKILLS) {
    await writeSkillDirectory(path.join(rootDir, 'skills', `ah-${name}`), path.join(outputDir, name), {});
  }
}

if (import.meta.main) {
  await exportPluginSkillNames(await exportHarnessSkills());
  await exportPortableSkills();
  await exportStandingInstructions();
  console.log(`Exported ${PORTABLE_SKILLS.length} portable skills to dist/skills`);
}
