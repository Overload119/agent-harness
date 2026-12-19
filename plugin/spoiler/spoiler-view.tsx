import { useEffect, useId, useState } from "react";
import {
  Markdown,
  useRpc,
  experimental_Icon as Icon,
  type ExperimentalCodeFenceRendererProps,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../../server";
import { pageSegments } from "../pages/segments";
import { PageFrame } from "../pages/page-frame";
import { noteBlock, noteOpened } from "./marks";
import { AnswerMark, MarkTag } from "./marks-view";
import {
  hideLabel,
  isOpened,
  parseSpoiler,
  setOpened,
  spoilerKey,
} from "./spoiler";

const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const NOTE = "my-2 text-xs [overflow-wrap:anywhere]";

type PageState =
  | { status: "loading" }
  | { status: "ready"; html: string }
  | { status: "error"; message: string };

// A page that loaded once is kept for this window, so hiding and showing a
// block again does not read the file a second time.
const pages = new Map<string, string>();
export function resetPagesForTest(): void {
  pages.clear();
}

/**
 * One explain-inline page from the storage of the thread that holds the
 * message. It mounts only inside an opened block, so a closed block asks for
 * nothing. The plugin's server reads the file on the machine that holds that
 * storage.
 */
function SpoilerPage({ threadId, file }: { threadId: string; file: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const key = `${threadId}:${file}`;
  const [state, setState] = useState<PageState>(() =>
    pages.has(key)
      ? { status: "ready", html: pages.get(key)! }
      : { status: "loading" },
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (pages.has(key)) {
      setState({ status: "ready", html: pages.get(key)! });
      return;
    }
    let current = true;
    setState({ status: "loading" });
    rpc
      .call("threadStoragePage", { threadId, file })
      .then(
        (page) => {
          pages.set(key, page.html);
          if (current) setState({ status: "ready", html: page.html });
        },
        (cause: unknown) => {
          if (!current) return;
          setState({
            status: "error",
            message: cause instanceof Error ? cause.message : String(cause),
          });
        },
      );
    return () => {
      current = false;
    };
  }, [key, attempt]);

  if (state.status === "loading") {
    return (
      <p role="status" className={`${NOTE} text-muted-foreground`}>
        Loading {file}…
      </p>
    );
  }
  if (state.status === "error") {
    return (
      <p role="alert" className={`${NOTE} text-destructive`}>
        Could not load the figure {file}. {state.message}{" "}
        <button
          type="button"
          className={`cursor-pointer rounded-sm underline ${FOCUS_RING}`}
          onClick={() => setAttempt((value) => value + 1)}
        >
          Retry
        </button>
      </p>
    );
  }
  return <PageFrame html={state.html} title={`Figure: ${file}`} heightKey={key} />;
}

/**
 * The opened content: Markdown, with each page line and `inline-vis` block
 * drawn where the content places it.
 */
function SpoilerBody({
  body,
  threadId,
  blockKey,
}: {
  body: string;
  threadId: string;
  blockKey: string;
}) {
  return (
    <>
      {pageSegments(body).map((segment, index) => {
        if (segment.kind === "markdown") {
          return <Markdown key={index} content={segment.text} />;
        }
        if (segment.kind === "page") {
          return <SpoilerPage key={index} threadId={threadId} file={segment.file} />;
        }
        if (segment.kind === "html") {
          return (
            <PageFrame
              key={index}
              html={segment.html}
              title="Figure"
              heightKey={`${blockKey}:inline:${index}`}
            />
          );
        }
        return (
          <p key={index} role="alert" className={`${NOTE} text-destructive`}>
            This page line cannot be shown: <code>{segment.source}</code>
          </p>
        );
      })}
    </>
  );
}

/**
 * One ```spoiler block in an assistant message. The hidden content is not
 * put in the page until the user opens the block, so it cannot be read,
 * selected, or found with the browser's find while the block is closed. The
 * same holds for a figure inside it: no frame exists and no file is read
 * before the click.
 */
export function Spoiler({
  code,
  status,
  index,
  message,
}: ExperimentalCodeFenceRendererProps) {
  const key = spoilerKey(message.id, index);
  const [open, setOpen] = useState(() => isOpened(key));
  const regionId = useId();
  const { label, body } = parseSpoiler(code);
  // Marks count the blocks of a message by position: block 0 is question 1.
  // A block that comes back open after a scroll was opened before.
  useEffect(() => {
    noteBlock(message.id, index);
    if (isOpened(key)) noteOpened(message.id, index);
  }, [message.id, index, key]);

  // A finished block with nothing inside has nothing to reveal.
  if (body === "" && status !== "streaming") return null;

  const toggle = () => {
    const next = !open;
    setOpened(key, next);
    if (next) noteOpened(message.id, index);
    setOpen(next);
  };

  return (
    <div className="my-3" data-spoiler={open ? "open" : "closed"}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? regionId : undefined}
        onClick={toggle}
        className={
          open
            ? `-ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-1 py-0.5 text-xs text-muted-foreground hover:text-foreground ${FOCUS_RING}`
            : `flex w-full cursor-pointer items-center gap-2 rounded-md border border-dashed border-border bg-muted/40 px-3 py-2 text-left text-sm text-muted-foreground hover:border-solid hover:bg-accent hover:text-accent-foreground ${FOCUS_RING}`
        }
      >
        <Icon
          name={open ? "EyeOff" : "Eye"}
          className={open ? "size-3.5 shrink-0" : "size-4 shrink-0"}
        />
        <span>{open ? hideLabel(label) : label}</span>
        {open ? null : <MarkTag messageId={message.id} index={index} />}
      </button>
      {open ? (
        <div id={regionId} className="mt-2 border-l-2 border-border pl-3">
          {status === "streaming" ? (
            // A block that is still being written may end in half a page
            // line. Figures are drawn once the block is complete.
            <Markdown content={body} />
          ) : (
            <SpoilerBody body={body} threadId={message.threadId} blockKey={key} />
          )}
          {status === "streaming" ? null : (
            <AnswerMark messageId={message.id} index={index} />
          )}
        </div>
      ) : null}
    </div>
  );
}
