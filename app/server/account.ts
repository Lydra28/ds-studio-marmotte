import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { verifyLicense, type LicenseCheck, type LicensePayload } from '../../server/license.js';
import { atomicWrite, readPrivate } from './files.js';
import { StudioError } from './store.js';
import { t, getLang } from '../shared/i18n.js';

// Compte DS-Studio dans l'app (lot 3) : le serveur local porte la session
// (jeton dans `account.json` du dossier de réglages, jamais rendu au
// navigateur), la licence signée vérifiée hors ligne avec la clé publique
// embarquée, et l'usage lu sur `/v1/me`. Seul module qui parle au serveur
// distant : l'agent et le Mur passent par `relay`, avec le jeton du compte.
export const DEFAULT_API_URL = 'https://api.design-system-studio.fr';
export type Origin = 'assistant' | 'wall';
export type Tier = 'free' | 'pro';
export type OffReason = 'account' | 'offline';
export type Pack = '5' | '10' | '20';
export interface Subscription {
  status: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

// Textes traduits à l'appel (langue de l'interface), jamais au chargement.
export const notConnected = () => t('server.account.notConnected');
const OFFLINE = 'server.account.offline';
const SESSION_LOST = 'server.account.sessionLost';
type Notice = typeof OFFLINE | typeof SESSION_LOST;

// Rafraîchissement de `/v1/me` toutes les 10 min en ligne, nouvel essai toutes
// les 60 s hors ligne ; licence renouvelée après 6 h ou dès qu'elle n'est plus valide.
const TICK_MS = 60_000;
const REFRESH_MS = 10 * 60_000;
const LICENSE_RENEW_MS = 6 * 3600_000;

const storedSchema = z
  .object({
    token: z.string().min(10),
    email: z.string(),
    license: z.string().nullable().default(null),
    licenseAt: z.string().nullable().default(null),
  })
  .strict();
type Stored = z.infer<typeof storedSchema>;

// Catalogue du serveur (lot 7, `catalog` de server/billing.ts) : prix en
// centimes d'euro, seule source des montants affichés par l'app.
export interface Catalog {
  currency: 'eur';
  mode: 'live' | 'test' | 'off';
  pro: { amountCents: number; interval: 'month'; includedCents: number };
  packs: { pack: '5' | '10' | '20'; amountCents: number }[];
  welcomeCents: number;
  generationCents: { wall: number; assistant: number };
}

// Ce que `/v1/me` rend (server/app.ts) ; l'app n'en lit que ces champs.
interface Me {
  email: string;
  plan: Tier;
  tier?: Tier;
  gifted: boolean;
  dailyCapCents: number;
  /** Centimes d'euro (lot 4). */
  creditCents: number;
  welcome?: boolean;
  subscription?: Subscription | null;
  usage?: { todayCents: number; monthCents: number; resetAt: string; includedLeftCents: number };
  catalog?: Catalog;
}

/** Connexion par le site en cours (Google, GitHub ou mail, cadrage OAuth du 2026-11-16). */
export interface PendingLink {
  userCode: string;
  url: string;
  expiresAt: string;
}

export interface AccountStatus {
  status: 'none' | 'connected';
  /** Connexion par le site en attente d'approbation ; null sinon. */
  link: PendingLink | null;
  /** Faux dès qu'un appel au serveur a échoué (réseau), vrai au suivant qui aboutit. */
  online: boolean;
  email: string | null;
  /** Palier effectif : celui d'une licence valide ou en grâce, sinon gratuit. */
  tier: Tier;
  /** Palier du compte côté serveur (abonnement), que la licence peut suivre avec retard. */
  plan: Tier;
  gifted: boolean;
  /** Crédit de bienvenue encore entier : « une génération offerte ». */
  welcome: boolean;
  subscription: Subscription | null;
  license: { state: LicenseCheck['status'] | 'none'; expiresAt: string | null; graceUntil: string | null } | null;
  /** `todayCents`, `monthCents`, `dailyCapCents` : coût du modèle en centimes de dollar ; `includedLeftCents`, `creditCents` : centimes d'euro. */
  usage: { todayCents: number; monthCents: number; resetAt: string; includedLeftCents: number; creditCents: number; dailyCapCents: number } | null;
  /** Prix du serveur, connus après le premier `/v1/me` ; null avant (rien d'affiché en dur). */
  catalog: Catalog | null;
  /** Dernier échec (réseau, session perdue), pour Réglages. */
  message: string | null;
}

export interface AccountOptions {
  /** Dossier de `account.json` (réglages de l'utilisateur). */
  dir: string;
  apiUrl?: string;
  /** Clé publique PEM des licences ; absente ou nulle : aucune licence vérifiable, palier gratuit. */
  publicKey?: string | null;
  fetch?: typeof fetch;
  now?: () => Date;
}

export class AccountClient {
  private stored: Stored | null = null;
  private me: Me | null = null;
  private online = true;
  // Clé du message, traduite à chaque `status()`.
  private message: Notice | null = null;
  private refreshedAt = 0;
  /** Lien demandé au serveur : le `deviceCode` ne quitte jamais ce processus. */
  private pending: (PendingLink & { deviceCode: string }) | null = null;
  /** Demande de session en cours : deux sondages (deux fenêtres) n'en font qu'un. */
  private polling: Promise<AccountStatus> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly file: string;
  private readonly apiUrl: string;
  private readonly now: () => Date;
  private constructor(private readonly options: AccountOptions) {
    this.file = path.join(options.dir, 'account.json');
    this.apiUrl = (options.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, '');
    this.now = options.now ?? (() => new Date());
  }

  // Relit la session gardée sur le poste ; un fichier illisible vaut « déconnecté ».
  static async open(options: AccountOptions) {
    const client = new AccountClient(options);
    try {
      client.stored = storedSchema.parse(JSON.parse(await readPrivate(client.file, 100_000)));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('account.json illisible : compte déconnecté.'); // i18n-ignore : journal
    }
    return client;
  }

  private async save() {
    await fs.mkdir(this.options.dir, { recursive: true, mode: 0o700 });
    await atomicWrite(this.file, JSON.stringify(this.stored, null, 2) + '\n');
  }
  private async forget(message: Notice | null) {
    this.pending = null;
    this.stored = null;
    this.me = null;
    this.message = message;
    await fs.rm(this.file, { force: true });
  }

  // Un appel au serveur : JSON dans les deux sens, jeton de session ajouté
  // (sauf `auth: false`), erreurs du serveur transmises telles quelles avec
  // leur statut, réseau coupé → hors ligne, session refusée → déconnexion.
  private async api<T = Record<string, unknown>>(
    route: string,
    init: { json?: unknown; method?: string; auth?: boolean; origin?: Origin; timeoutMs?: number; keepalive?: boolean } = {},
  ): Promise<T> {
    // Langue de l'interface : erreurs du serveur, mails et paiement du compte (lot 3).
    const headers: Record<string, string> = { 'x-ds-lang': getLang() };
    if (init.json !== undefined) headers['content-type'] = 'application/json';
    if (init.auth !== false) {
      if (!this.stored) throw new StudioError(notConnected(), 503);
      headers.authorization = `Bearer ${this.stored.token}`;
    }
    if (init.origin) headers['x-ds-origin'] = init.origin;
    if (init.keepalive) headers['x-ds-keepalive'] = '1';
    let response: Response;
    let text: string;
    try {
      response = await (this.options.fetch ?? fetch)(this.apiUrl + route, {
        method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
        headers,
        body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
        signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
      });
      // Corps lu ici aussi : une réponse coupée en cours de lecture (réseau
      // instable) est une panne de réseau comme une autre.
      text = await response.text();
    } catch {
      this.online = false;
      this.message = OFFLINE;
      throw new StudioError(t(OFFLINE), 502);
    }
    this.online = true;
    this.message = null;
    let body: Record<string, unknown> = {};
    try {
      body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      body = {};
    }
    if (response.status === 401 && init.auth !== false) {
      await this.forget(SESSION_LOST);
      throw new StudioError(t(SESSION_LOST), 401);
    }
    if (!response.ok)
      throw new StudioError(typeof body.error === 'string' ? body.error : t('server.account.serverError', { status: response.status }), response.status);
    // Réponse avec maintien : 200 envoyé avant la fin, échec dans le corps.
    if (init.keepalive && typeof body.error === 'string' && typeof body.status === 'number') throw new StudioError(body.error, body.status);
    return body as T;
  }

  async signup(email: string, password: string) {
    const r = await this.api<{ message?: string }>('/v1/auth/signup', { json: { email, password }, auth: false });
    return r.message ?? t('server.account.created');
  }
  async login(email: string, password: string) {
    this.pending = null; // un sondage en vol n'écrase plus cette session
    const r = await this.api<{ token: string; account: Me }>('/v1/auth/login', { json: { email, password, client: 'app' }, auth: false });
    this.stored = { token: r.token, email: r.account.email, license: null, licenseAt: null };
    this.me = r.account;
    await this.save();
    await this.refresh();
    return this.status();
  }
  // Connexion par le site (cadrage OAuth du 2026-11-16) : le serveur rend un
  // code court et l'adresse de la page « Connecter l'app », que Réglages
  // ouvre dans le navigateur ; connecté sur le site (Google, GitHub ou mail),
  // un clic approuve, et `linkPoll` récupère la session comme `login`.
  async linkStart() {
    if (this.stored) throw new StudioError(t('server.account.alreadyConnected'), 409);
    const r = await this.api<Record<string, unknown>>('/v1/auth/app-link', { method: 'POST', auth: false });
    // Réponse du serveur distant rendue au navigateur (lien ouvert, `href`) :
    // jamais une adresse `javascript:` ou autre ; http seulement contre un
    // serveur en http (développement, tests).
    const url = typeof r.url === 'string' && URL.canParse(r.url) ? new URL(r.url) : null;
    const schemes = this.apiUrl.startsWith('http://') ? ['https:', 'http:'] : ['https:'];
    const expires = typeof r.expiresAt === 'string' ? Date.parse(r.expiresAt) : NaN;
    if (typeof r.deviceCode !== 'string' || typeof r.userCode !== 'string' || !url || !schemes.includes(url.protocol) || Number.isNaN(expires))
      throw new StudioError(t('server.account.linkUnreadable'), 502);
    this.pending = { deviceCode: r.deviceCode, userCode: r.userCode, url: url.toString(), expiresAt: new Date(expires).toISOString() };
    return this.status();
  }
  linkCancel() {
    this.pending = null;
    return this.status();
  }
  linkPoll() {
    this.polling ??= this.pollOnce().finally(() => (this.polling = null));
    return this.polling;
  }
  private async pollOnce() {
    const p = this.pending;
    if (!p) return this.status();
    if (new Date(p.expiresAt).getTime() <= this.now().getTime()) {
      this.pending = null;
      throw new StudioError(t('server.account.linkExpired'), 410);
    }
    let r: { pending?: boolean; token?: string; account?: Me };
    try {
      r = await this.api('/v1/auth/app-link/token', { json: { deviceCode: p.deviceCode }, auth: false });
    } catch (e) {
      // Refus du serveur (expiré, déjà servi) : le lien est perdu. Réseau : on réessaie.
      if (e instanceof StudioError && e.status === 410 && this.pending === p) this.pending = null;
      throw e;
    }
    if (r.pending || !r.token || !r.account) return this.status();
    // Annulé, déconnecté ou connecté par mot de passe pendant l'appel : rien n'est écrasé.
    if (this.pending !== p || this.stored) return this.status();
    this.pending = null;
    // shortcut: jeton remis une seule fois ; si `account.json` ne s'écrit pas,
    // l'erreur remonte et il faut relancer la connexion (rare, disque plein).
    // Revoir si un retour d'utilisateur le montre.
    this.stored = { token: r.token, email: r.account.email, license: null, licenseAt: null };
    this.me = r.account;
    await this.save();
    await this.refresh();
    return this.status();
  }

  async forgot(email: string) {
    const r = await this.api<{ message?: string }>('/v1/auth/forgot', { json: { email }, auth: false });
    return r.message ?? t('server.account.mailSent');
  }
  async reset(code: string, password: string) {
    const r = await this.api<{ message?: string }>('/v1/auth/reset', { json: { token: code, password }, auth: false });
    return r.message ?? t('server.account.passwordChanged');
  }
  async logout() {
    this.pending = null;
    if (this.stored) await this.api('/v1/auth/logout', { method: 'POST' }).catch(() => {});
    await this.forget(null);
    return this.status();
  }

  // Compte et usage à jour, licence renouvelée quand il faut. N'échoue jamais :
  // un problème se lit dans `status().message` et `online`.
  async refresh() {
    if (!this.stored) return this.status();
    try {
      this.me = await this.api<Me>('/v1/me');
      this.refreshedAt = this.now().getTime();
      const check = this.license();
      const age = this.stored.licenseAt ? this.now().getTime() - new Date(this.stored.licenseAt).getTime() : Infinity;
      // Palier changé côté serveur (abonnement pris ou résilié, compte offert) : licence renouvelée sans attendre.
      const effective: Tier = this.me.gifted ? 'pro' : this.me.plan;
      const stale = check?.status === 'valid' && (check.payload.tier !== effective || check.payload.gifted !== this.me.gifted);
      if (!check || check.status !== 'valid' || age >= LICENSE_RENEW_MS || stale) {
        const issued = await this.api<{ license: string }>('/v1/license', { method: 'POST' });
        this.stored.license = issued.license;
        this.stored.licenseAt = this.now().toISOString();
        await this.save();
      }
    } catch (e) {
      // Hors ligne ou session perdue : déjà noté par `api`. Toute autre erreur
      // (écriture d'`account.json` refusée…) est journalisée, jamais relancée :
      // la minuterie appelle `refresh` sans l'attendre, et un rejet non géré
      // arrêtait le serveur local (revue du 2026-11-13, n° 10).
      if (!(e instanceof StudioError)) console.error('Compte : rafraîchissement en échec.', e); // i18n-ignore : journal
    }
    return this.status();
  }

  // Appel du relais (agent, Mur) : corps OpenRouter transmis tel quel,
  // réponse OpenRouter telle quelle ; 402, 429, 502, 503 du serveur remontent
  // avec leur message.
  // Maintien (2026-11-04) : le serveur répond tout de suite et garde la
  // connexion ouverte (coupure de Cloudflare à 100 s) ; une génération du Mur
  // dépasse souvent 2 min, d'où 5 min pour le Mur, 2 min pour l'agent.
  relay<T = Record<string, unknown>>(body: unknown, origin: Origin) {
    return this.api<T>('/v1/relay/chat', { json: body, origin, keepalive: true, timeoutMs: origin === 'wall' ? 300_000 : 120_000 });
  }

  // Achats (lot 4) : le serveur rend l'adresse d'une page Stripe (Checkout ou
  // portail), que Réglages ouvre dans le navigateur ; le compte change ensuite
  // par webhook, visible au rafraîchissement suivant.
  checkout(kind: 'pro' | 'credits', pack?: Pack) {
    return this.api<{ url: string }>('/v1/billing/checkout', { json: { kind, pack } });
  }
  portal() {
    return this.api<{ url: string }>('/v1/billing/portal', { json: {} });
  }

  // La licence gardée, vérifiée avec la clé publique à l'instant présent.
  license(): LicenseCheck | null {
    if (!this.stored?.license) return null;
    if (!this.options.publicKey) return { status: 'invalid', reason: 'clé publique absente' }; // i18n-ignore : raison interne, jamais affichée
    return verifyLicense(this.options.publicKey, this.stored.license, this.now());
  }

  status(): AccountStatus {
    const check = this.license();
    const payload: LicensePayload | null = check && check.status !== 'invalid' ? check.payload : null;
    const live = check && (check.status === 'valid' || check.status === 'grace');
    const u = this.me?.usage;
    return {
      status: this.stored ? 'connected' : 'none',
      link: this.pending && !this.stored ? { userCode: this.pending.userCode, url: this.pending.url, expiresAt: this.pending.expiresAt } : null,
      online: this.online,
      email: this.stored?.email ?? null,
      tier: live && payload ? payload.tier : 'free',
      plan: this.me?.plan ?? 'free',
      gifted: live && payload ? payload.gifted : false,
      welcome: this.me?.welcome ?? false,
      subscription: this.me?.subscription ?? null,
      license: this.stored
        ? {
            state: check?.status ?? 'none',
            expiresAt: payload ? new Date(payload.exp).toISOString() : null,
            graceUntil: payload ? new Date(payload.grace).toISOString() : null,
          }
        : null,
      usage:
        this.me && u
          ? {
              todayCents: u.todayCents,
              monthCents: u.monthCents,
              resetAt: u.resetAt,
              includedLeftCents: u.includedLeftCents,
              creditCents: this.me.creditCents,
              dailyCapCents: this.me.dailyCapCents,
            }
          : null,
      catalog: this.me?.catalog ?? null,
      message: this.message && t(this.message),
    };
  }

  // Les panneaux (agent, Mur, plugin) : actifs seulement connecté et en ligne.
  enabled(): { enabled: boolean; reason: OffReason | null } {
    if (!this.stored) return { enabled: false, reason: 'account' };
    if (!this.online) return { enabled: false, reason: 'offline' };
    return { enabled: true, reason: null };
  }
  off(reason: OffReason) {
    return reason === 'account' ? notConnected() : t(OFFLINE);
  }

  // Minuterie de fond : usage à jour, retour en ligne constaté sans action de
  // l'utilisateur. Sans effet sur l'arrêt du processus (`unref`).
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.stored) return;
      if (!this.online || this.now().getTime() - this.refreshedAt >= REFRESH_MS) void this.refresh();
    }, TICK_MS);
    this.timer.unref();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
