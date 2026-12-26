import { createHash } from 'node:crypto';
import type { BbPluginApi } from '@get-bb/plugin-sdk';
import { pageFileError } from './segments';

/**
 * A page may be at most this many UTF-8 bytes. An explain-inline page from
 * this harness embeds its Mermaid renderer and is about 420 KB, so the limit
 * leaves room for one with a few figures.
 */
export const PAGE_MAX_BYTES = 1_000_000;

type PageSdk = Pick<BbPluginApi['sdk'], 'threads' | 'files'>;

/**
 * Read one HTML page from a thread's storage, on the machine that holds that
 * storage. The path rules are `pageFileError`'s; a page that breaks them, is
 * missing, is not UTF-8, or is too large is refused with the reason. `name`
 * is what the errors call the page, and `hint` says how to fix a missing one.
 */
export async function readStoragePage(
  sdk: PageSdk,
  threadId: string,
  file: string,
  signal?: AbortSignal,
  { name = 'page', hint = 'Render the page in that thread first.' }: { name?: string; hint?: string } = {},
) {
  const refused = pageFileError(file);
  if (refused) throw new Error(`The ${name} ${file} cannot be shown: ${refused}.`);
  const location = await sdk.threads.storageLocation({ threadId });
  const root = location.storageRootPath.replace(/[\\/]+$/, '');
  let read;
  try {
    read = await sdk.files.read({
      path: `${root}/${file}`,
      rootPath: location.storageRootPath,
      hostId: location.hostId,
      signal,
    });
  } catch (cause) {
    throw new Error(
      `Could not read the ${name} ${file} from the thread storage of ${threadId} (${cause instanceof Error ? cause.message : String(cause)}). ${hint}`,
    );
  }
  if (read.contentEncoding !== 'utf8') throw new Error(`The ${name} ${file} is not UTF-8 text.`);
  const bytes = Buffer.byteLength(read.content, 'utf8');
  if (bytes > PAGE_MAX_BYTES)
    throw new Error(
      `The ${name} ${file} is ${bytes} bytes; the limit is ${PAGE_MAX_BYTES}. Split it into smaller pages.`,
    );
  return { html: read.content, sha256: createHash('sha256').update(read.content, 'utf8').digest('hex') };
}
