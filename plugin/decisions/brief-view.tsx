import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Markdown, useRpc } from '@get-bb/plugin-sdk/app';
import { pageSegments } from '../pages/segments';
import { PageFrame } from '../pages/page-frame';
import type { decisionsContract, ListedDecision } from './contract';

type PageState = { status: 'loading' } | { status: 'ready'; html: string } | { status: 'error'; message: string };
// Copied pages never change for a given content hash, so one load per page is enough for the session.
const pages = new Map<string, string>();

type CopiedPage = { html: string; sha256: string };

/** A page the server copied into the decision (a brief page, a mock), loaded once and drawn in the shared page frame. */
function DecisionPage({
  decisionId,
  file,
  sha256,
  title,
  load,
}: {
  decisionId: string;
  file: string;
  sha256: string | null;
  title: string;
  load(): Promise<CopiedPage>;
}) {
  const cacheKey = sha256 ? `${decisionId}:${sha256}` : null;
  const [state, setState] = useState<PageState>(() =>
    cacheKey && pages.has(cacheKey) ? { status: 'ready', html: pages.get(cacheKey)! } : { status: 'loading' },
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (cacheKey && pages.has(cacheKey)) {
      setState({ status: 'ready', html: pages.get(cacheKey)! });
      return;
    }
    let current = true;
    setState({ status: 'loading' });
    load().then(
      (page) => {
        pages.set(`${decisionId}:${page.sha256}`, page.html);
        if (current) setState({ status: 'ready', html: page.html });
      },
      (cause: unknown) => {
        if (current) setState({ status: 'error', message: cause instanceof Error ? cause.message : String(cause) });
      },
    );
    return () => {
      current = false;
    };
  }, [decisionId, file, cacheKey, attempt]);
  if (state.status === 'loading')
    return (
      <p className="brief-page-status" role="status">
        Loading {file}…
      </p>
    );
  if (state.status === 'error')
    return (
      <p className="brief-page-status brief-page-error" role="alert">
        Could not load the page {file}. {state.message}{' '}
        <button type="button" className="decisions-link" onClick={() => setAttempt((value) => value + 1)}>
          Retry
        </button>
      </p>
    );
  return <PageFrame html={state.html} title={title} heightKey={cacheKey ?? `${decisionId}:${file}`} />;
}

const sameLabel = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A decision's mocks, one per tab: what the choice looks like where it sits on screen. A tab whose label is an
 * answer's label is that answer's mock: it carries the answer's mark, and opens when the answer is picked.
 * A tab only changes which mock shows. Every mock is laid out in the same cell, so the area is as tall as the
 * tallest one and the card keeps its height from tab to tab.
 */
export function DecisionMocks({
  decision,
  pickedOption = null,
}: {
  decision: Pick<ListedDecision, 'id' | 'mocks' | 'options'>;
  pickedOption?: string | null;
}) {
  const rpc = useRpc<typeof decisionsContract>();
  const id = useId();
  const tabs = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  // BB serves a newly built script before the plugin is reloaded, and the server from before the reload sends no `mocks`.
  const mocks = decision.mocks ?? [];
  useEffect(() => {
    const picked = pickedOption === null ? -1 : mocks.findIndex((mock) => sameLabel(mock.label, pickedOption));
    if (picked >= 0) setActive(picked);
  }, [pickedOption]);
  if (!mocks.length) return null;
  const shown = Math.min(active, mocks.length - 1);
  const onKeyDown = (event: KeyboardEvent) => {
    const next = {
      ArrowRight: (shown + 1) % mocks.length,
      ArrowLeft: (shown + mocks.length - 1) % mocks.length,
      Home: 0,
      End: mocks.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
    tabs.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <section className="decision-mocks" aria-label="Mock">
      <header className="decision-mock-head">
        <span className="decision-mock-kind" title="A low-fidelity sketch of the screen, not a screenshot">
          Mock
        </span>
        <div
          ref={tabs}
          className="decision-mock-tabs"
          role="tablist"
          aria-label="Mock of each state"
          onKeyDown={onKeyDown}
        >
          {mocks.map((mock, index) => {
            const answer = decision.options.some((option) => sameLabel(option.label, mock.label));
            return (
              <button
                key={index}
                type="button"
                role="tab"
                id={`${id}-tab-${index}`}
                aria-controls={`${id}-panel-${index}`}
                aria-selected={index === shown}
                tabIndex={index === shown ? 0 : -1}
                data-answer={
                  !answer ? undefined : pickedOption !== null && sameLabel(mock.label, pickedOption) ? 'picked' : 'open'
                }
                title={
                  answer
                    ? `What the answer "${mock.label}" looks like. Opening this tab does not pick the answer.`
                    : undefined
                }
                onClick={() => setActive(index)}
              >
                {mock.label}
              </button>
            );
          })}
        </div>
      </header>
      <div className="decision-mock-panels" style={{ display: 'grid' }}>
        {mocks.map((mock, index) => (
          <div
            key={index}
            role="tabpanel"
            id={`${id}-panel-${index}`}
            aria-labelledby={`${id}-tab-${index}`}
            aria-hidden={index !== shown}
            style={{ gridArea: '1 / 1', minWidth: 0, visibility: index === shown ? 'visible' : 'hidden' }}
          >
            <DecisionPage
              decisionId={decision.id}
              file={mock.file}
              sha256={mock.sha256}
              title={`Mock: ${mock.label}`}
              load={() => rpc.call('decisionMock', { id: decision.id, index })}
            />
          </div>
        ))}
      </div>
    </section>
  );
}

/** A page the server copied when the brief was attached, loaded by the path the brief names. */
function BriefPage({ decisionId, file, sha256 }: { decisionId: string; file: string; sha256: string | null }) {
  const rpc = useRpc<typeof decisionsContract>();
  return (
    <DecisionPage
      decisionId={decisionId}
      file={file}
      sha256={sha256}
      title={`Brief page: ${file}`}
      load={() => rpc.call('decisionBriefPage', { id: decisionId, file })}
    />
  );
}

/** A decision's brief: its Markdown, with each explain-inline page and inline-vis block drawn where the brief places it. */
export function Brief({ decision }: { decision: Pick<ListedDecision, 'id' | 'brief' | 'briefPages'> }) {
  if (!decision.brief) return null;
  return (
    <div className="decision-brief" aria-label="Brief">
      {pageSegments(decision.brief).map((segment, index) => {
        if (segment.kind === 'markdown') return <Markdown key={index} content={segment.text} />;
        if (segment.kind === 'page')
          return (
            <BriefPage
              key={index}
              decisionId={decision.id}
              file={segment.file}
              sha256={decision.briefPages.find((page) => page.file === segment.file)?.sha256 ?? null}
            />
          );
        if (segment.kind === 'html')
          return (
            <PageFrame
              key={index}
              html={segment.html}
              title="Brief visualization"
              heightKey={`${decision.id}:inline:${index}`}
            />
          );
        return (
          <p key={index} className="brief-page-status brief-page-error" role="alert">
            This page line cannot be shown: <code>{segment.source}</code>
          </p>
        );
      })}
    </div>
  );
}
