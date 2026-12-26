import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// The one definition of how an explain-inline page is drawn outside BB's own
// chat frame, for example inside an opened spoiler block. It depends on React
// only, and it styles itself, so it needs no plugin CSS.

/**
 * BB's theme, as the variables an inline page reads. The names on the left
 * are what a page uses; the names on the right are where BB keeps the value.
 * This is the same list BB's inline-vis frame passes to a page in chat, so an
 * explain-inline page looks the same here as in a reply.
 */
const THEME_VARIABLES: readonly (readonly [page: string, host: string])[] = [
  ['--background', '--background'],
  ['--foreground', '--foreground'],
  ['--muted', '--muted'],
  ['--muted-foreground', '--muted-foreground'],
  ['--subtle-foreground', '--subtle-foreground'],
  ['--card', '--card'],
  ['--card-foreground', '--foreground'],
  ['--popover', '--popover'],
  ['--popover-foreground', '--popover-foreground'],
  ['--primary', '--primary'],
  ['--primary-foreground', '--primary-foreground'],
  ['--secondary', '--secondary'],
  ['--secondary-foreground', '--secondary-foreground'],
  ['--accent', '--accent'],
  ['--accent-foreground', '--accent-foreground'],
  ['--border', '--border'],
  ['--input', '--input'],
  ['--ring', '--ring'],
  ['--surface-raised', '--surface-raised-solid'],
  ['--surface-recessed', '--surface-recessed-solid'],
  ['--brand', '--timeline-accent'],
  ['--destructive', '--destructive'],
  ['--destructive-foreground', '--destructive-foreground'],
  ['--destructive-text', '--destructive-text'],
  ['--warning', '--warning'],
  ['--warning-text', '--warning-text'],
  ['--success', '--success'],
  ['--attention', '--attention'],
  ['--diff-added', '--diff-added'],
  ['--diff-removed', '--diff-removed'],
  ['--shadow-xs', '--shadow-xs'],
  ['--shadow-sm', '--shadow-sm'],
  ['--shadow-md', '--shadow-md'],
  ['--shadow-lg', '--shadow-lg'],
  ['--radius', '--radius'],
  ['--font-sans', '--font-sans'],
  ['--font-mono', '--font-mono'],
  ['--chart-1', '--timeline-accent'],
];
const CHART_COLORS = {
  light: ['#0d9488', '#d97706', '#9333ea', '#e11d48', '#65a30d'],
  dark: ['#2dd4bf', '#fbbf24', '#c084fc', '#fb7185', '#a3e635'],
} as const;
// The page has no background of its own, so it sits on the surface behind it (a chat message), whatever the theme makes that.
const BASE_CSS =
  'html{background:transparent;color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}' +
  'body{margin:0}code,kbd,pre,samp{font-family:var(--font-mono)}html{scrollbar-width:none}html::-webkit-scrollbar{display:none}';
const MIN_HEIGHT = 80;
const MAX_HEIGHT = 2000;
const MESSAGE = 'agent-harness:page-frame';

/** The `<style>` text that gives a page BB's colors and light or dark mode. Values are stripped of anything that could close the rule. */
export function themeCss(appearance: 'light' | 'dark', read: (name: string) => string) {
  const rules = THEME_VARIABLES.flatMap(([page, host]) => {
    const value = read(host)
      .trim()
      .replace(/[;{}<>]/g, '');
    return value ? [`${page}:${value};`] : [];
  });
  CHART_COLORS[appearance].forEach((color, index) => rules.push(`--chart-${index + 2}:${color};`));
  return `:root{color-scheme:${appearance};${rules.join('')}}${BASE_CSS}`;
}

// Runs inside the page. It reports the page's height, and hands http(s) link clicks to the panel, which opens them in a new tab.
// The height: while content overflows the frame, the scroll height is the full height. Once the frame is tall enough, the
// scroll height only repeats the frame's own height, so the root's box is the measure. A page can extend below that box
// (a bottom margin does), so the two measures can differ, and the height then depended on which report came last. So after
// an overflow report, the box is used again only when it has changed, which means the content itself did. A frame resize
// measures again, to catch a new overflow.
const FRAME_SCRIPT =
  `(function(){if(window.parent===window)return;var h,box;function size(){var r=document.documentElement,b=Math.ceil(r.getBoundingClientRect().height),v;if(r.scrollHeight>r.clientHeight)v=r.scrollHeight;else if(h!==undefined&&b===box)return;else v=b;box=b;if(v===h)return;h=v;window.parent.postMessage({type:${JSON.stringify(MESSAGE)},height:v},"*");}` +
  `var o=window.ResizeObserver?new ResizeObserver(size):null;if(o)o.observe(document.documentElement);document.addEventListener("DOMContentLoaded",function(){if(o&&document.body)o.observe(document.body);size();});window.addEventListener("load",size);window.addEventListener("resize",size);` +
  `document.addEventListener("click",function(e){var l=e.isTrusted?e.composedPath().find(function(t){return t&&t.matches&&t.matches("a[href]");}):null,u;if(!l)return;var r=l.getAttribute("href");if(r.charAt(0)==="#"){e.preventDefault();location.hash=r;return;}try{u=new URL(r,document.baseURI);}catch(x){return;}e.preventDefault();if(!/^https?:$/.test(u.protocol))return;window.parent.postMessage({type:${JSON.stringify(MESSAGE)},link:u.href},"*");},true);})();`;

/** The page with BB's theme and the frame script placed first in its `<head>`, so the page's own styles still win. */
export function framedHtml(html: string, theme: string) {
  const head =
    `${/<meta\s[^>]*charset/i.test(html.slice(0, 4096)) ? '' : '<meta charset="utf-8">'}` +
    `${/<meta\s[^>]*name\s*=\s*["']?viewport/i.test(html) ? '' : '<meta name="viewport" content="width=device-width, initial-scale=1">'}` +
    `<style id="bb-theme">${theme}</style><script>${FRAME_SCRIPT}</script>`;
  const headTag = /<head(?:\s[^>]*)?>/i.exec(html);
  if (headTag)
    return html.slice(0, headTag.index + headTag[0].length) + head + html.slice(headTag.index + headTag[0].length);
  const htmlTag = /<html(?:\s[^>]*)?>/i.exec(html);
  if (htmlTag)
    return `${html.slice(0, htmlTag.index + htmlTag[0].length)}<head>${head}</head>${html.slice(htmlTag.index + htmlTag[0].length)}`;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype
    ? `${doctype[0]}<head>${head}</head>${html.slice(doctype[0].length)}`
    : `<!doctype html><head>${head}</head>${html}`;
}

/** BB's current theme as page CSS. It changes when the user switches theme or light and dark mode. */
function useThemeCss() {
  const read = () => {
    if (typeof document === 'undefined') return { appearance: 'light' as const, css: themeCss('light', () => '') };
    const root = document.documentElement;
    const style = window.getComputedStyle(root);
    const appearance = root.classList.contains('dark') ? ('dark' as const) : ('light' as const);
    return { appearance, css: themeCss(appearance, (name) => style.getPropertyValue(name)) };
  };
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    const update = () =>
      setTheme((current) => {
        const next = read();
        return next.css === current.css ? current : next;
      });
    update();
    // BB switches themes by changing attributes on the root element.
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

// A page keeps the height it had last time, so showing it again does not jump while the page loads.
const heights = new Map<string, number>();

/**
 * One HTML page drawn in place: no border, BB's theme, as tall as its content
 * up to 2000px. The page runs in a sandboxed frame with no access to BB; it
 * can only report its height and the links the reader clicks.
 */
export function PageFrame({ html, title, heightKey }: { html: string; title: string; heightKey: string }) {
  const theme = useThemeCss();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(() => heights.get(heightKey) ?? 224);
  useLayoutEffect(() => {
    const listen = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; height?: unknown; link?: unknown } | null;
      if (!frame.current || event.source !== frame.current.contentWindow || !data || data.type !== MESSAGE) return;
      if (typeof data.height === 'number' && Number.isFinite(data.height)) {
        const next = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(data.height)));
        heights.set(heightKey, next);
        setHeight(next);
      }
      // Only a click the reader just made inside this page may open a tab.
      if (
        typeof data.link === 'string' &&
        /^https?:\/\//.test(data.link) &&
        document.activeElement === frame.current &&
        navigator.userActivation?.isActive !== false
      ) {
        window.open(data.link, '_blank', 'noopener,noreferrer');
      }
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [heightKey]);
  return (
    <div className="ah-page-frame" style={{ position: 'relative', width: '100%', height }}>
      <iframe
        ref={frame}
        title={title}
        srcDoc={framedHtml(html, theme.css)}
        sandbox="allow-scripts allow-forms"
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
          border: 0,
          background: 'transparent',
          colorScheme: theme.appearance,
        }}
      />
    </div>
  );
}
