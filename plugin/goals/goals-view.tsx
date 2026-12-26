import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useBbNavigate, useRealtime, useRpc } from '@get-bb/plugin-sdk/app';
import type { rpcContract } from '../../server';
import { GoalsPanel, type GoalsApi } from './editor';

/** The Goals page in BB's navigation rail. */
export function GoalsPage({ fixedOwner }: { fixedOwner?: string } = {}) {
  const rpc = useRpc<typeof rpcContract>();
  const api = useMemo<GoalsApi>(
    () => ({
      read: () => rpc.call('goalsRead', {}),
      save: (owner, text, expectedRevision) => rpc.call('goalsSave', { owner, text, expectedRevision }),
      assign: (id, owner) => rpc.call('goalsAssign', { id, owner }),
    }),
    [rpc],
  );
  // A save, a move or a PM's status report from anywhere refreshes the panel. An open draft is kept; its save checks the revision.
  const listener = useRef<(() => void) | null>(null);
  useRealtime('goals-changed', () => listener.current?.());
  const subscribe = useCallback((refresh: () => void) => {
    listener.current = refresh;
    return () => {
      listener.current = null;
    };
  }, []);
  useEffect(
    () => () => {
      listener.current = null;
    },
    [],
  );
  const navigate = useBbNavigate();
  const openThread = useCallback(
    (threadId: string, split: boolean) => navigate.toThread(threadId, split ? { split: true } : undefined),
    [navigate],
  );
  return (
    <GoalsPanel
      key={fixedOwner}
      api={api}
      subscribe={subscribe}
      fixedOwner={fixedOwner}
      onOpenThread={fixedOwner ? undefined : openThread}
    />
  );
}
