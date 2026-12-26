import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  experimental_useSidebarThreads as useSidebarThreads,
  useBbNavigate,
  useRealtime,
  useRpc,
} from '@get-bb/plugin-sdk/app';
import { PORTAL_SCOPE } from '../portal-scope';
import { GoalsPage } from '../goals/goals-view';
import { agentFamily, type AgentThread } from './identity';
import type { agentContract } from '../../server';
import {
  AGENT_SETTINGS,
  MAX_INSTRUCTIONS,
  MAX_NOTE,
  MAX_NOTES,
  type Entry,
  type Profile,
  type Target,
} from './contract';

export function useAgentMenu() {
  const { threads } = useSidebarThreads();
  return useMemo(
    () =>
      new Map<string, AgentThread>(
        threads.map((t) => [
          t.id,
          {
            id: t.id,
            title: t.title,
            projectId: t.projectId,
            parentThreadId: t.parentThreadId,
            forked: t.originKind === 'fork',
            unavailable: t.isHidden || t.isArchived,
          },
        ]),
      ),
    [threads],
  );
}

export function agentMenuItem(id: string, threads: Map<string, AgentThread>) {
  const thread = threads.get(id);
  const family = thread && agentFamily(thread, (key) => threads.get(key));
  if (!family || family.access === 'worker') return null;
  const { owner, access } = family;
  return {
    label: access === 'arm' ? 'Chief of Staff settings…' : 'Agent settings…',
    icon: 'Settings' as const,
    run: () => {
      window.dispatchEvent(
        new CustomEvent<Target>(AGENT_SETTINGS, { detail: { threadId: owner.id, projectId: owner.projectId } }),
      );
    },
  };
}

export function AgentOverlay() {
  const [target, setTarget] = useState<Target | null>(null);
  useEffect(() => {
    const open = (e: Event) => setTarget((e as CustomEvent<Target>).detail);
    window.addEventListener(AGENT_SETTINGS, open);
    return () => window.removeEventListener(AGENT_SETTINGS, open);
  }, []);
  return target && <AgentDialog key={target.threadId} target={target} close={() => setTarget(null)} />;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const tabs = ['Instructions', 'Memory', 'Goals'] as const;
function AgentDialog({ target, close }: { target: Target; close(): void }) {
  const rpc = useRpc<typeof agentContract>();
  const navigate = useBbNavigate();
  const [profile, setProfile] = useState<Profile>();
  const [draft, setDraft] = useState<Profile['settings']>();
  const [active, select] = useState<(typeof tabs)[number]>('Instructions');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [editing, edit] = useState<Entry>();
  const [forgetting, forget] = useState<Entry>();
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const next = await rpc.call('agentRead', target);
      if (ticket === latest.current) {
        setProfile(next);
        if (!next.goalCount) select((current) => (current === 'Goals' ? 'Instructions' : current));
      }
    } catch (e) {
      if (ticket === latest.current) setError(message(e));
    }
  }, [rpc, target]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useRealtime('agent-changed', (payload) => {
    if ((payload as { owner?: string })?.owner === target.threadId) void refresh();
  });
  useRealtime('goals-changed', () => {
    void refresh();
  });
  const settings = draft ?? profile?.settings;
  const askClose = () => {
    if (!busy) {
      if (draft || editing) setConfirmClose(true);
      else close();
    }
  };
  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await rpc.call('agentSave', { ...target, settings: draft });
      setProfile((p) => p && { ...p, settings: saved });
      setDraft(undefined);
      setConfirmClose(false);
      setNotice('Saved. A running session keeps its current instructions until it reloads.');
      void refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function saveNote(note: Entry, text: string | null) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const memory = await rpc.call('agentEditNote', { ...target, key: note.key, revision: note.revision, text });
      setProfile((p) => p && { ...p, memory });
      edit(undefined);
      forget(undefined);
      setNotice(text === null ? 'Memory removed.' : 'Memory updated.');
      void refresh();
    } catch (e) {
      setError(message(e));
      void refresh();
    } finally {
      setBusy(false);
    }
  }
  function byline(note: Entry) {
    return (
      <small>
        {note.author === 'user' ? 'Edited by you' : 'Learned'} · {new Date(note.updatedAt).toLocaleString()} ·{' '}
        <button
          type="button"
          className="ah-agent-link"
          onClick={() => navigate.toThread(note.sourceThreadId, { split: true })}
        >
          Source thread ↗
        </button>
      </small>
    );
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) askClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay {...PORTAL_SCOPE} className="ah-child-thread-backdrop" />
        <Dialog.Content
          {...PORTAL_SCOPE}
          className="ah-child-thread-dialog ah-agent"
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => {
            // The Goals editor uses Escape followed by Tab to leave the field.
            if (document.activeElement?.matches('.ah-agent .wg-editor')) e.preventDefault();
          }}
        >
          <header>
            <Dialog.Title className="ah-child-thread-title">{profile?.title ?? 'Agent settings'}</Dialog.Title>
            <button type="button" onClick={askClose} disabled={busy} aria-label="Close agent settings">
              ×
            </button>
          </header>
          <Dialog.Description className="ah-child-thread-description">
            Agent settings · Saved in this BB project, across worktrees.
          </Dialog.Description>
          {error && <p role="alert">{error}</p>}
          {!profile && !error && <p>Loading settings…</p>}
          {profile && settings && (
            <>
              <nav aria-label="Agent settings">
                {tabs.map((name) =>
                  name === 'Goals' && !profile.goalCount ? null : (
                    <button
                      type="button"
                      key={name}
                      aria-pressed={active === name}
                      onClick={() => {
                        select(name);
                        setNotice('');
                      }}
                    >
                      {name}
                      {name === 'Goals'
                        ? ` (${profile.goalCount})`
                        : name === 'Memory'
                          ? ` (${profile.memory.notes.length})`
                          : ''}
                    </button>
                  ),
                )}
              </nav>
              <div className="ah-agent-body">
                {active === 'Instructions' && (
                  <>
                    <label htmlFor="ah-agent-instructions">Standing instructions</label>
                    <textarea
                      id="ah-agent-instructions"
                      disabled={busy}
                      maxLength={MAX_INSTRUCTIONS}
                      rows={9}
                      value={settings.instructions}
                      placeholder="What is this agent responsible for? How should it work?"
                      onChange={(e) => {
                        setDraft({ ...settings, instructions: e.target.value });
                        setNotice('');
                      }}
                    />
                    <small>
                      {settings.instructions.length} / {MAX_INSTRUCTIONS} ·{' '}
                      {profile.kind === 'chief'
                        ? 'Working arms share these settings and memory.'
                        : 'Workers receive this guidance without taking the PM’s role.'}{' '}
                      Changes apply when BB reloads the agent session.
                    </small>
                  </>
                )}
                {active === 'Memory' && (
                  <>
                    <strong>
                      Automatic memory · {profile.memory.notes.length} / {MAX_NOTES}
                    </strong>
                    <p>
                      This agent can save lessons without approval. Workers receive notes as context. Shared project
                      facts stay in BB Memory.
                    </p>
                    {!profile.memory.notes.length && <small>No memories yet.</small>}
                    {profile.memory.notes.map((n) => (
                      <article key={n.key}>
                        <b>{n.key}</b>
                        <p>{n.text}</p>
                        {byline(n)}
                        {editing?.key !== n.key && forgetting?.key !== n.key && (
                          <div className="ah-agent-actions">
                            <button disabled={!!editing || !!forgetting || busy} onClick={() => edit(n)}>
                              Edit
                            </button>
                            <button disabled={!!editing || !!forgetting || busy} onClick={() => forget(n)}>
                              Forget
                            </button>
                          </div>
                        )}
                      </article>
                    ))}
                    {editing && (
                      <div>
                        <b>Edit {editing.key}</b>
                        <textarea
                          autoFocus
                          aria-label={`Edit ${editing.key}`}
                          maxLength={MAX_NOTE}
                          disabled={busy}
                          rows={4}
                          value={editing.text}
                          onChange={(e) => edit({ ...editing, text: e.target.value })}
                        />
                        <button
                          disabled={busy || !editing.text.trim()}
                          onClick={() => void saveNote(editing, editing.text)}
                        >
                          Save memory
                        </button>
                        <button disabled={busy} onClick={() => edit(undefined)}>
                          Cancel
                        </button>
                      </div>
                    )}
                    {forgetting && (
                      <div>
                        <p>Forget “{forgetting.key}” and its saved versions? This does not erase chat history.</p>
                        <button disabled={busy} onClick={() => void saveNote(forgetting, null)}>
                          Confirm forget
                        </button>
                        <button autoFocus disabled={busy} onClick={() => forget(undefined)}>
                          Cancel
                        </button>
                      </div>
                    )}
                    {profile.memory.history.length > 0 && (
                      <details>
                        <summary>Previous versions ({profile.memory.history.length})</summary>
                        {profile.memory.history.map((n) => (
                          <article key={n.revision}>
                            <b>{n.key}</b>
                            <p>{n.text}</p>
                            {byline(n)}
                          </article>
                        ))}
                      </details>
                    )}
                  </>
                )}
                {active === 'Goals' && <GoalsPage fixedOwner={target.threadId} />}
              </div>
              {notice && <small role="status">{notice}</small>}
              {confirmClose ? (
                <footer>
                  Discard unsaved settings or memory edits?
                  <button onClick={() => setConfirmClose(false)}>Keep editing</button>
                  <button onClick={close}>Discard</button>
                </footer>
              ) : (
                draft && (
                  <footer>
                    <button
                      disabled={busy}
                      onClick={() => {
                        setDraft(undefined);
                        setError('');
                        void refresh();
                      }}
                    >
                      Reload settings
                    </button>
                    <button className="ah-agent-save" disabled={busy} onClick={() => void save()}>
                      Save settings
                    </button>
                  </footer>
                )
              )}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
