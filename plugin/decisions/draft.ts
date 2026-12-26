import { useCallback, useEffect, useRef, useState } from 'react';
import { readStored, removeStored, storedKeys, writeStored } from '../browser-store';

/**
 * What the user typed or picked in one open decision or product review card
 * and has not sent. The card's React state is lost on a plugin reload, a
 * window reload, and each time the card is unmounted (another thread, another
 * view), so the card writes it here on every change and reads it when it
 * mounts.
 *
 * It is kept in `localStorage`, one entry per decision ID, so it also survives
 * a restart of BB. An entry is removed when the answer is sent, when the item
 * is dismissed, and by `pruneDecisionDrafts` once the item is no longer open.
 */
export interface DecisionDraft {
  text: string;
  /** The label of the picked option in a decision card. The label, not the position, so a draft never picks another option. */
  option: string | null;
  /** How many images were attached when this was saved. Image files are not kept. */
  images: number;
  /** Images lost by earlier restores that the user has not replaced yet. */
  lostImages: number;
}

const PREFIX = 'agent-harness:decision-draft:';
/** Shown in a card when the browser refused to store its unsent text. Typing and sending still work. */
export const UNSAVED_DRAFT =
  'This browser could not save your unsent text, so a reload would lose it. Sending still works.';
const count = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0);

export function readDecisionDraft(id: string): DecisionDraft | null {
  const stored = readStored<Partial<DecisionDraft> | null>('local', PREFIX + id, null);
  if (!stored || typeof stored !== 'object') return null;
  return {
    text: typeof stored.text === 'string' ? stored.text : '',
    option: typeof stored.option === 'string' ? stored.option : null,
    images: count(stored.images),
    lostImages: count(stored.lostImages),
  };
}

/** False when the browser could not store the draft. A draft with nothing in it removes the entry. */
export function saveDecisionDraft(id: string, draft: DecisionDraft): boolean {
  if (!draft.text && draft.option === null && !draft.images && !draft.lostImages) {
    removeStored('local', PREFIX + id);
    return true;
  }
  return writeStored('local', PREFIX + id, draft);
}

export function clearDecisionDraft(id: string) {
  removeStored('local', PREFIX + id);
}

/** Removes the draft of every item that is not open any more: answered in another window, by an agent, or withdrawn. */
export function pruneDecisionDrafts(openIds: ReadonlySet<string>) {
  for (const key of storedKeys('local', PREFIX)) if (!openIds.has(key.slice(PREFIX.length))) removeStored('local', key);
}

/**
 * What a dismissed review card held, kept in memory until Undo puts the item back and its card mounts again.
 * `localStorage` cannot hold image files, and the Decisions tab removes the stored draft of an item that is not open.
 */
const handedBack = new Map<string, { text: string; files: File[]; lostImages: number }>();
export function handBackDraft(id: string, held: { text: string; files: File[]; lostImages: number }) {
  handedBack.set(id, held);
}
export function dropHandedBackDraft(id: string) {
  handedBack.delete(id);
}

/**
 * One card's draft. `initial` is what was stored when the card mounted, or what Undo handed back;
 * `files` are the image files Undo handed back, and are empty otherwise.
 * `save` stores the card's current state and never throws; `saved` is false
 * after a save the browser refused. `clear` removes the entry and stops later
 * saves, for the moment between a sent answer and the card going away;
 * `reopen` lets saves through again.
 */
export function useDecisionDraft(id: string) {
  const [back] = useState(() => handedBack.get(id));
  const [initial] = useState(() =>
    back ? { text: back.text, option: null, images: 0, lostImages: back.lostImages } : readDecisionDraft(id),
  );
  // Removed after the mount, not while rendering: a render can run twice.
  useEffect(() => {
    if (back) handedBack.delete(id);
  }, [id]);
  const [saved, setSaved] = useState(true);
  const closed = useRef(false);
  // A save or a clear by a mounted card is newer than anything handed back, so the handed-back copy goes.
  const save = useCallback(
    (draft: DecisionDraft) => {
      if (!closed.current) {
        handedBack.delete(id);
        setSaved(saveDecisionDraft(id, draft));
      }
    },
    [id],
  );
  const clear = useCallback(() => {
    closed.current = true;
    handedBack.delete(id);
    clearDecisionDraft(id);
    setSaved(true);
  }, [id]);
  /** Saves work again after `clear`, for a card that is still mounted when its dismissal is undone. */
  const reopen = useCallback(() => {
    closed.current = false;
  }, []);
  return { initial, files: back?.files ?? [], saved, save, clear, reopen };
}
