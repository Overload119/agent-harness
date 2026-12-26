import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { PointerEvent } from 'react';
import { startThreadDrag } from './thread-drag';

test("a sidebar row hands bb the press as it is; any other row hands it over once the pointer leaves the row's view", () => {
  const window = new Window();
  const globals = { window, document: window.document };
  const before = Object.fromEntries(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  try {
    window.document.body.innerHTML =
      '<div data-sidebar="sidebar"><a id="in"></a></div><aside id="panel"><div data-bb-plugin-root><button id="out"></button></div></aside>';
    // The panel fills x 900 to 1500 and y 40 to 900.
    window.document.getElementById('panel')!.getBoundingClientRect = () =>
      ({ left: 900, right: 1500, top: 40, bottom: 900 }) as never;
    const press = (id: string, button = 0) =>
      ({
        currentTarget: window.document.getElementById(id),
        button,
        clientX: 1000,
        clientY: 100,
      }) as unknown as PointerEvent<HTMLElement>;
    const started: PointerEvent<HTMLElement>[] = [];
    const start = (event: PointerEvent<HTMLElement>) => {
      started.push(event);
    };
    const pointer = (type: string, clientX = 0, clientY = 0) =>
      window.dispatchEvent(Object.assign(new window.Event(type), { clientX, clientY }) as never);

    const inSidebar = press('in');
    startThreadDrag(inSidebar, start);
    expect(started).toEqual([inSidebar]);
    started.length = 0;

    // Inside the panel nothing starts, however far the pointer moves; letting go there ends it.
    startThreadDrag(press('out'), start);
    pointer('pointermove', 1400, 800);
    pointer('pointerup', 1400, 800);
    pointer('pointermove', 500, 400);
    expect(started).toEqual([]);

    // Leaving the panel starts bb's drag once, with the first press and an element outside the page, whose right edge is 0.
    startThreadDrag(press('out'), start);
    pointer('pointermove', 950, 120);
    expect(started).toEqual([]);
    pointer('pointermove', 880, 300);
    pointer('pointermove', 500, 400);
    expect(started).toHaveLength(1);
    expect([started[0]!.button, started[0]!.clientX, started[0]!.clientY]).toEqual([0, 1000, 100]);
    expect(started[0]!.currentTarget.isConnected).toBe(false);
    expect(started[0]!.currentTarget.getBoundingClientRect().right).toBe(0);
  } finally {
    for (const [key, descriptor] of Object.entries(before)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
