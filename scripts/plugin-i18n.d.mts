// Types de scripts/plugin-i18n.mjs pour les tests TypeScript (tsc --noEmit).
export type PluginDicts = { fr: Record<string, string>; en: Record<string, string> };
export const TARGETS: string[];
export function pluginDicts(): Promise<PluginDicts>;
export function block(dicts: PluginDicts, indent?: string, eol?: string): string;
export function eolOf(src: string): string;
export function current(src: string): { text: string; indent: string } | null;
export function inline(src: string, dicts: PluginDicts): string;
