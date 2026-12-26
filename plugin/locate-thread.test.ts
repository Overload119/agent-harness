import { afterEach, expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';
import { locateThread } from './locate-thread';

let window: Window;
afterEach(async () => {
  await window.happyDOM.close();
});

function setup(rowTop: number) {
  window = new Window({ url: 'https://bb.test/threads/left' });
  const doc = window.document;
  doc.body.innerHTML = `
    <div data-sidebar="sidebar"><div data-sidebar="content">
      <a data-sidebar-thread-shortcut-target data-sidebar-thread-id="left" href="/threads/left"></a>
      <a data-sidebar-thread-shortcut-target data-sidebar-thread-id="right" href="/threads/right"></a>
    </div></div>
    <main><textarea>draft</textarea><textarea>other draft</textarea></main>`;
  const scroller = doc.querySelector('[data-sidebar="content"]')!;
  const [left, right] = doc.querySelectorAll('a');
  const composer = doc.querySelectorAll('textarea')[1]!;
  composer.focus();
  composer.setSelectionRange(3, 3);
  Object.defineProperty(scroller, 'clientHeight', { value: 200 });
  scroller.getBoundingClientRect = () => new window.DOMRect(0, 50, 240, 200);
  right!.getBoundingClientRect = () => new window.DOMRect(0, rowTop, 240, 30);
  const scroll = mock(() => {});
  const flash = mock(() => ({}));
  Object.assign(scroller, { scrollBy: scroll });
  Object.assign(right!, { animate: flash });
  return {
    doc,
    left: left!,
    right: right!,
    scroller,
    composer,
    scroll,
    flash,
    run: (id = 'right') => locateThread(doc as unknown as Document, id),
  };
}

test("scroll only the sidebar to the focused split's row and keep the caret", () => {
  const { run, scroll, flash, left, doc, composer } = setup(500);
  run();
  expect(scroll.mock.calls).toEqual([[{ top: 365, behavior: 'instant' }]]);
  expect(flash).toHaveBeenCalledTimes(1);
  expect(left.getAnimations()).toHaveLength(0);
  expect(doc.activeElement).toBe(composer);
  expect([composer.selectionStart, composer.selectionEnd]).toEqual([3, 3]);
  expect(window.location.pathname).toBe('/threads/left');
});

test('a visible row stays put; reduced motion holds a static highlight and repeats cancel only our effect', () => {
  const { run, right, scroll, flash } = setup(90);
  const cancel = mock(() => {}),
    unrelated = mock(() => {});
  Object.assign(window, { matchMedia: () => ({ matches: true }) });
  Object.assign(right, {
    getAnimations: () => [
      { id: 'agent-harness-locate-thread', cancel },
      { id: 'other', cancel: unrelated },
    ],
  });
  run();
  expect(scroll).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(unrelated).not.toHaveBeenCalled();
  const [frames, options] = flash.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions];
  expect(frames).toHaveLength(2);
  expect(frames[0]).toEqual(frames[1]);
  expect(options.duration).toBe(1100);
  expect(options.fill).toBeUndefined();
});

test('a partly clipped row or a row under a sticky worktree header scrolls into view', () => {
  const { doc, run, scroll, right } = setup(40);
  run();
  expect(scroll).toHaveBeenCalledWith({ top: -95, behavior: 'instant' });
  right.getBoundingClientRect = () => new window.DOMRect(0, 65, 240, 30);
  const header = doc.createElement('div');
  header.dataset.sidebarStickyTier = 'parent';
  doc.elementFromPoint = () => header;
  run();
  expect(scroll).toHaveBeenCalledWith({ top: -70, behavior: 'instant' });
});

test('closed sidebar, missing row and matching chat links are ignored', () => {
  const { run, doc, scroller, right, scroll, flash, composer } = setup(500);
  run('missing');
  scroller.parentElement!.setAttribute('data-state', 'collapsed');
  scroller.parentElement!.setAttribute('data-side', 'left');
  run();
  doc.body.append(right);
  run();
  expect(scroll).not.toHaveBeenCalled();
  expect(flash).not.toHaveBeenCalled();
  expect(doc.activeElement).toBe(composer);
});
