import type { Change, Proposal, State, TokenSet } from '../shared/model.js';
import type { Config } from '../shared/project.js';
import type { ExtractProposal, SiteInventory } from '../shared/extract.js';
import type { RepoReport } from '../shared/repo-propose.js';
import { t, type Lang } from '../shared/i18n.js';
export interface Bootstrap {
  csrf: string;
  figma: { label: string; connected: boolean };
  multi: boolean;
  fallback: string;
  // Code d'appairage du plugin Figma, affiché dans l'atelier seulement.
  plugin: string | null;
  // Jeton GitHub présent côté serveur (jamais sa valeur).
  github: boolean;
  // Port du relais « Site en direct », null s'il n'a pas démarré.
  relay: number | null;
  // Servi par l'app DS-Studio (Electron) : Réglages peut agir, messages sans `.env`.
  desktop: boolean;
}
// Vue Réglages : ce que l'app sait d'elle-même, jamais une valeur de secret.
export interface UpdateState {
  status: 'disabled' | 'idle' | 'checking' | 'up-to-date' | 'downloading' | 'ready' | 'error';
  version: string;
  channel: string;
  reason: string | null;
  available: string | null;
  progress: number | null;
  message: string | null;
  checkedAt: string | null;
}
export interface Settings {
  desktop: boolean;
  app: { name: string; version: string };
  projects: string | null;
  update: UpdateState | null;
  services: { assistant: boolean; github: boolean; relay: boolean; plugin: boolean };
}
export type DesktopAction = 'choose-projects' | 'check-update' | 'install-update';
// Compte DS-Studio (lot 3) : état rendu par le serveur local, jamais le jeton de session.
export interface AccountStatus {
  status: 'none' | 'connected';
  // Connexion par le site en attente (code à comparer, page ouverte dans le navigateur).
  link: { userCode: string; url: string; expiresAt: string } | null;
  // Faux dès qu'un appel au serveur DS-Studio a échoué (réseau), vrai au suivant qui aboutit.
  online: boolean;
  email: string | null;
  // Palier effectif : celui d'une licence valide ou en grâce, sinon gratuit.
  tier: 'free' | 'pro';
  // Palier côté serveur (abonnement Stripe), que la licence suit au rafraîchissement.
  plan: 'free' | 'pro';
  gifted: boolean;
  // Crédit de bienvenue encore entier : une génération offerte.
  welcome: boolean;
  subscription: { status: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean } | null;
  license: { state: 'valid' | 'grace' | 'expired' | 'invalid' | 'none'; expiresAt: string | null; graceUntil: string | null } | null;
  // Coût du modèle en centimes de dollar (today, month, cap) ; crédits et inclus en centimes d'euro (lot 4).
  usage: { todayCents: number; monthCents: number; resetAt: string; includedLeftCents: number; creditCents: number; dailyCapCents: number } | null;
  // Prix du serveur DS-Studio (lot 7), centimes d'euro ; null tant que /v1/me n'a pas répondu.
  catalog: {
    mode: 'live' | 'test' | 'off';
    pro: { amountCents: number; interval: 'month'; includedCents: number };
    packs: { pack: Pack; amountCents: number }[];
    welcomeCents: number;
    generationCents: { wall: number; assistant: number };
  } | null;
  message: string | null;
}
export type AccountAction = 'signup' | 'login' | 'forgot' | 'reset' | 'logout' | 'refresh' | 'checkout' | 'portal' | 'link-start' | 'link-poll' | 'link-cancel';
export type Pack = '5' | '10' | '20';
export const getAccount = () => request<AccountStatus>('account');
// `checkout` et `portal` rendent `url` : page Stripe à ouvrir dans le navigateur.
export const accountAction = (body: { action: AccountAction; email?: string; password?: string; code?: string; kind?: 'pro' | 'credits'; pack?: Pack }) =>
  request<{ ok: true; message: string | null; url?: string | null; account: AccountStatus }>('account', body);
// Connexion GitHub (plan GitHub, G1) : état seulement, jamais de jeton.
// Même forme que `GithubStatus` et `GithubRepo` de app/server/github-auth.ts.
export interface GithubStatus {
  status: 'none' | 'pending' | 'connected';
  pro: boolean;
  login: string | null;
  userCode: string | null;
  verificationUri: string | null;
  expiresAt: string | null;
  installUrl: string;
  message: string | null;
}
export interface GithubRepo {
  fullName: string;
  private: boolean;
  defaultBranch: string;
}
export type GithubAction = 'start' | 'cancel' | 'logout' | 'repos';
export const getGithub = () => request<GithubStatus>('github');
export const githubAction = (action: GithubAction) =>
  request<{ ok: true; github: GithubStatus; repos?: GithubRepo[] }>('github', { action });
export interface ProjectSummary {
  slug: string;
  name: string;
  revision: number;
  accepted: number | null;
  updatedAt: string;
  versions: number;
  cover: {
    canvas: string | null;
    surface: string | null;
    brand: string | null;
    accent: string | null;
    text: string | null;
    onBrand: string | null;
    font: string | null;
    palette: string[];
  };
}
export interface VersionSummary {
  revision: number;
  acceptedAt: string;
  hash: string;
  file: string;
  findings: number;
}
// Erreur rendue par le serveur local : `code` stable (`StudioError` du
// serveur), à lire à la place du message, qui change de langue.
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}
let csrf = '';
// Projet ouvert : envoyé à chaque requête, le serveur sert le projet par défaut sinon.
let project = '';
export const setProject = (slug: string) => {
  project = slug;
};
export async function request<T>(
  url: string,
  body?: unknown,
  retrySession = true,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${url}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(project ? { 'X-DS-Project': project } : {}),
        ...(body === undefined
          ? {}
          : { 'Content-Type': 'application/json', 'X-DS-Studio': csrf }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(t('api.unreachable'));
  }
  const result = await response.json();
  if (
    response.status === 403 &&
    body !== undefined &&
    retrySession &&
    result.code === 'session'
  ) {
    await bootstrap();
    return request<T>(url, body, false);
  }
  if (!response.ok)
    throw new ApiError(result.error ?? t('api.noResponse'), typeof result.code === 'string' ? result.code : undefined);
  return result;
}
export async function bootstrap() {
  const b = await request<Bootstrap>('bootstrap');
  csrf = b.csrf;
  return b;
}
export const getSettings = () => request<Settings>('settings');
export const setLanguage = (lang: Lang) => request<{ lang: Lang }>('lang', { lang });
export const desktopAction = (action: DesktopAction) => request<{ ok: true }>('desktop', { action });
export const getState = () => request<State>('state');
export const getConfig = () => request<Config>('config');
export const listProjects = () => request<ProjectSummary[]>('projects');
export const createProject = (p: {
  name: string;
  doctrine: string;
  ideas: string;
  figmaUrl: string;
  siteUrl: string;
  repo?: string;
  base?: string;
  subdir?: string;
  // `notice` : adresse du site écartée du Site en direct (http://), à montrer.
}) => request<{ slug: string; notice: string | null }>('projects', p);
// Adresse du Site en direct d'un projet existant (https, origine seule).
export const setSiteUrl = (url: string) => request<Config>('site', { url });
// Plan GitHub, G3 : dépôt lu en mémoire sur le poste, proposition sur le jeu
// enregistré, plan de remplacement gardé dans le projet.
export interface RepoResult {
  config: Config;
  mode: 'create' | 'attach';
  changes: Change[];
  rejected: string[];
  report: RepoReport;
  source: {
    repo: string;
    ref: string;
    subdir: string | null;
    commit: string | null;
    tailwind: 'v3' | 'v4' | 'inconnu' | null;
    skipped: { filtered: number; tooLarge: number; links: number; unsafe: number };
    truncated: boolean;
  };
}
export interface RepoPlanSummary {
  date: string;
  repo: string;
  ref: string;
  subdir: string | null;
  commit: string | null;
  mode: 'create' | 'attach';
  report: RepoReport;
  tokenCount: number;
  entryCount: number;
  truncated: boolean;
  files: { file: string; count: number }[];
}
export const readProjectRepo = (mode: 'create' | 'attach') => request<RepoResult>('repo', { action: 'read', mode });
export const attachRepo = (repo: string, base: string, subdir: string) =>
  request<RepoResult>('repo', { action: 'attach', mode: 'attach', repo, base, subdir });
export const getRepoPlan = () => request<RepoPlanSummary | null>('repo/plan');
// G6 : aperçu exact de l'envoi à l'agent (rien ne part), puis envoi confirmé.
export interface AgentPreview {
  nonce: string;
  values: { value: string; kind: 'color' | 'length' | 'font'; normalized: string; count: number }[];
  excerpts: { file: string; line: number; selector: string | null; text: string; value: string }[];
  files: { file: string; lines: number }[];
  lines: number;
}
export const previewRepoAgent = () => request<AgentPreview>('repo/agent/preview', {});
export const sendRepoAgent = (nonce: string) =>
  request<{ reason: string; changes: Change[]; dropped: number }>('repo/agent/send', { nonce });
// Lot 5 : styles d'un site lus sur le poste et proposition sur le jeu enregistré.
export type ExtractResult = ExtractProposal & { inventory: SiteInventory };
export const extractSite = (url: string) => request<ExtractResult>('extract', { url });
export const propose = (revision: number, changes: Change[]) =>
  request<Proposal>('proposals', { revision, changes });
export const proposeImport = (revision: number, tokens: unknown) =>
  request<Proposal>('import', { revision, tokens });
export const proposeUndo = (revision: number, id: string) =>
  request<Proposal>('undo', { revision, id });
export const commit = (proposal: Proposal) =>
  request<State>('commit', { id: proposal.id });
export const accept = (revision: number) =>
  request<VersionSummary & { github: GithubResult | null }>('accept', { revision });
// Pull request sur le code du projet après une version acceptée.
// `summary` : PR qui modifie le code (projet lu dans un dépôt, G5), même forme que `RepoPrSummary` de github.ts.
export interface RepoPrSummary {
  files: number;
  written: number;
  changed: number;
  added: number;
  removed: number;
  skipped: number;
  unmapped: number;
  // Variables du dépôt jamais reprises dans l'atelier (recette du 2026-11-17).
  untaken?: number;
}
export type GithubResult =
  | { status: 'opened' | 'updated'; branch: string; url: string; summary?: RepoPrSummary }
  | { status: 'unchanged'; branch: null; url: null; summary?: RepoPrSummary }
  | { status: 'error'; message: string };
export const publishGithub = (revision: number) => request<GithubResult>('github/publish', { revision });
export const getVersions = () => request<VersionSummary[]>('versions');
// Fiches envoyées par le plugin Figma, en attente d'import par diff.
export interface Inbox {
  receivedAt: string;
  report: string[];
  file: { format: 'ds-studio-components/1'; source?: string; components: Record<string, unknown> };
}
export const getInbox = () => request<Inbox | null>('inbox');
export const clearInbox = () => request<null>('inbox/clear', {});
export const getVersion = (revision: number) =>
  request<VersionSummary & { set: TokenSet }>(`version?revision=${revision}`);
export function downloadText(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
  date: string;
  proposal?: { reason: string; changes: Change[] };
  usage?: { prompt: number; completion: number };
}
export interface AssistantState {
  enabled: boolean;
  // Pourquoi l'assistant est grisé : pas de compte connecté, ou serveur injoignable.
  reason: 'account' | 'offline' | null;
  model: string;
  messages: AssistantMessage[];
}
export const getAssistant = () => request<AssistantState>('assistant');
export const askAssistant = (message: string) =>
  request<{ messages: AssistantMessage[] }>('assistant/chat', { message });
export const resetAssistant = () => request<{ messages: AssistantMessage[] }>('assistant/reset', {});
export interface Inspiration {
  id: string;
  kind: 'image' | 'capture';
  name: string;
  url?: string;
}
export interface Direction {
  name: string;
  intention: string;
  rationale: string;
  fonts: { heading: string; body: string };
  changes: Change[];
  dropped: number;
  droppedReasons?: string[];
}
export interface WallState {
  enabled: boolean;
  reason: 'account' | 'offline' | null;
  inspirations: Inspiration[];
  result?: {
    date: string;
    model: string;
    note: string;
    directions: Direction[];
    usage?: { prompt: number; completion: number };
  };
}
export const getWall = () => request<WallState>('wall');
export const wallFileUrl = (slug: string, id: string) =>
  `/api/wall/file?project=${encodeURIComponent(slug)}&id=${encodeURIComponent(id)}`;
export const addImage = (name: string, dataUrl: string) => request<Inspiration>('wall/image', { name, dataUrl });
export const addLink = (url: string) => request<Inspiration>('wall/link', { url });
export const removeInspiration = (id: string) => request<WallState>('wall/remove', { id });
export const proposeDirections = (note: string, count: number) =>
  request<NonNullable<WallState['result']>>('wall/directions', { note, count });
