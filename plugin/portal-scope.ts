declare const __BB_PLUGIN_ID__: string | undefined;
/** Mark overlays rendered outside the plugin root as part of this plugin. */
export const PORTAL_SCOPE = {
  'data-bb-portaled-overlay': '',
  'data-bb-plugin-root': '',
  ...(typeof __BB_PLUGIN_ID__ === 'string' ? { 'data-bb-plugin': __BB_PLUGIN_ID__ } : {}),
};
