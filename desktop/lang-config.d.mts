// Types de desktop/lang-config.mjs pour les tests TypeScript (tsc --noEmit).
export declare const LANGS: ('fr' | 'en')[];
export declare function decideLang(input: {
  existed: boolean;
  readable: boolean;
  stored?: unknown;
  forced?: string;
  system?: string | null;
}): { lang: 'fr' | 'en'; write: boolean };
