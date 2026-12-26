import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  experimental_useRpcQuery as useRpcQuery,
  experimental_useTabVisible as useTabVisible,
  useBbNavigate,
} from '@get-bb/plugin-sdk/app';
import {
  messageFlowContract,
  YOU,
  TRAVEL_SECONDS,
  flowGraph,
  laneMotion,
  type FlowLane,
  type FlowNode,
  type FlowSnapshot,
} from './message-flow-model';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const messages = (count: number) => plural(count, 'message', 'messages');
/** Counts always shown beside a lane; the rest appear when a node or a lane is pointed at. */
const LABELLED_LANES = 8;
/** Lanes that move. More than this is noise, and every lane still shows its line and its count. */
const MOVING_LANES = 60;
const RADIUS: Record<FlowNode['kind'], number> = { you: 9, manager: 7, other: 7, thread: 4, rest: 4 };
const round = (value: number) => Math.round(value * 10) / 10;

interface Point {
  x: number;
  y: number;
  side: 'top' | 'bottom' | 'left' | 'right';
}

/**
 * Where each node sits: the user ("You") at the top, the Chief of Staff at the bottom, and
 * the rest on the two sides of an ellipse, in order, so a manager's threads
 * stay next to it. Every node is on the ellipse, so a straight lane between
 * two nodes never crosses a third.
 */
export function flowLayout(nodes: readonly FlowNode[], width: number) {
  const bottom = nodes.find((node) => node.root);
  // Going round from the top right: managers, the Chief of Staff's own threads just after the bottom, then the rest.
  const blocks = new Map<string, FlowNode[]>();
  for (const node of nodes)
    if (node.kind !== 'you' && node !== bottom) blocks.set(node.group, [...(blocks.get(node.group) ?? []), node]);
  const own = bottom ? (blocks.get(bottom.id) ?? []) : [];
  if (bottom) blocks.delete(bottom.id);
  const half = ([...blocks.values()].reduce((sum, block) => sum + block.length, 0) + own.length) / 2;
  const right: FlowNode[] = [];
  const left: FlowNode[] = [...own];
  for (const block of blocks.values())
    (left.length > own.length || right.length + block.length / 2 > half ? left : right).push(...block);
  const labelWidth = Math.min(190, Math.max(110, width * 0.28));
  const height = Math.max(340, Math.max(right.length, left.length) * 42 + 110);
  const [cx, cy, rx, ry] = [width / 2, height / 2 + 4, Math.max(60, width / 2 - labelWidth - 14), height / 2 - 40];
  const spread = (58 * Math.PI) / 180;
  const points = new Map<string, Point>([[YOU, { x: cx, y: cy - ry, side: 'top' }]]);
  if (bottom) points.set(bottom.id, { x: cx, y: cy + ry, side: 'bottom' });
  right.forEach((node, index) => {
    const angle = -spread + (2 * spread * (index + 0.5)) / right.length;
    points.set(node.id, { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle), side: 'right' });
  });
  // The left side runs bottom to top, so the order continues around the ellipse.
  left.forEach((node, index) => {
    const angle = Math.PI - spread + (2 * spread * (index + 0.5)) / left.length;
    points.set(node.id, { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle), side: 'left' });
  });
  /** Characters of a label that fit between a node and the edge of the drawing. */
  const labelChars = (id: string) => {
    const point = points.get(id);
    if (!point || point.side === 'top' || point.side === 'bottom') return 40;
    return Math.max(8, Math.floor(((point.side === 'right' ? width - point.x : point.x) - 18) / 6.6));
  };
  return { height, points, labelChars };
}

/** A lane's line from sender to receiver, shifted to one side so the two directions of a link do not overlap. */
function lanePath(from: Point, to: Point, fromRadius: number, toRadius: number) {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / length, dy / length];
  const [nx, ny] = [-uy * 3.5, ux * 3.5];
  const start = { x: from.x + ux * (fromRadius + 3) + nx, y: from.y + uy * (fromRadius + 3) + ny };
  const end = { x: to.x - ux * (toRadius + 7) + nx, y: to.y - uy * (toRadius + 7) + ny };
  const tip = { x: end.x + ux * 5, y: end.y + uy * 5 };
  return {
    line: `M${round(start.x)} ${round(start.y)}L${round(end.x)} ${round(end.y)}`,
    arrow: `M${round(tip.x)} ${round(tip.y)}L${round(end.x + nx * 0.8)} ${round(end.y + ny * 0.8)}L${round(end.x - nx * 0.8)} ${round(end.y - ny * 0.8)}Z`,
    // The count sits past the middle, toward the receiver, on the lane's own side.
    label: { x: start.x + (end.x - start.x) * 0.55 + nx * 2.6, y: start.y + (end.y - start.y) * 0.55 + ny * 2.6 },
  };
}

function Bubbles({ path, count, busiest }: { path: string; count: number; busiest: number }) {
  const { bubbles, period } = laneMotion(count, busiest);
  // A bubble crosses in TRAVEL_SECONDS, then stays hidden until its next start.
  const crossing = Math.min(1, TRAVEL_SECONDS / period);
  return (
    <>
      {Array.from({ length: bubbles }, (_, index) => {
        const timing = {
          dur: `${round(period)}s`,
          begin: `${-round((index * period) / bubbles)}s`,
          repeatCount: 'indefinite',
        };
        return (
          <circle key={index} className="flow-bubble" r="2.4">
            {crossing < 1 ? (
              <>
                <animateMotion
                  {...timing}
                  path={path}
                  calcMode="linear"
                  keyPoints="0;1;1"
                  keyTimes={`0;${crossing.toFixed(4)};1`}
                />
                <animate
                  {...timing}
                  attributeName="opacity"
                  calcMode="discrete"
                  values="1;0"
                  keyTimes={`0;${crossing.toFixed(4)}`}
                />
              </>
            ) : (
              <animateMotion {...timing} path={path} />
            )}
          </circle>
        );
      })}
    </>
  );
}

/**
 * A thread's name beside its open manager, without the project name they share:
 * "Coder: Search (ranking)" under "PM: Search" reads "Coder: (ranking)", so
 * threads of one project stay apart when names are cut to fit.
 */
export function memberLabel(title: string, manager: string | undefined) {
  const project = manager?.replace(/^.*?(?:PM(?: Lead)?|Chief of Staff):\s*/u, '').trim();
  if (!project || !title.toLowerCase().includes(project.toLowerCase())) return title;
  const at = title.toLowerCase().indexOf(project.toLowerCase());
  const rest = `${title.slice(0, at)}${title.slice(at + project.length)}`
    .replace(/\s+/g, ' ')
    .replace(/[:\s]+$/u, '')
    .trim();
  return rest.length >= 3 ? rest : title;
}
const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const asOf = (time: number, now: number) => {
  const date = new Date(time);
  const sameDay = new Date(now).toDateString() === date.toDateString();
  return date.toLocaleString(
    undefined,
    sameDay
      ? { hour: 'numeric', minute: '2-digit' }
      : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' },
  );
};

/**
 * The message graph. A closed manager stands for every thread below it and
 * opens on click; a thread opens in BB. With `animate` off (reduced motion, or
 * the tab is not showing) the lanes keep their thickness and counts and
 * nothing moves.
 */
export function MessageFlowGraph({
  snapshot,
  animate,
  onOpenThread,
  now = Date.now(),
}: {
  snapshot: FlowSnapshot;
  animate: boolean;
  onOpenThread(threadId: string): void;
  now?: number;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [focus, setFocus] = useState<{ node?: string; lane?: string } | null>(null);
  const [width, setWidth] = useState(640);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0)
        setWidth(Math.min(900, Math.max(340, Math.round(entry.contentRect.width))));
    });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const graph = useMemo(() => flowGraph(snapshot, open), [snapshot, open]);
  const layout = useMemo(() => flowLayout(graph.nodes, width), [graph, width]);
  const total = snapshot.links.reduce((sum, link) => sum + link.count, 0);
  const busiest = graph.lanes[0]?.count ?? 1;
  const laneId = (lane: FlowLane) => `${lane.from}>${lane.to}`;
  const node = new Map(graph.nodes.map((item) => [item.id, item]));
  const touches = (lane: FlowLane) =>
    focus?.lane ? focus.lane === laneId(lane) : focus?.node ? lane.from === focus.node || lane.to === focus.node : null;
  const focused = focus?.node ? node.get(focus.node) : undefined;
  const sent = focused ? graph.lanes.reduce((sum, lane) => (lane.from === focused.id ? sum + lane.count : sum), 0) : 0;
  const received = focused
    ? graph.lanes.reduce((sum, lane) => (lane.to === focused.id ? sum + lane.count : sum), 0)
    : 0;
  const focusedLane = focus?.lane ? graph.lanes.find((lane) => laneId(lane) === focus.lane) : undefined;
  const drawn = graph.lanes.flatMap((lane, index) => {
    const [from, to] = [layout.points.get(lane.from), layout.points.get(lane.to)];
    if (!from || !to) return [];
    return [
      {
        lane,
        index,
        id: laneId(lane),
        touched: touches(lane),
        path: lanePath(from, to, RADIUS[node.get(lane.from)!.kind], RADIUS[node.get(lane.to)!.kind]),
      },
    ];
  });
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const activate = (item: FlowNode) => {
    if (item.kind === 'manager' || item.kind === 'other') toggle(item.id);
    else if (item.threadId) onOpenThread(item.threadId);
  };
  const hint = (item: FlowNode) => {
    const folded = item.kind === 'manager' || item.kind === 'other';
    const isOpen = open.has(item.id);
    return [
      item.label,
      folded && !isOpen && item.threads > 1
        ? `${plural(item.threads, 'thread', 'threads')}, ${messages(item.inside)} among them`
        : '',
      folded
        ? isOpen
          ? 'Click to fold its threads back in'
          : 'Click to show its threads'
        : item.threadId
          ? 'Click to open the thread'
          : '',
    ]
      .filter(Boolean)
      .join('. ');
  };
  return (
    <section className="flow" aria-label="Message flow">
      <div className="flow-summary">
        <span className="flow-heading">Message flow</span>
        {/* One line that changes with what is pointed at, so the graph does not move. */}
        <span role="status">
          {focusedLane
            ? `${node.get(focusedLane.from)?.label} → ${node.get(focusedLane.to)?.label}: ${messages(focusedLane.count)}`
            : focused
              ? `${focused.label}: ${sent} sent, ${received} received`
              : `Last 7 days · ${messages(total)} · as of ${asOf(snapshot.asOf, now)}`}
        </span>
      </div>
      {total === 0 ? (
        <p className="flow-note">No messages in the last 7 days.</p>
      ) : (
        <div ref={box} className="flow-box">
          <svg
            className="flow-graph"
            width={width}
            height={layout.height}
            viewBox={`0 0 ${width} ${layout.height}`}
            role="group"
            aria-label="Messages sent between you and your threads in the last 7 days"
            data-animated={animate ? '' : undefined}
            onMouseLeave={() => setFocus(null)}
          >
            <g className="flow-lanes">
              {drawn.map(({ lane, id, path, touched, index }) => (
                <g
                  key={id}
                  className="flow-lane"
                  data-lane={id}
                  data-count={lane.count}
                  data-dim={touched === false ? '' : undefined}
                  data-lit={touched ? '' : undefined}
                  onMouseEnter={() => setFocus({ lane: id })}
                >
                  <title>{`${node.get(lane.from)!.label} → ${node.get(lane.to)!.label}: ${messages(lane.count)} in the last 7 days`}</title>
                  <path className="flow-hit" d={path.line} />
                  <path
                    className="flow-line"
                    d={path.line}
                    strokeWidth={round(0.75 + 2.75 * Math.sqrt(lane.count / busiest))}
                  />
                  <path className="flow-arrow" d={path.arrow} />
                  {animate && index < MOVING_LANES && touched !== false && (
                    <Bubbles
                      key={`${path.line}:${lane.count}:${busiest}`}
                      path={path.line}
                      count={lane.count}
                      busiest={busiest}
                    />
                  )}
                </g>
              ))}
            </g>
            <g className="flow-nodes">
              {graph.nodes.map((item) => {
                const point = layout.points.get(item.id);
                if (!point) return null;
                const radius = RADIUS[item.kind];
                const folded = item.kind === 'manager' || item.kind === 'other';
                const clickable = folded || !!item.threadId;
                const hidden = folded && !open.has(item.id) ? item.threads - Number(item.kind === 'manager') : 0;
                // The "+N" after a folded node's name takes room too.
                const label = shorten(
                  item.kind === 'thread' ? memberLabel(item.label, node.get(item.group)?.label) : item.label,
                  layout.labelChars(item.id) - (hidden > 0 ? String(hidden).length + 2 : 0),
                );
                return (
                  <g
                    key={item.id}
                    className="flow-node"
                    data-node={item.id}
                    data-kind={item.kind}
                    data-open={open.has(item.id) ? '' : undefined}
                    data-dim={
                      focus?.node &&
                      focus.node !== item.id &&
                      !graph.lanes.some(
                        (lane) =>
                          (lane.from === focus.node && lane.to === item.id) ||
                          (lane.to === focus.node && lane.from === item.id),
                      )
                        ? ''
                        : undefined
                    }
                    transform={`translate(${round(point.x)} ${round(point.y)})`}
                    role={clickable ? 'button' : 'img'}
                    tabIndex={clickable ? 0 : undefined}
                    aria-expanded={folded ? open.has(item.id) : undefined}
                    aria-label={hint(item)}
                    onMouseEnter={() => setFocus({ node: item.id })}
                    onFocus={() => setFocus({ node: item.id })}
                    onBlur={() => setFocus(null)}
                    onClick={clickable ? () => activate(item) : undefined}
                    onKeyDown={
                      clickable
                        ? (event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              activate(item);
                            }
                          }
                        : undefined
                    }
                  >
                    <title>{hint(item)}</title>
                    <circle className="flow-hit" r={radius + 8} />
                    <circle className="flow-dot" r={radius} />
                    <text
                      className="flow-label"
                      x={point.side === 'right' ? radius + 6 : point.side === 'left' ? -radius - 6 : 0}
                      y={point.side === 'top' ? -radius - 7 : point.side === 'bottom' ? radius + 16 : 4}
                      textAnchor={point.side === 'right' ? 'start' : point.side === 'left' ? 'end' : 'middle'}
                    >
                      {label}
                      {hidden > 0 && <tspan className="flow-folded">{` +${hidden}`}</tspan>}
                    </text>
                  </g>
                );
              })}
            </g>
            {/* Counts are drawn last, so a node never hides one. Without motion there is room for more; with it, the busiest lanes only. */}
            <g className="flow-counts">
              {drawn.map(
                ({ lane, id, path, touched, index }) =>
                  (touched ?? index < (animate ? LABELLED_LANES : LABELLED_LANES * 3)) && (
                    <text
                      key={id}
                      className="flow-count"
                      data-lane={id}
                      x={round(path.label.x)}
                      y={round(path.label.y)}
                    >
                      {lane.count}
                    </text>
                  ),
              )}
            </g>
          </svg>
        </div>
      )}
    </section>
  );
}

/** A drawing error in the graph must not take the hierarchy table down with it. */
class FlowBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduced;
}

/** True while the browser window shows this page. */
function usePageVisible() {
  const [visible, setVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  );
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}

/** The graph above the hierarchy table. It reads the cached result only; with no result it shows one muted line, or nothing. */
export function MessageFlow() {
  const navigate = useBbNavigate();
  const tabVisible = useTabVisible();
  const pageVisible = usePageVisible();
  const reducedMotion = useReducedMotion();
  const query = useRpcQuery({ contract: messageFlowContract, method: 'messageFlow', input: {} });
  const snapshot = query.data?.snapshot;
  if (!snapshot)
    return query.data ? (
      <section className="flow" aria-label="Message flow">
        <p className="flow-note" role="status">
          Message flow is still being counted. It appears here in a few minutes.
        </p>
      </section>
    ) : null;
  return (
    <FlowBoundary>
      <MessageFlowGraph
        snapshot={snapshot}
        animate={tabVisible && pageVisible && !reducedMotion}
        onOpenThread={(id) => navigate.toThread(id)}
      />
    </FlowBoundary>
  );
}
