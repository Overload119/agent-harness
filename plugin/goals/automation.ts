import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';

const execute = promisify(execFile);

/** Runs `bb automation <args> --json` and returns the parsed JSON. Injectable so tests never start a process. */
export type RunAutomation = (args: string[]) => Promise<unknown>;

/**
 * The BB automation CLI, run on the BB server. Only the one-time goals migration uses it, to pause the brief
 * schedule that Agent Harness 0.4 created. No shell, no inherited thread or project context, and a 30 s limit.
 */
export const runAutomation: RunAutomation = async (args) => {
  const environment = { ...process.env };
  delete environment.BB_THREAD_ID;
  delete environment.BB_PROJECT_ID;
  let stdout: string;
  try {
    ({ stdout } = await execute(process.env.BB_CLI || 'bb', ['automation', ...args, '--json'], {
      env: environment,
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
    }));
  } catch (cause) {
    throw new Error(`bb automation ${args[0]} failed: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch {
    throw new Error(`bb automation ${args[0]} returned invalid JSON.`);
  }
  if (value && typeof value === 'object' && 'ok' in value && value.ok === false)
    throw new Error(`BB rejected bb automation ${args[0]}.`);
  return value;
};

const automationSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    execution: z.object({ prompt: z.string().optional() }).passthrough().optional(),
  })
  .passthrough();

/** The name and prompt prefix Agent Harness 0.4 gave the schedule it created. */
export const OLD_AUTOMATION_NAME = (owner: string) => `Agent Harness goals (${owner})`;
export const OLD_PROMPT_PREFIX = 'Agent Harness workflow';

/**
 * Pause the goals brief schedule that Agent Harness 0.4 created, once, during the migration. It is paused only when
 * `show` proves it is the harness's own: its 0.4 name, or its 0.4 prompt prefix. It is never deleted. Returns what
 * happened, as one line for the log; a failure never throws, so the migration still completes.
 */
export async function pauseOldAutomation(
  run: RunAutomation,
  automationId: string,
  projectId: string | null,
  owner: string | null,
) {
  const where = `automation ${automationId}${projectId ? ` in project ${projectId}` : ''}`;
  const keep = (reason: string) => ({
    paused: false,
    message: `Agent Harness no longer schedules goal briefs, and could not pause ${where}: ${reason}. Pause or delete it in BB Automations.`,
  });
  if (!projectId) return keep('the old setup did not record its project');
  let item;
  try {
    item = automationSchema.parse(await run(['show', automationId, '--project', projectId]));
  } catch (cause) {
    return keep(cause instanceof Error ? cause.message : String(cause));
  }
  const named = owner !== null && item.name === OLD_AUTOMATION_NAME(owner);
  const prompted = item.execution?.prompt?.startsWith(OLD_PROMPT_PREFIX) ?? false;
  if (!named && !prompted)
    return keep(`it is named "${item.name}" and its prompt is not the harness's, so it may not be the harness's own`);
  try {
    await run(['pause', automationId, '--project', projectId]);
  } catch (cause) {
    return keep(cause instanceof Error ? cause.message : String(cause));
  }
  return {
    paused: true,
    message: `Agent Harness no longer schedules goal briefs, so it paused ${where}. Delete it in BB Automations when you no longer need it.`,
  };
}
