import { z } from 'zod';

export const MAX_INSTRUCTIONS = 4000;
export const MAX_NOTE = 400;
export const MAX_NOTES = 32;
export const MEMORY_TOOL = 'agent_memory';
export const AGENT_SETTINGS = 'agent-harness:agent-settings';
const id = z.string().min(1).max(200);
const revision = z.number().int().nonnegative();
const text = z.string().trim().min(1).max(MAX_NOTE);
const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export const settingsSchema = z
  .object({
    instructions: z.string().max(MAX_INSTRUCTIONS),
    revision,
  })
  .strict();
const entry = z.object({
  key,
  text,
  revision,
  sourceThreadId: id,
  updatedAt: z.string(),
  author: z.enum(['agent', 'user']),
});
const memory = z.object({ notes: z.array(entry), history: z.array(entry) });
const target = z.object({ threadId: id, projectId: id }).strict();
const profile = z.object({
  title: z.string(),
  kind: z.enum(['pm', 'chief']),
  settings: settingsSchema,
  memory,
  goalCount: z.number().int().nonnegative(),
});
export const agentMethods = {
  agentRead: { input: target, output: profile },
  agentSave: { input: target.extend({ settings: settingsSchema }), output: settingsSchema },
  agentEditNote: { input: target.extend({ key, revision, text: text.nullable() }), output: memory },
};
export const memoryRequest = z
  .object({
    operation: z.enum(['search', 'save', 'forget']),
    query: z.string().max(200).optional(),
    key: key.optional(),
    text: text.optional(),
    revision: revision.optional(),
  })
  .strict();

export type Target = z.infer<typeof target>;
export type Settings = z.infer<typeof settingsSchema>;
export type Profile = z.infer<typeof profile>;
export type Entry = z.infer<typeof entry>;
