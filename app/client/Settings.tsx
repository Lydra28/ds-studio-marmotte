import { useEffect, useRef, useState, type FormEvent } from 'react';
import { accountChanged, ACCOUNT_HASH, Avatar, FigmaMark, GithubMark, GlassBadge, WELCOME_HASH } from './Chrome.js';
import {
  accountAction,
  desktopAction,
  getAccount,
  getGithub,
  getSettings,
  githubAction,
  setLanguage,
  type AccountAction,
  type AccountStatus,
  type DesktopAction,
  type GithubAction,
  type GithubRepo,
  type GithubStatus,
  type Pack,
  type Settings,
  type UpdateState,
} from './api.js';
import { getLang, LANG_NAMES, LANGS, longDate, money, moneyExact, shortTime, t, tn, type Lang } from '../shared/i18n.js';

// Réglages de l'application : compte DS-Studio (lot 3), lecture de ce que
// l'app sait d'elle-même, plus deux actions que seule l'app installée sait
// faire (changer de dossier, mettre à jour). Rien à éditer dans un fichier :
// c'est la page qui remplace le `.env` pour l'utilisateur.
const time = (iso: string) => shortTime(iso);
const day = (iso: string) => longDate(iso);
// Coût du modèle compté en centimes de dollar (1 crédit OpenRouter = 1 $) ; crédits et inclus Pro vendus en centimes d'euro (lot 4).
const dollars = (cents: number) => moneyExact(cents, 'USD');
const euros = (cents: number) => moneyExact(cents);
// Prix et débit moyen d'une génération : catalogue du serveur (lot 7,
// `catalog` de server/billing.ts), jamais recopiés ici.
const euroLabel = (cents: number) => money(cents);

function updateLabel(u: UpdateState | null) {
  if (!u) return t('update.external');
  switch (u.status) {
    case 'disabled':
      return u.reason ?? t('update.disabled');
    case 'idle':
      return t('update.idle');
    case 'checking':
      return t('update.checking');
    case 'up-to-date':
      return u.checkedAt ? t('update.upToDateAt', { time: time(u.checkedAt) }) : t('update.upToDate');
    case 'downloading':
      return t('update.downloading', { version: u.available ?? '', progress: u.progress ?? 0 });
    case 'ready':
      return t('update.ready', { version: u.available ?? '' });
    case 'error':
      return t('update.error', { message: u.message ?? t('update.unknownError') });
  }
}

const tierLabel = (a: AccountStatus) => (a.tier === 'pro' ? (a.gifted ? t('tier.proGifted') : 'Pro') : t('tier.free'));
function licenseLabel(a: AccountStatus) {
  const l = a.license;
  if (!l || l.state === 'none') return t('license.none');
  if (l.state === 'valid' && l.expiresAt) return t('license.valid', { date: day(l.expiresAt) });
  if (l.state === 'grace' && l.graceUntil) return t('license.grace', { date: day(l.graceUntil) });
  if (l.state === 'expired') return t('license.expired');
  return t('license.unreadable');
}
function subscriptionLabel(a: AccountStatus) {
  const s = a.subscription;
  if (!s || a.plan !== 'pro') return '';
  if (s.status === 'past_due') return t('subscription.pastDue');
  const end = s.currentPeriodEnd ? t('subscription.proUntil', { date: day(s.currentPeriodEnd) }) : 'Pro';
  return s.cancelAtPeriodEnd ? t('subscription.canceling', { end }) : t('subscription.renewing', { end });
}

// Formulaire hors connexion : connexion, création, mot de passe oublié (code
// par mail puis nouveau mot de passe). Adresse et mot de passe ne font que
// passer par le serveur local, qui garde le jeton de session pour lui.
type Mode = 'login' | 'signup' | 'forgot' | 'reset';
// Libellés lus au rendu (jamais au chargement du module : langue pas encore posée).
const TABS = [
  { id: 'login', label: 'auth.tab.login' },
  { id: 'signup', label: 'auth.tab.signup' },
  { id: 'forgot', label: 'auth.tab.forgot' },
] as const satisfies readonly { id: Mode; label: string }[];
const SUBMIT = {
  login: 'auth.submit.login',
  signup: 'auth.submit.signup',
  forgot: 'auth.submit.forgot',
  reset: 'auth.submit.reset',
} as const satisfies Record<Mode, string>;

// Après l'ouverture d'une page Stripe, le compte change par webhook côté
// serveur : l'app relit le compte toutes les WATCH_EVERY_MS et dès que la
// fenêtre reprend la main, pendant WATCH_MS, jusqu'au changement attendu
// (watchDone). « Actualiser » reste là.
export const WATCH_MS = 3 * 60_000;
// Connexion par le site : l'app demande sa session toutes les LINK_EVERY_MS
// (même valeur que `LINK_INTERVAL` de server/oauth.ts, à changer ensemble).
export const LINK_EVERY_MS = 2000;
export const WATCH_EVERY_MS = 3000;
export type WatchKind = 'credits' | 'pro' | 'portal';
const billingKey = (a: AccountStatus | undefined) =>
  a?.status === 'connected' ? JSON.stringify([a.plan, a.gifted, a.usage?.creditCents ?? null, a.subscription ?? null]) : '';
// Fin de l'attente : seulement le changement que l'achat produit, pour qu'une
// génération qui consomme des crédits pendant ce temps ne passe pas pour un
// paiement. Session perdue : fin aussi (rien à annoncer).
export function watchDone(kind: WatchKind, before: AccountStatus | undefined, a: AccountStatus) {
  if (a.status !== 'connected') return true;
  if (kind === 'pro') return a.plan === 'pro';
  if (kind === 'portal') return JSON.stringify([a.plan, a.subscription ?? null]) !== JSON.stringify([before?.plan, before?.subscription ?? null]);
  const was = before?.usage?.creditCents;
  const now = a.usage?.creditCents;
  // Solde inconnu au départ (hors ligne) : tout changement vaut paiement.
  if (was === undefined) return billingKey(a) !== billingKey(before);
  return now !== undefined && now > was;
}

// `compact` : formulaire seul, sans titre ni texte d'introduction (pop-in d'accueil).
export function AccountSection({
  account,
  onChange,
  compact = false,
}: {
  account: AccountStatus | undefined;
  onChange: (a: AccountStatus) => void;
  compact?: boolean;
}) {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Dernière page Stripe demandée : lien de secours si le navigateur n'a rien ouvert.
  const [payUrl, setPayUrl] = useState('');
  const [watch, setWatch] = useState<{ kind: WatchKind; before: AccountStatus | undefined; until: number } | null>(null);
  useEffect(() => {
    if (!watch) return;
    let pending = false;
    // Effet nettoyé (autre action, déconnexion, page quittée) : une réponse
    // encore en route ne touche plus à rien.
    let cancelled = false;
    const poll = async () => {
      if (pending || cancelled) return;
      if (Date.now() > watch.until) {
        setWatch(null);
        setNotice(
          watch.kind === 'portal'
            ? t('watch.portalTimeout')
            : t('watch.timeout'),
        );
        return;
      }
      pending = true;
      try {
        const r = await accountAction({ action: 'refresh' });
        if (cancelled || !watchDone(watch.kind, watch.before, r.account)) return;
        onChange(r.account);
        accountChanged();
        setWatch(null);
        setPayUrl('');
        const a = r.account;
        // Session perdue entre-temps : rien à annoncer, le formulaire de connexion revient.
        if (a.status !== 'connected') return;
        setNotice(
          watch.kind === 'portal'
            ? t('watch.portalDone')
            : watch.kind === 'pro'
              ? t('watch.proDone')
              : a.usage
                ? t('watch.creditsDone', { amount: euros(a.usage.creditCents) })
                : t('watch.paid'),
        );
      } catch {
        // Réseau coupé : on réessaie au prochain tour.
      } finally {
        pending = false;
      }
    };
    const timer = setInterval(() => void poll(), WATCH_EVERY_MS);
    const onFocus = () => void poll();
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [watch]);
  // Connexion par le site en attente : l'app demande sa session jusqu'à
  // l'approbation sur la page « Connecter l'app ». Réseau coupé : on
  // réessaie ; lien refusé ou expiré (le serveur local l'a retiré) : arrêt.
  const linkCode = account?.status === 'none' ? (account.link?.userCode ?? null) : null;
  useEffect(() => {
    if (!linkCode) return;
    let pending = false;
    let cancelled = false;
    const poll = async () => {
      if (pending || cancelled) return;
      pending = true;
      try {
        const r = await accountAction({ action: 'link-poll' });
        if (cancelled) return;
        onChange(r.account);
        if (r.account.status === 'connected') {
          accountChanged();
          setNotice(t('link.connected'));
        }
      } catch (e) {
        if (cancelled) return;
        const now = await getAccount().catch(() => null);
        if (cancelled || !now || now.link) return;
        onChange(now);
        // Connecté entre-temps (autre fenêtre, mot de passe) : rien à signaler.
        if (now.status === 'none') setError((e as Error).message);
      } finally {
        pending = false;
      }
    };
    const timer = setInterval(() => void poll(), LINK_EVERY_MS);
    const onFocus = () => void poll();
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [linkCode]);
  const startLink = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await accountAction({ action: 'link-start' });
      onChange(r.account);
      // Page du site dans le navigateur : l'app installée ouvre les liens externes dehors (desktop/main.mjs).
      if (r.account.link) window.open(r.account.link.url, '_blank', 'noopener');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const run = async (action: AccountAction, fields = false, buy?: { kind: 'pro' | 'credits'; pack?: Pack }) => {
    setBusy(true);
    setError('');
    setNotice('');
    // « Actualiser » pendant l'attente ne l'arrête pas ; toute autre action, si.
    if (action !== 'refresh') setWatch(null);
    try {
      const r = await accountAction(fields ? { action, email: email || undefined, password: password || undefined, code: code || undefined } : { action, ...buy });
      onChange(r.account);
      accountChanged();
      setNotice(r.message ?? '');
      setPassword('');
      if (r.url) {
        // Page Stripe dans le navigateur : l'app installée ouvre les liens externes dehors (desktop/main.mjs).
        setPayUrl(r.url);
        window.open(r.url, '_blank', 'noopener');
        // Base de comparaison : le compte que le serveur vient de rendre, pas celui affiché (peut-être relu il y a longtemps).
        setWatch({ kind: action === 'portal' ? 'portal' : buy?.kind === 'pro' ? 'pro' : 'credits', before: r.account, until: Date.now() + WATCH_MS });
        setNotice(
          action === 'portal'
            ? t('watch.portalOpened')
            : t('watch.payOpened'),
        );
      } else setPayUrl('');
      if (action === 'signup') setMode('login');
      if (action === 'forgot') setMode('reset');
      if (action === 'reset') {
        setMode('login');
        setCode('');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(mode, true);
  };
  const pick = (m: Mode) => {
    setMode(m);
    setError('');
    setNotice('');
  };
  if (account?.status === 'connected') {
    const a = account;
    const u = a.usage;
    return (
      <section className="settings-block account-block" aria-label={t('account.title')}>
        <div className="account-id">
          <Avatar account={a} large />
          <div>
            <p className="mono account-email">{a.email}</p>
            <span className={a.tier === 'pro' ? 'count ok' : 'count'}>{tierLabel(a)}</span>
          </div>
        </div>
        {/* Carte en verre : le solde et ce qu'on peut acheter, rien de technique. */}
        <div className="billing">
          <p className="billing-label">{a.gifted ? t('billing.gifted') : t('billing.balance')}</p>
          <p className="billing-amount">{u ? (a.gifted ? 'Pro' : euros(u.creditCents)) : '—'}</p>
          {u ? (
            <p className="billing-sub">
              {a.gifted ? t('billing.giftedSub') : a.welcome ? t('billing.welcome', { amount: euros(u.creditCents) }) : t('billing.available')}
            </p>
          ) : (
            <p className="billing-sub">{t('billing.offline')}</p>
          )}
          {u && a.plan === 'pro' && !a.gifted && (
            <p className="billing-sub">
              {t('billing.included', { amount: euros(u.includedLeftCents) })}
              {a.catalog && a.catalog.generationCents.wall > 0
                ? tn('billing.includedGenerations', Math.floor(u.includedLeftCents / a.catalog.generationCents.wall))
                : ''}
              .
            </p>
          )}
          {subscriptionLabel(a) && <p className="billing-sub">{subscriptionLabel(a)}</p>}
          {!a.gifted && !a.catalog && <p className="hint">{t('billing.noPrices')}</p>}
          {!a.gifted && a.catalog && (
            <>
              <div className="form-actions">
                {a.catalog.packs.map((p) => (
                  <button key={p.pack} disabled={busy} onClick={() => void run('checkout', false, { kind: 'credits', pack: p.pack })}>
                    {t('billing.topUp', { amount: euroLabel(p.amountCents) })}
                  </button>
                ))}
                {a.plan === 'pro' ? (
                  <button disabled={busy} onClick={() => void run('portal')}>
                    {t('billing.manage')}
                  </button>
                ) : (
                  <button className="primary" disabled={busy} onClick={() => void run('checkout', false, { kind: 'pro' })}>
                    {t(a.catalog.mode === 'test' ? 'billing.upgradeTest' : 'billing.upgrade', { amount: euroLabel(a.catalog.pro.amountCents) })}
                  </button>
                )}
              </div>
              <p className="hint">
                {t('billing.stripeHint')}
                {a.catalog.mode === 'test' ? t('billing.testHint') : ''}
              </p>
            </>
          )}
        </div>
        {notice && (
          <p className="message ok" role="status">
            {notice}
            {payUrl && (
              <>
                {' '}
                {t('billing.nothingOpened')}{' '}
                <a href={payUrl} target="_blank" rel="noopener noreferrer">
                  {t('billing.openPage')}
                </a>
                .
              </>
            )}
          </p>
        )}
        {a.message && (
          <p className="message error" role="alert">
            {a.message}
          </p>
        )}
        {error && (
          <p className="message error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button disabled={busy} onClick={() => void run('refresh')}>
            {t('common.refresh')}
          </button>
          <button disabled={busy} onClick={() => void run('logout')}>
            {t('account.logout')}
          </button>
        </div>
        {/* Pour le support : licence, serveur, coût du modèle. Replié. */}
        <details className="details">
          <summary>{t('account.details')}</summary>
          <dl>
            <dt>{t('account.license')}</dt>
            <dd>{licenseLabel(a)}</dd>
            <dt>{t('account.server')}</dt>
            <dd>{a.online ? t('account.online') : t('account.offline')}</dd>
            {u && (
              <>
                <dt>{t('account.today')}</dt>
                <dd>{t('account.todayUsage', { used: dollars(u.todayCents), cap: dollars(u.dailyCapCents) })}</dd>
                <dt>{t('account.month')}</dt>
                <dd>{t('account.monthUsage', { used: dollars(u.monthCents) })}</dd>
              </>
            )}
          </dl>
        </details>
      </section>
    );
  }
  return (
    <section
      className={compact ? 'account-compact' : 'settings-block'}
      {...(compact ? { 'aria-label': t('account.signinLabel') } : { 'aria-labelledby': 's-account' })}
    >
      {!compact && (
        <>
          <h2 id="s-account">{t('account.title')}</h2>
          <p className="hint">{t('account.intro')}</p>
        </>
      )}
      {account?.message && (
        <p className="message error" role="alert">
          {account.message}
        </p>
      )}
      <div className="account-tabs">
        {TABS.map((tab) => (
          <button key={tab.id} type="button" aria-pressed={mode === tab.id || (mode === 'reset' && tab.id === 'forgot')} onClick={() => pick(tab.id)}>
            {t(tab.label)}
          </button>
        ))}
      </div>
      <form className="account-form" aria-label={t('account.formLabel')} onSubmit={submit}>
        {mode !== 'reset' && (
          <label>
            {t('auth.email')}
            <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
        )}
        {mode === 'reset' && (
          <label>
            {t('auth.code')}
            <input required autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.trim())} />
          </label>
        )}
        {mode !== 'forgot' && (
          <label>
            {mode === 'reset' ? t('auth.newPassword') : t('auth.password')}
            <input
              type="password"
              required
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        )}
        {mode === 'signup' && <p className="hint">{t('auth.signupHint')}</p>}
        {mode === 'forgot' && <p className="hint">{t('auth.forgotHint')}</p>}
        {notice && (
          <p className="message ok" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="message error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button className="primary" type="submit" disabled={busy}>
            {t(SUBMIT[mode])}
          </button>
          {mode === 'reset' && (
            <button type="button" onClick={() => pick('login')}>
              {t('common.cancel')}
            </button>
          )}
        </div>
      </form>
      {/* Connexion par le site : Google, GitHub ou mail, approuvée en un clic (cadrage OAuth du 2026-11-16). */}
      <div className="account-link" aria-label={t('link.group')} role="group">
        <p className="account-or">
          <span>{t('common.or')}</span>
        </p>
        {account?.link ? (
          <>
            <p className="hint">{t('link.hint')}</p>
            <p className="mono link-code" aria-label={t('link.codeLabel')}>
              {account.link.userCode}
            </p>
            <div className="form-actions">
              <a className="button" href={account.link.url} target="_blank" rel="noopener noreferrer">
                {t('link.reopen')}
              </a>
              <button type="button" disabled={busy} onClick={() => void run('link-cancel')}>
                {t('common.cancel')}
              </button>
            </div>
          </>
        ) : (
          <button type="button" className="account-link-start" disabled={busy} onClick={() => void startLink()}>
            <GoogleMark />
            <GithubMark />
            {t('link.start')}
          </button>
        )}
      </div>
    </section>
  );
}

// Logo Google officiel (quatre couleurs, non modifié), comme sur le site.
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" width="16" height="16" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

// Connexion GitHub (plan GitHub, G1, réservée à Pro) : un code à saisir sur
// github.com, puis les dépôts où DS-Studio est installé. Le serveur local
// sonde GitHub et garde les jetons ; la page relit seulement l'état.
const open = (url: string) => window.open(url, '_blank', 'noopener');
function GithubSection({ tier }: { tier: string | undefined }) {
  const [github, setGithub] = useState<GithubStatus>();
  const [repos, setRepos] = useState<GithubRepo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = () =>
    getGithub()
      .then(setGithub)
      .catch((e) => setError((e as Error).message));
  // Palier relu : un passage à Pro débloque la section sans recharger la page.
  useEffect(() => {
    void load();
  }, [tier]);
  // Connexion aboutie ou retirée : la barre du haut et l'accueil se relisent.
  const linked = github?.status;
  const was = useRef(linked);
  useEffect(() => {
    if (was.current && linked && was.current !== linked) accountChanged();
    was.current = linked;
  }, [linked]);
  const pending = github?.status === 'pending';
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [pending]);
  const run = async (action: GithubAction) => {
    setBusy(true);
    setError('');
    try {
      const r = await githubAction(action);
      setGithub(r.github);
      if (action === 'repos') setRepos(r.repos ?? []);
      if (action === 'logout') setRepos(null);
      if (action === 'start' && r.github.verificationUri) open(r.github.verificationUri);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!github) return null;
  const g = github;
  return (
    <section className="settings-block" aria-labelledby="s-github">
      <h2 id="s-github" className="with-mark">
        <GithubMark size={18} />
        GitHub
        {!g.pro && <GlassBadge>Pro</GlassBadge>}
      </h2>
      <p className="hint">{t('github.intro')}</p>
      {!g.pro && (
        <p className="message" role="status">
          {t('github.proOnly.before')} <a href={ACCOUNT_HASH}>{t('github.account')}</a>
          {t('github.proOnly.after')}
        </p>
      )}
      {g.status === 'connected' && (
        <dl>
          <dt>{t('github.account')}</dt>
          <dd className="mono">{g.login}</dd>
        </dl>
      )}
      {g.status === 'pending' && g.userCode && (
        <div className="github-code">
          <p>
            {t('github.enterCode.before')} <span className="mono">{g.verificationUri}</span>
            {t('github.enterCode.after')}
          </p>
          <p className="mono github-user-code" aria-label={t('github.codeLabel')}>
            {g.userCode}
          </p>
          <p className="hint">
            {t('github.waiting')}
            {g.expiresAt ? t('github.validUntil', { time: time(g.expiresAt) }) : ''}
            {t('github.thenPick')}
          </p>
        </div>
      )}
      {repos && (
        <div>
          {repos.length ? (
            <ul className="github-repos" aria-label={t('github.repos')}>
              {repos.map((r) => (
                <li key={r.fullName}>
                  <span className="mono">{r.fullName}</span>
                  {r.private ? t('github.private') : ''}
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">{t('github.noRepos')}</p>
          )}
        </div>
      )}
      {g.message && (
        <p className="message error" role="alert">
          {g.message}
        </p>
      )}
      {error && (
        <p className="message error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        {g.status === 'none' && (
          <button className="primary" disabled={busy || !g.pro} onClick={() => void run('start')}>
            {t('github.connect')}
          </button>
        )}
        {g.status === 'pending' && (
          <>
            {g.verificationUri && <button onClick={() => open(g.verificationUri!)}>{t('github.open')}</button>}
            <button disabled={busy} onClick={() => void run('cancel')}>
              {t('common.cancel')}
            </button>
          </>
        )}
        {g.status === 'connected' && (
          <>
            <button disabled={busy || !g.pro} onClick={() => void run('repos')}>
              {t('github.myRepos')}
            </button>
            <button onClick={() => open(g.installUrl)}>{t('github.addRepo')}</button>
            <button disabled={busy} onClick={() => void run('logout')}>
              {t('github.disconnect')}
            </button>
          </>
        )}
      </div>
      {g.status === 'connected' && (
        <p className="hint">{t('github.disconnectHint')}</p>
      )}
    </section>
  );
}

// Page Compte (avatar de la barre, `#/compte`) : qui est connecté, le solde
// et les achats dans la carte en verre, le reste replié. Hors connexion : le
// formulaire de connexion.
// `welcome` : la pop-in d'accueil existe (accueil multi-projets), sinon pas de lien.
export function AccountPage({ onBack, welcome = true }: { onBack: () => void; welcome?: boolean }) {
  const [account, setAccount] = useState<AccountStatus>();
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    getAccount()
      .then(setAccount)
      .catch((e) => setError((e as Error).message));
  };
  // Relu aussi quand un autre écran change le compte (pop-in, GitHub).
  useEffect(() => {
    load();
    window.addEventListener('ds-account', load);
    return () => window.removeEventListener('ds-account', load);
  }, []);
  return (
    <div className="home settings">
      <button className="settings-back" onClick={onBack}>
        {t('common.back')}
      </button>
      <header className="home-hero">
        <div>
          <h1>{t('account.title')}</h1>
          <p className="home-lead">{t('accountPage.lead')}</p>
        </div>
      </header>
      {error && (
        <div className="settings-grid settings-grid--single">
          <p className="message error" role="alert">
            {error}
          </p>
          <div className="form-actions">
            <button onClick={load}>{t('common.retry')}</button>
          </div>
        </div>
      )}
      {!account && !error && <p className="home-loading">{t('accountPage.loading')}</p>}
      {account && (
        <div className="settings-grid settings-grid--single">
          <AccountSection account={account} onChange={setAccount} />
          {welcome && (
            <p className="hint">
              <a href={WELCOME_HASH}>{t('accountPage.replay')}</a>
              {t('accountPage.replayEnd')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// Langue de l'interface (version anglaise) : retenue dans les réglages de
// l'app par le serveur local, page rechargée pour tout redessiner dans la
// nouvelle langue (serveur local compris : ses messages suivent).
function LanguageSection() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = async (lang: Lang) => {
    if (lang === getLang()) return;
    setBusy(true);
    setError('');
    try {
      await setLanguage(lang);
      location.reload();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <section className="settings-block" aria-labelledby="s-language">
      <h2 id="s-language">{t('settings.language')}</h2>
      <p className="hint">{t('settings.languageHint')}</p>
      <select aria-labelledby="s-language" value={getLang()} disabled={busy} onChange={(e) => void change(e.target.value as Lang)}>
        {LANGS.map((lang) => (
          <option key={lang} value={lang} lang={lang}>
            {LANG_NAMES[lang]}
          </option>
        ))}
      </select>
      {error && (
        <p className="message error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

// Page Réglages (engrenage, `#/reglages`) : les connexions, les mises à jour,
// le reste replié dans « Avancé ». Plus de compte ni de paiement ici : un
// résumé renvoie vers la page Compte (les messages du serveur disent
// « Réglages → Compte »).
export function SettingsPage({ onBack }: { onBack: () => void }) {
  const [settings, setSettings] = useState<Settings>();
  const [account, setAccount] = useState<AccountStatus>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () =>
    Promise.all([getSettings(), getAccount()])
      .then(([s, a]) => {
        setSettings(s);
        setAccount(a);
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  // Pendant une vérification ou un téléchargement, l'état bouge : on relit toutes les 2 s.
  const status = settings?.update?.status;
  useEffect(() => {
    if (status !== 'checking' && status !== 'downloading') return;
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [status]);
  const act = async (action: DesktopAction) => {
    setBusy(true);
    setError('');
    try {
      await desktopAction(action);
      setTimeout(() => void load(), 600);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const on = (active: boolean, yes: string, no: string) => (
    <span className={active ? 'count ok' : 'count'}>{active ? yes : no}</span>
  );
  const connected = account?.status === 'connected';
  const canUpdate = !!settings?.desktop && !!settings.update && settings.update.status !== 'disabled';
  return (
    <div className="home settings">
      <button className="settings-back" onClick={onBack}>
        {t('common.back')}
      </button>
      <header className="home-hero">
        <div>
          <h1>{t('settings.title')}</h1>
          <p className="home-lead">{t('settings.lead')}</p>
        </div>
      </header>
      {error && (
        <p className="message error" role="alert">
          {error}
        </p>
      )}
      {settings && (
        <div className="settings-grid">
          {/* Résumé du compte : le détail et les achats sont sur la page Compte. */}
          <a className="settings-block account-summary" href={ACCOUNT_HASH}>
            <Avatar account={account} />
            <span className="account-summary-text">
              <strong>{connected ? account.email : t('settings.notConnected')}</strong>
              <small>{connected ? t('settings.summary', { tier: tierLabel(account) }) : t('settings.signinOrCreate')}</small>
            </span>
            <span className="account-summary-go" aria-hidden="true">
              →
            </span>
          </a>
          <LanguageSection />
          <GithubSection tier={account?.tier} />
          <section className="settings-block" aria-labelledby="s-figma">
            <h2 id="s-figma" className="with-mark">
              <FigmaMark size={18} />
              {t('settings.figma')}
            </h2>
            <p className="hint">{t('settings.figmaHint')}</p>
            <p>{on(settings.services.plugin, t('settings.figmaReady'), t('settings.figmaClosed'))}</p>
          </section>
          <section className="settings-block" aria-labelledby="s-update">
            <h2 id="s-update">{t('settings.updates')}</h2>
            {status === 'ready' ? (
              <div className="form-actions">
                <button className="primary" disabled={busy} onClick={() => void act('install-update')}>
                  {t('settings.restart', { version: settings.update?.available ?? '' })}
                </button>
              </div>
            ) : (
              <>
                <p className="hint" aria-live="polite">
                  {t('settings.version')} <span className="mono">{settings.app.version}</span> · {updateLabel(settings.update)}
                </p>
                {canUpdate && (
                  <div className="form-actions">
                    <button disabled={busy || status === 'checking' || status === 'downloading'} onClick={() => void act('check-update')}>
                      {t('settings.checkUpdate')}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
          {/* Pour le support et les cas rares : replié. */}
          <details className="settings-block details">
            <summary>{t('settings.advanced')}</summary>
            <dl>
              <dt>{t('settings.version')}</dt>
              <dd className="mono">
                {settings.app.name} {settings.app.version}
                {settings.update ? t('settings.channel', { channel: settings.update.channel }) : ''}
              </dd>
              <dt>{t('settings.projectsFolder')}</dt>
              <dd className="mono">{settings.projects ?? t('settings.singleInstance')}</dd>
              <dt>{t('settings.assistant')}</dt>
              <dd>
                {on(settings.services.assistant, t('settings.active'), connected && account?.online === false ? t('settings.serverDown') : t('settings.unavailable'))}
                {!settings.services.assistant && (
                  <small className="hint">
                    {' '}
                    {connected ? t('settings.assistantBack') : t('settings.assistantSignin')}
                  </small>
                )}
              </dd>
              <dt>{t('settings.liveSite')}</dt>
              <dd>{on(settings.services.relay, t('settings.relayOn'), t('settings.relayOff'))}</dd>
              <dt>{t('settings.pr')}</dt>
              <dd>{on(settings.services.github, t('settings.prOn'), t('settings.prOff'))}</dd>
            </dl>
            <p className="hint">{t('settings.privacy')}</p>
            {settings.desktop && settings.projects && (
              <div className="form-actions">
                <button disabled={busy} onClick={() => void act('choose-projects')}>
                  {t('settings.changeFolder')}
                </button>
              </div>
            )}
          </details>
        </div>
      )}
    </div>
  );
}
