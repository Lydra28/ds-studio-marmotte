// Comptes, sessions et jetons de mail (étape 2.2 du lot 2). Mot de passe +
// adresse vérifiée ; session = jeton aléatoire porté en `Authorization:
// Bearer` (app) ou en cookie `ds_session` (site), dont seule l'empreinte est
// en base. Les jetons de mail sont à usage unique et datés. Aucune
// énumération silencieuse : les messages disent ce qui se passe, l'audience
// est celle d'un outil de designers, Cloudflare limite le débit devant.
import { askedLang, issueKey, langQuery, pageLang, requestLang, sitePath, tr, type Lang, type ServerKey } from './i18n.js';
import { createHash, randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import { ApiError, type Deps } from './core.js';
import { hashPassword, verifyPassword } from './passwords.js';
import { addCredits, WELCOME_CENTS } from './credits.js';
import { oauthRoutes } from './oauth.js';
import { requestIpKey } from './ip-key.js';

export interface Account {
  id: string;
  email: string;
  plan: 'free' | 'pro';
  gifted: boolean;
  dailyCapCents: number;
  /** Crédits prépayés restants, centimes d'euro (lot 4) ; un appel peut les passer sous zéro. */
  creditCents: number;
  /** Crédits inclus chaque mois dans Pro, centimes d'euro. */
  monthlyIncludedCents: number;
  emailVerifiedAt: string | null;
  createdAt: string;
  /** Stripe (lot 4) : client et abonnement, `null` tant que le compte n'a rien acheté. */
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  /** Statut Stripe de l'abonnement (active, trialing, past_due, canceled…). */
  subscriptionStatus: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** Début de la période des crédits inclus Pro (remis à chaque facture payée) ; `null` : mois civil UTC. */
  includedSince: string | null;
  /** Crédit de bienvenue posé, à la confirmation du mail. */
  welcomeCreditedAt: string | null;
  /** Langue des mails et de la page de paiement (migration 0009). */
  lang: Lang;
}
export interface Session {
  tokenHash: string;
  client: 'app' | 'site';
  expiresAt: Date;
}

export const SESSION_DAYS = 30;
export const VERIFY_HOURS = 24;
export const RESET_HOURS = 1;
export const COOKIE = 'ds_session';
// Freins des mails (revue du 2026-11-13, n° 9) : sans eux, une boucle sur
// /resend, /forgot ou /signup remplit la boîte d'un tiers et vide le quota
// d'envoi, donc plus aucune confirmation de compte.
/** Délai entre deux mails du même type (confirmation, code) pour un compte. */
export const MAIL_GAP_SECONDS = 60;
/** Comptes créés par heure depuis une même adresse IP (une salle de classe derrière une seule box passe). */
export const SIGNUPS_PER_IP_PER_HOUR = 30;
/** Comptes créés par heure, tous clients confondus : filet si l'adresse IP est falsifiée (revoir quand une heure normale dépasse 100 inscriptions). */
export const SIGNUPS_PER_HOUR = 300;
/** Échecs de mot de passe admis par adresse et par connexion (IP, /64 en IPv6) en 10 min, puis 429 avant tout calcul scrypt (audit du 2026-11-18, n° 5). */
export const LOGIN_FAILURES_PER_10_MIN = 10;
/** Échecs admis par adresse en 10 min, toutes connexions confondues : filet contre un dictionnaire réparti, assez haut pour qu'un tiers ne bloque pas le titulaire depuis une seule connexion (relecture du 2026-11-19). */
export const LOGIN_FAILURES_PER_ADDRESS_10_MIN = 100;
export const LOGIN_LOCKED: ServerKey = 'server.auth.loginLocked';

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('server.auth.emailInvalid' satisfies ServerKey)
  .max(200);
const passwordSchema = z
  .string()
  .min(10, 'server.auth.passwordShort' satisfies ServerKey)
  .max(200, 'server.auth.passwordLong' satisfies ServerKey);
const clientSchema = z.enum(['app', 'site']).default('app');

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const hours = (n: number) => n * 3600_000;
const days = (n: number) => n * 86400_000;

// Lecture du corps avec un message d'erreur lisible plutôt qu'une pile Zod.
export async function body<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  const raw = await c.req.json().catch(() => null);
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) throw new ApiError(issueKey(parsed.error.issues[0]?.message), 400);
  return parsed.data;
}

export type Row = {
  id: string;
  email: string;
  /** `null` : compte créé par Google ou GitHub, sans mot de passe (migration 0008). */
  password_hash: string | null;
  plan: 'free' | 'pro';
  gifted: boolean;
  daily_cap_cents: number;
  credit_cents: number;
  monthly_included_cents: number;
  email_verified_at: Date | string | null;
  created_at: Date | string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  current_period_end: Date | string | null;
  cancel_at_period_end: boolean;
  included_since: Date | string | null;
  welcome_credited_at: Date | string | null;
  lang: Lang;
};
const iso = (v: Date | string | null) => (v == null ? null : new Date(v).toISOString());
const toAccount = (r: Row): Account => ({
  id: r.id,
  email: r.email,
  plan: r.plan,
  gifted: r.gifted,
  dailyCapCents: r.daily_cap_cents,
  creditCents: Number(r.credit_cents),
  monthlyIncludedCents: r.monthly_included_cents,
  emailVerifiedAt: iso(r.email_verified_at),
  createdAt: iso(r.created_at) as string,
  stripeCustomerId: r.stripe_customer_id,
  stripeSubscriptionId: r.stripe_subscription_id,
  subscriptionStatus: r.subscription_status,
  currentPeriodEnd: iso(r.current_period_end),
  cancelAtPeriodEnd: r.cancel_at_period_end,
  includedSince: iso(r.included_since),
  welcomeCreditedAt: iso(r.welcome_credited_at),
  lang: r.lang,
});

const ACCOUNT_COLUMNS =
  'id, email, password_hash, plan, gifted, daily_cap_cents, credit_cents, monthly_included_cents, email_verified_at, created_at, ' +
  'stripe_customer_id, stripe_subscription_id, subscription_status, current_period_end, cancel_at_period_end, included_since, welcome_credited_at, lang';

export function authRoutes(deps: Deps) {
  const now = () => (deps.now ?? (() => new Date()))();
  const db = deps.db;

  async function accountByEmail(email: string) {
    const { rows } = await db.query<Row>(`SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE email = $1`, [email]);
    return rows[0];
  }

  const lifetime = (purpose: 'verify' | 'reset') => (purpose === 'verify' ? hours(VERIFY_HOURS) : hours(RESET_HOURS));
  async function issueEmailToken(accountId: string, purpose: 'verify' | 'reset', on: Pick<Deps['db'], 'query'> = db) {
    const token = newToken();
    await on.query('INSERT INTO email_tokens (token_hash, account_id, purpose, expires_at) VALUES ($1, $2, $3, $4)', [
      sha256(token),
      accountId,
      purpose,
      new Date(now().getTime() + lifetime(purpose)),
    ]);
    return token;
  }

  // Jeton d'un mail redemandé : émis seulement si aucun du même type n'est
  // parti pour ce compte depuis MAIL_GAP_SECONDS, sinon `null` (aucun mail).
  // Dernière émission lue sur l'expiration du dernier jeton (émission + durée
  // de vie), sans colonne de plus ; compte verrouillé le temps du contrôle :
  // une rafale en parallèle n'obtient qu'un jeton.
  async function issueSpaced(accountId: string, purpose: 'verify' | 'reset') {
    return db.transaction(async (tx) => {
      await tx.query('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', [accountId]);
      const { rows } = await tx.query<{ last: Date | string | null }>(
        'SELECT max(expires_at) AS last FROM email_tokens WHERE account_id = $1 AND purpose = $2',
        [accountId, purpose],
      );
      const last = rows[0]?.last;
      if (last != null && now().getTime() - (new Date(last).getTime() - lifetime(purpose)) < MAIL_GAP_SECONDS * 1000) return null;
      return issueEmailToken(accountId, purpose, tx);
    });
  }

  // Jeton de mail valide (bon usage, non consommé, non expiré) → compte ; le marque utilisé.
  async function consumeEmailToken(token: string, purpose: 'verify' | 'reset') {
    const { rows } = await db.query<{ account_id: string; expires_at: Date | string; used_at: Date | string | null }>(
      'SELECT account_id, expires_at, used_at FROM email_tokens WHERE token_hash = $1 AND purpose = $2',
      [sha256(token), purpose],
    );
    const row = rows[0];
    if (!row || row.used_at) throw new ApiError('server.auth.linkUsed', 400);
    if (new Date(row.expires_at) <= now()) throw new ApiError('server.auth.linkExpired', 400);
    await db.query('UPDATE email_tokens SET used_at = $2 WHERE token_hash = $1', [sha256(token), now()]);
    return row.account_id;
  }

  // Mail dans la langue du compte (à l'inscription : celle de la requête).
  async function sendVerification(account: { id: string; email: string; lang: Lang }, token: string) {
    // Site en ligne : page de confirmation du site (POST /verify) ; sinon la page minimale de l'API.
    const lang = account.lang;
    const link = deps.siteUrl
      ? `${deps.siteUrl}${sitePath(lang, '/compte/verifier/')}?token=${token}`
      : `${deps.publicUrl}/v1/auth/verify?token=${token}${langQuery(lang)}`;
    await deps.mailer.send({
      to: account.email,
      subject: tr(lang, 'mail.verify.subject'),
      text: tr(lang, 'mail.verify.body', { hours: VERIFY_HOURS, link }),
    });
  }

  async function openSession(accountId: string, client: 'app' | 'site') {
    const token = newToken();
    const expiresAt = new Date(now().getTime() + days(SESSION_DAYS));
    await db.query(
      'INSERT INTO sessions (token_hash, account_id, client, created_at, last_seen_at, expires_at) VALUES ($1, $2, $3, $4, $4, $5)',
      [sha256(token), accountId, client, now(), expiresAt],
    );
    await markActive(db, accountId, now());
    return { token, expiresAt };
  }

  // Session du site : cookie httpOnly, jamais lu par le script de la page.
  function siteCookie(c: Context, session: { token: string; expiresAt: Date }) {
    setCookie(c, COOKIE, session.token, {
      httpOnly: true,
      secure: deps.publicUrl.startsWith('https://'),
      sameSite: 'Lax',
      path: '/',
      expires: session.expiresAt,
      ...(deps.cookieDomain ? { domain: deps.cookieDomain } : {}),
    });
  }

  // Mail en échec : son jeton est retiré, pour que la demande suivante n'attende pas la minute.
  const sendOrForget = async (token: string, send: () => Promise<void>) => {
    try {
      await send();
    } catch (e) {
      await db.query('DELETE FROM email_tokens WHERE token_hash = $1', [sha256(token)]);
      throw e;
    }
  };

  const auth = new Hono();

  // Inscriptions récentes par adresse IP, et dernier signalement du plafond global.
  // Adresse lue dans `CF-Connecting-IP`, jamais `X-Forwarded-For` (que le
  // client écrit lui-même), comptée par /64 en IPv6 (`ipKey` d'ip-key.ts). Fiable une fois le secret d'origine en refus
  // (app.ts : une requête directe n'arrive plus ici) ; avant, falsifiable par
  // l'URL onrender.com, le plafond global reste le filet. Pas de compteur
  // commun aux requêtes sans secret : une règle Cloudflare absente ou fausse
  // pendant le premier temps bloquerait toutes les inscriptions.
  // shortcut: en mémoire, exact pour une seule instance Render (revoir avant plusieurs instances).
  const signupsByIp = new Map<string, number[]>();
  let capReportedAt = 0;

  // Plafonds d'inscription (formulaire et Google ou GitHub) : lève un 429, sinon
  // renvoie la fonction qui compte l'inscription une fois le compte créé.
  async function admitSignup(c: Context) {
    // Par adresse IP d'abord : un seul poste ne ferme pas les inscriptions aux autres.
    const ip = requestIpKey(c);
    const since = now().getTime() - hours(1);
    const mine = (signupsByIp.get(ip) ?? []).filter((at) => at > since);
    if (mine.length >= SIGNUPS_PER_IP_PER_HOUR) throw new ApiError('server.auth.signupsIp', 429);
    // Puis tous clients confondus : qui remplit ce plafond (adresses falsifiées)
    // ferme les inscriptions une heure, ce qui reste moins grave que des mails
    // envoyés sans borne ; signalé (Sentry) au premier refus de l'heure.
    const recent = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM accounts WHERE created_at > $1', [new Date(since)]);
    if (recent.rows[0].n >= SIGNUPS_PER_HOUR) {
      if (capReportedAt <= since) {
        capReportedAt = now().getTime();
        console.warn(`Inscriptions : plafond de ${SIGNUPS_PER_HOUR} par heure atteint, inscriptions refusées.`); // i18n-ignore : journal
        deps.report?.(new Error(`Inscriptions : plafond de ${SIGNUPS_PER_HOUR} par heure atteint`));
      }
      throw new ApiError('server.auth.signupsAll', 429);
    }
    return () => {
      // Mémoire bornée : les adresses sans inscription dans l'heure sont oubliées.
      if (signupsByIp.size > 10_000) for (const [key, list] of signupsByIp) if (!list.some((at) => at > since)) signupsByIp.delete(key);
      signupsByIp.set(ip, [...mine, now().getTime()]);
    };
  }

  auth.post('/signup', async (c) => {
    const data = await body(c, z.object({ email: emailSchema, password: passwordSchema }));
    if (await accountByEmail(data.email)) throw new ApiError('server.auth.emailTaken', 409);
    const counted = await admitSignup(c);
    const lang = requestLang(c);
    const { rows } = await db.query<{ id: string }>(
      'INSERT INTO accounts (email, password_hash, created_at, last_active_at, lang) VALUES ($1, $2, $3, $3, $4) RETURNING id',
      [data.email, await hashPassword(data.password), now(), lang],
    );
    counted();
    await sendVerification({ id: rows[0].id, email: data.email, lang }, await issueEmailToken(rows[0].id, 'verify'));
    return c.json({ ok: true, message: tr(lang, 'server.auth.signedUp') }, 201);
  });

  auth.post('/resend', async (c) => {
    const { email } = await body(c, z.object({ email: emailSchema }));
    const account = await accountByEmail(email);
    const token = account && !account.email_verified_at ? await issueSpaced(account.id, 'verify') : null;
    // Langue de la page qui redemande (site anglais), sinon celle du compte.
    if (account && token) await sendOrForget(token, () => sendVerification({ ...account, lang: askedLang(c) ?? account.lang }, token));
    return c.json({ ok: true, message: tr(requestLang(c), 'server.auth.resent') });
  });

  // Crédit de bienvenue (lot 4) : une génération, posée une seule fois par compte.
  async function welcome(accountId: string, on: Pick<Deps['db'], 'query'> = db) {
    if (await addCredits(on, { accountId, deltaCents: WELCOME_CENTS, reason: 'welcome', ref: `welcome:${accountId}`, now: now() }))
      await on.query('UPDATE accounts SET welcome_credited_at = $2 WHERE id = $1', [accountId, now()]);
  }
  const verify = async (token: string) => {
    const accountId = await consumeEmailToken(token, 'verify');
    await db.query('UPDATE accounts SET email_verified_at = COALESCE(email_verified_at, $2) WHERE id = $1', [accountId, now()]);
    await welcome(accountId);
  };
  auth.post('/verify', async (c) => {
    const { token } = await body(c, z.object({ token: z.string().min(10) }));
    await verify(token);
    return c.json({ ok: true, message: tr(requestLang(c), 'server.auth.verified') });
  });
  // Lien du mail ouvert dans un navigateur : une page minimale, sans site vitrine (lot 7).
  auth.get('/verify', async (c) => {
    const token = c.req.query('token') ?? '';
    const lang = pageLang(c);
    try {
      await verify(token);
      return c.html(htmlPage(lang, tr(lang, 'server.auth.verifiedTitle'), tr(lang, 'server.auth.verifiedPage')));
    } catch (e) {
      const message = e instanceof ApiError ? e.text(lang) : tr(lang, 'server.auth.unexpected');
      return c.html(htmlPage(lang, tr(lang, 'server.auth.linkRefusedTitle'), message), e instanceof ApiError ? (e.status as 400) : 500);
    }
  });

  // Essais de mot de passe (audit du 2026-11-18, n° 5), sur le modèle
  // d'`approvalsByAccount` d'oauth.ts. Deux comptes : par adresse saisie et
  // connexion (10), par adresse seule (100). Un tiers qui tape de faux mots de
  // passe depuis sa connexion ne bloque donc pas le titulaire depuis la sienne
  // (relecture du 2026-11-19). Compté par adresse saisie et non par compte
  // trouvé : une adresse inconnue est freinée pareil, le 429 ne dit pas si le
  // compte existe. Chaque essai est noté avant le scrypt (une rafale en
  // parallèle ne passe pas le plafond) et oublié s'il réussit : seuls les
  // échecs restent. Une connexion réussie ou un « mot de passe oublié » mené à
  // bien efface les deux (preuve du mot de passe ou de la boîte mail).
  // shortcut: en mémoire, exact pour une seule instance Render (revoir avant plusieurs instances).
  const loginTries = new Map<string, number[]>();
  let loginPrunedAt = 0;
  // Une adresse mail valide ne contient pas d'espace : séparateur sans ambiguïté.
  const pairKey = (email: string, ip: string) => `${email} ${ip}`;
  function admitLogin(email: string, ip: string): () => void {
    const at = now().getTime();
    const since = at - 600_000;
    // Nettoyage au plus une fois par minute : pas de balayage à chaque essai.
    if (loginTries.size > 10_000 && at - loginPrunedAt > 60_000) {
      loginPrunedAt = at;
      for (const [key, list] of loginTries) if (!list.some((t) => t > since)) loginTries.delete(key);
    }
    const keys = [pairKey(email, ip), email];
    const limits = [LOGIN_FAILURES_PER_10_MIN, LOGIN_FAILURES_PER_ADDRESS_10_MIN];
    const lists = keys.map((key) => (loginTries.get(key) ?? []).filter((t) => t > since));
    if (lists.some((list, i) => list.length >= limits[i])) throw new ApiError(LOGIN_LOCKED, 429);
    keys.forEach((key, i) => loginTries.set(key, [...lists[i], at]));
    return () => keys.forEach((key) => loginTries.delete(key));
  }
  function forgetLogins(email: string) {
    for (const key of loginTries.keys()) if (key === email || key.startsWith(`${email} `)) loginTries.delete(key);
  }

  auth.post('/login', async (c) => {
    const data = await body(c, z.object({ email: emailSchema, password: passwordSchema.or(z.string()), client: clientSchema }));
    const succeeded = admitLogin(data.email, requestIpKey(c));
    const account = await accountByEmail(data.email);
    if (account && account.password_hash === null)
      throw new ApiError('server.auth.oauthOnly', 401);
    if (!account || !(await verifyPassword(data.password, account.password_hash as string))) throw new ApiError('server.auth.badCredentials', 401);
    succeeded();
    if (!account.email_verified_at) throw new ApiError('server.auth.unverified', 403);
    const session = await openSession(account.id, data.client);
    if (data.client === 'site') {
      siteCookie(c, session);
      // Le site ne voit jamais le jeton : il vit dans le cookie httpOnly seul.
      return c.json({ expiresAt: session.expiresAt.toISOString(), account: toAccount(account) });
    }
    return c.json({ token: session.token, expiresAt: session.expiresAt.toISOString(), account: toAccount(account) });
  });

  auth.post('/forgot', async (c) => {
    const { email } = await body(c, z.object({ email: emailSchema }));
    const account = await accountByEmail(email);
    const token = account ? await issueSpaced(account.id, 'reset') : null;
    if (account && token) {
      const lang = askedLang(c) ?? account.lang;
      await sendOrForget(token, () => deps.mailer.send({
        to: account.email,
        subject: tr(lang, 'mail.reset.subject'),
        text: tr(lang, 'mail.reset.body', { hours: RESET_HOURS, token }),
      }));
    }
    return c.json({ ok: true, message: tr(requestLang(c), 'server.auth.forgotSent') });
  });

  auth.post('/reset', async (c) => {
    const data = await body(c, z.object({ token: z.string().min(10), password: passwordSchema }));
    const accountId = await consumeEmailToken(data.token, 'reset');
    const changed = await db.query<{ email: string }>(
      'UPDATE accounts SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, $3) WHERE id = $1 RETURNING email',
      [accountId, await hashPassword(data.password), now()],
    );
    // Boîte mail prouvée : les essais comptés sur cette adresse tombent.
    if (changed.rows[0]) forgetLogins(changed.rows[0].email);
    // Toute session ouverte avec l'ancien mot de passe tombe, et les liaisons
    // d'app approuvées mais pas encore récupérées (sinon session neuve après coup).
    await db.query('DELETE FROM sessions WHERE account_id = $1', [accountId]);
    await db.query('DELETE FROM app_links WHERE account_id = $1', [accountId]);
    return c.json({ ok: true, message: tr(requestLang(c), 'server.auth.passwordChanged') });
  });

  // Connexion avec Google ou GitHub, et connexion de l'app par le site (oauth.ts).
  auth.route('/', oauthRoutes(deps, { openSession, siteCookie, admitSignup, welcome, toAccount, accountColumns: ACCOUNT_COLUMNS }));

  auth.post('/logout', async (c) => {
    const token = bearer(c);
    if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
    deleteCookie(c, COOKIE, { path: '/', ...(deps.cookieDomain ? { domain: deps.cookieDomain } : {}) });
    return c.body(null, 204);
  });

  return auth;
}

// Activité du compte (durées de conservation, server/retention.ts) : une
// connexion ou une requête authentifiée repousse la suppression pour
// inactivité et annule l'avertissement déjà parti.
async function markActive(db: Pick<Deps['db'], 'query'>, accountId: string, at: Date) {
  await db.query('UPDATE accounts SET last_active_at = $2, inactivity_warned_at = NULL WHERE id = $1', [accountId, at]);
}

const bearer = (c: Context) => {
  const header = c.req.header('authorization');
  if (header?.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
  return getCookie(c, COOKIE) ?? null;
};

// Compte de la session portée par la requête, ou 401. Prolonge la session
// (glissante) au plus une fois par heure.
export function requireAccount(deps: Deps) {
  const now = () => (deps.now ?? (() => new Date()))();
  return async (c: Context): Promise<Account> => {
    const token = bearer(c);
    if (!token) throw new ApiError('server.auth.loginRequired', 401);
    const { rows } = await deps.db.query<Row & { expires_at: Date | string; last_seen_at: Date | string; token_hash: string }>(
      `SELECT a.${ACCOUNT_COLUMNS.split(', ').join(', a.')}, s.expires_at, s.last_seen_at, s.token_hash
       FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = $1`,
      [sha256(token)],
    );
    const row = rows[0];
    if (!row || new Date(row.expires_at) <= now()) throw new ApiError('server.auth.sessionExpired', 401);
    if (now().getTime() - new Date(row.last_seen_at).getTime() > hours(1)) {
      await deps.db.query('UPDATE sessions SET last_seen_at = $2, expires_at = $3 WHERE token_hash = $1', [
        row.token_hash,
        now(),
        new Date(now().getTime() + days(SESSION_DAYS)),
      ]);
      await markActive(deps.db, row.id as string, now());
    }
    // Langue suivie : celle que l'app ou le site demande (mails, paiement).
    const lang = askedLang(c);
    if (lang && lang !== row.lang) {
      await deps.db.query('UPDATE accounts SET lang = $2 WHERE id = $1', [row.id, lang]);
      row.lang = lang;
    }
    return toAccount(row);
  };
}

/** Client de la session portée par la requête (`app` ou `site`), après `requireAccount`. */
export function sessionClient(deps: Deps) {
  return async (c: Context): Promise<string | null> => {
    const token = bearer(c);
    if (!token) return null;
    const { rows } = await deps.db.query<{ client: string }>('SELECT client FROM sessions WHERE token_hash = $1', [sha256(token)]);
    return rows[0]?.client ?? null;
  };
}

export const htmlPage = (lang: Lang, title: string, text: string) =>
  `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>DS-Studio · ${title}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#0b0b0c;color:#f2f1ec;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:28rem;padding:2rem}h1{color:#e8ff3a;font-size:1.4rem}</style></head>
<body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;
