import { useEffect, useMemo, useRef, useState } from "react";
import { useRpc, type PluginPendingInteractionProps } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../../server";
import { CODE_HOST_KINDS, CODE_HOST_LABELS, defaultSources, type CodeHostKind, type ProjectOption, type SetupInput, type SetupState, type Sources } from "./contract";

export interface SetupApi {
  read(): Promise<SetupState>;
  projects(): Promise<ProjectOption[]>;
  preview(input: SetupInput): Promise<{ summary: string[]; sources: Sources }>;
  apply(input: SetupInput): Promise<SetupState>;
}
const DEFAULT_HOSTS: Record<CodeHostKind, string> = { github: "github.com", gitlab: "gitlab.com" };
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const lines = (value: string) => value.split(/[\n,]/).map(s => s.trim()).filter(Boolean);

/** Where an on-demand goals brief may look for evidence. Nothing is saved until the user reviews and applies. */
export function SetupForm({ api, onComplete, onCancel }: { api: SetupApi; onComplete?: (state: SetupState) => Promise<void>; onCancel?: () => Promise<void> }) {
  const [state, setState] = useState<SetupState | null>(null);
  const [draft, setDraft] = useState<Sources>(defaultSources);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [review, setReview] = useState<{ summary: string[]; input: SetupInput } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const generation = useRef(0);
  useEffect(() => {
    let active = true;
    api.read().then(value => { if (active) { setState(value); setDraft(value.sources); } }, cause => { if (active) setError(message(cause)); });
    api.projects().then(value => { if (active) setProjects(value); }, cause => { if (active) setError(message(cause)); });
    return () => { active = false; generation.current++; };
  }, [api]);
  function change(next: Sources) { setDraft(next); setReview(null); setNotice(""); }
  async function run(work: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError("");
    const current = generation.current;
    try { await work(); } catch (cause) { if (current === generation.current) setError(message(cause)); }
    finally { busy.current = false; if (current === generation.current) setPending(false); }
  }
  return <section className="ah-setup" aria-label="Brief sources">
    <p>Choose where a goals brief may look for evidence. A brief runs only when you ask a thread for one; nothing runs on a schedule.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!state ? <button disabled={pending} onClick={() => void run(async () => { const value = await api.read(); setState(value); setDraft(value.sources); })}>Reload brief sources</button> : <>
      <fieldset disabled={pending}><legend>Evidence sources</legend>
        <p>Select only the projects and sources you want briefs to read. Unselected sources are excluded.</p>
        <div className="ah-projects">{projects.map(project => <label key={project.id}><input type="checkbox" checked={draft.bbProjectIds.includes(project.id)} onChange={e => change({ ...draft, bbProjectIds: e.target.checked ? [...draft.bbProjectIds, project.id] : draft.bbProjectIds.filter(id => id !== project.id) })} />{project.label}</label>)}</div>
        <label><input type="checkbox" checked={draft.codeHost !== null} onChange={e => change({ ...draft, codeHost: e.target.checked ? { kind: "github", host: DEFAULT_HOSTS.github, repositories: [] } : null })} />Code host</label>
        {draft.codeHost && <>
          <label>Kind<select value={draft.codeHost.kind} onChange={e => { const kind = e.target.value as CodeHostKind; const host = Object.values(DEFAULT_HOSTS).includes(draft.codeHost!.host) ? DEFAULT_HOSTS[kind] : draft.codeHost!.host; change({ ...draft, codeHost: { ...draft.codeHost!, kind, host } }); }}>
            {CODE_HOST_KINDS.map(kind => <option key={kind} value={kind}>{CODE_HOST_LABELS[kind]}</option>)}
          </select></label>
          <label>Host<input value={draft.codeHost.host} onChange={e => change({ ...draft, codeHost: { ...draft.codeHost!, host: e.target.value } })} /></label>
          <label>Repositories (owner/name, one per line)<textarea defaultValue={draft.codeHost.repositories.join("\n")} onBlur={e => change({ ...draft, codeHost: { ...draft.codeHost!, repositories: lines(e.target.value) } })} /></label>
        </>}
        <label><input type="checkbox" checked={draft.slack !== null} onChange={e => change({ ...draft, slack: e.target.checked ? { workspace: "", channels: [] } : null })} />Slack</label>
        {draft.slack && <>
          <label>Slack workspace name or ID<input value={draft.slack.workspace} onChange={e => change({ ...draft, slack: { ...draft.slack!, workspace: e.target.value } })} /></label>
          <label>Channels (optional, one per line)<textarea defaultValue={draft.slack.channels.join("\n")} onBlur={e => change({ ...draft, slack: { ...draft.slack!, channels: lines(e.target.value) } })} /></label>
        </>}
        <label>Additional evidence guidance (optional)<textarea value={draft.guidance} maxLength={4000} onChange={e => change({ ...draft, guidance: e.target.value })} /></label>
        <p>Connections stay with the agent's existing integrations. A brief reports access gaps; setup does not copy credentials.</p>
      </fieldset>
      <div className="ah-setup-actions">
        <button disabled={pending} onClick={() => void run(async () => { const input = { expectedRevision: state.revision, sources: draft }; const result = await api.preview(input); setReview({ summary: result.summary, input: { ...input, sources: result.sources } }); })}>Review sources</button>
        <button disabled={pending} onClick={() => void run(async () => { const value = await api.read(); setState(value); setReview(null); setNotice("Current revision loaded. Your draft is preserved; review it before applying."); })}>Reload saved sources</button>
        {onCancel && <button disabled={pending} onClick={() => void onCancel()}>Cancel</button>}
      </div>
      {review && <section aria-label="Review sources"><h3>Review sources</h3><ul>{review.summary.map(line => <li key={line}>{line}</li>)}</ul>
        <button disabled={pending} onClick={() => void run(async () => { const saved = await api.apply(review.input); setState(saved); setDraft(saved.sources); setReview(null); setNotice("Brief sources saved."); await onComplete?.(saved); })}>Apply sources</button>
      </section>}
    </>}
  </section>;
}
export function SetupSection({ onComplete, onCancel }: { onComplete?: (state: SetupState) => Promise<void>; onCancel?: () => Promise<void> }) {
  const rpc = useRpc<typeof rpcContract>();
  const api = useMemo<SetupApi>(() => ({
    read: () => rpc.call("setupRead", {}),
    projects: () => rpc.call("setupProjects", {}),
    preview: input => rpc.call("setupPreview", input), apply: input => rpc.call("setupApply", input),
  }), [rpc]);
  return <SetupForm api={api} onComplete={onComplete} onCancel={onCancel} />;
}
export function SetupInteraction({ submit, cancel }: PluginPendingInteractionProps) {
  return <SetupSection onComplete={async state => { await submit({ revision: state.revision }); }} onCancel={cancel} />;
}
