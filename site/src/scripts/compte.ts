// Compte sur le site (lot 7) : session par le cookie httpOnly `ds_session`
// posé par l'API à la connexion `client: 'site'`. Le script ne voit jamais
// le jeton ; chaque appel part avec `credentials: 'include'`.
// Version anglaise (lot 4) : textes, montants et dates dans la langue de la
// page (`<html lang>`), envoyée à l'API par `X-DS-Lang` ; ses messages
// arrivent déjà dans cette langue et sont affichés tels quels.
import { appCode, carryAppCode, takeOAuthError } from './oauth.ts';
import { ANCHORS, LOCALE, docLang, eur, pathFor, t } from '../lib/i18n.ts';
import { longDate } from '../../../app/shared/i18n-core.ts';

interface Me {
  email: string;
  tier: 'free' | 'pro' | 'gifted' | string;
  plan: string;
  gifted: boolean;
  creditCents: number;
  welcome: boolean;
  subscription: { status: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean } | null;
  usage: { includedLeftCents: number };
  catalog?: { pro: { amountCents: number }; packs: { pack: string; amountCents: number }[] };
}

interface Purchase {
  id: number;
  kind: 'credits' | 'pro';
  label: string;
  until: string;
  refundCents: number;
}
interface Withdrawn {
  label: string;
  refundCents: number;
  receivedAt: string;
  refundBy: string;
  mailed: boolean;
}

const root = document.querySelector<HTMLElement>('[data-api]');
if (root) start(root);

function start(root: HTMLElement) {
  const lang = docLang();
  const api = root.dataset.api!.replace(/\/+$/, '');
  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const message = $('[data-message]');

  const say = (text: string, kind: 'ok' | 'error' = 'ok') => {
    message.textContent = text;
    message.className = `message ${kind}`;
    message.hidden = false;
  };
  const quiet = () => {
    message.hidden = true;
  };

  async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${api}${path}`, {
        method: init.method ?? (init.body ? 'POST' : 'GET'),
        credentials: 'include',
        headers: { 'x-ds-lang': lang, ...(init.body ? { 'content-type': 'application/json' } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
      });
    } catch {
      throw new Error(t(lang, 'site.account.unreachable'));
    }
    if (res.status === 204) return undefined as T;
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw Object.assign(new Error(data.error ?? t(lang, 'site.account.error', { status: res.status })), { status: res.status });
    return data as T;
  }

  const euros = (cents: number) => eur(lang, cents);

  // Onglets des formulaires (connexion, création, mot de passe oublié).
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  const panes = [...root.querySelectorAll<HTMLElement>('[data-pane]')];
  const show = (name: string) => {
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.tab === name));
    for (const p of panes) p.hidden = p.dataset.pane !== name;
  };
  for (const tab of tabs) tab.addEventListener('click', () => (quiet(), show(tab.dataset.tab!)));
  show(location.hash === `#${ANCHORS.signup[lang]}` ? 'signup' : 'login');

  // Retour d'une connexion Google ou GitHub refusée ; connexion de l'app en
  // cours (`?app=` : une fois connecté, retour à sa page de confirmation).
  const failure = takeOAuthError(lang);
  if (failure) say(failure, 'error');
  const linking = appCode('app');
  if (linking) carryAppCode(root, linking);

  const value = (form: HTMLFormElement, name: string) => (form.elements.namedItem(name) as HTMLInputElement).value.trim();
  const busy = async (form: HTMLFormElement, run: () => Promise<void>) => {
    const button = form.querySelector('button[type=submit]') as HTMLButtonElement;
    button.disabled = true;
    try {
      await run();
    } catch (e) {
      say((e as Error).message, 'error');
    } finally {
      button.disabled = false;
    }
  };
  const on = (name: string, run: (form: HTMLFormElement) => Promise<void>) => {
    const form = $<HTMLFormElement>(`form[data-form="${name}"]`);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      quiet();
      void busy(form, () => run(form));
    });
  };

  on('login', async (f) => {
    await call('/v1/auth/login', { body: { email: value(f, 'email'), password: (f.elements.namedItem('password') as HTMLInputElement).value, client: 'site' } });
    f.reset();
    await refresh();
  });
  on('signup', async (f) => {
    const r = await call<{ message: string }>('/v1/auth/signup', {
      body: { email: value(f, 'email'), password: (f.elements.namedItem('password') as HTMLInputElement).value },
    });
    say(t(lang, 'site.account.signedUp', { message: r.message }));
    f.reset();
    show('login');
  });
  on('resend', async (f) => {
    const r = await call<{ message: string }>('/v1/auth/resend', { body: { email: value(f, 'email') } });
    say(r.message);
  });
  on('forgot', async (f) => {
    const r = await call<{ message: string }>('/v1/auth/forgot', { body: { email: value(f, 'email') } });
    say(t(lang, 'site.account.forgotSent', { message: r.message }));
  });
  on('reset', async (f) => {
    const r = await call<{ message: string }>('/v1/auth/reset', {
      body: { token: value(f, 'token'), password: (f.elements.namedItem('password') as HTMLInputElement).value },
    });
    say(r.message);
    f.reset();
    show('login');
  });

  // Espace connecté.
  const out = $('[data-out]');
  const inside = $('[data-in]');
  const go = async (path: string, body?: unknown) => {
    quiet();
    try {
      const { url } = await call<{ url: string }>(path, { body: body ?? {} });
      location.assign(url);
    } catch (e) {
      say((e as Error).message, 'error');
    }
  };

  // Dates : « 22 novembre 2026 » / « 22 Nov 2026 » ; fin d'abonnement en
  // chiffres en français, comme avant la version anglaise.
  const day = (iso: string) => longDate(iso, lang);
  const subEnd = (iso: string) => (lang === 'fr' ? new Date(iso).toLocaleDateString('fr-FR') : longDate(iso, lang));

  function render(me: Me) {
    $('[data-email]').textContent = me.email;
    $('[data-tier]').textContent = me.gifted ? t(lang, 'site.account.tierGifted') : me.tier === 'pro' ? 'Pro' : t(lang, 'site.prices.free');
    $('[data-credit]').textContent = me.welcome ? t(lang, 'site.account.welcome', { amount: euros(me.creditCents) }) : euros(me.creditCents);
    const toggle = (sel: string, visible: boolean) => {
      for (const el of root.querySelectorAll<HTMLElement>(sel)) el.hidden = !visible;
    };
    toggle('[data-included-row]', me.tier === 'pro' || me.gifted);
    $('[data-included]').textContent = euros(me.usage.includedLeftCents);
    toggle('[data-sub-row]', !!me.subscription);
    if (me.subscription) {
      const end = me.subscription.currentPeriodEnd ? subEnd(me.subscription.currentPeriodEnd) : '';
      $('[data-sub]').textContent = t(lang, me.subscription.cancelAtPeriodEnd ? 'site.account.subCanceled' : 'site.account.subActive', { date: end });
    }

    // Compte offert : jamais débité, donc aucune recharge (comme Settings.tsx de l'app).
    const packs = $('[data-packs]');
    packs.hidden = me.gifted;
    packs.replaceChildren(
      ...(me.catalog?.packs ?? []).map((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = t(lang, 'site.account.topUp', { amount: euros(p.amountCents) });
        b.addEventListener('click', () => void go('/v1/billing/checkout', { kind: 'credits', pack: p.pack }));
        return b;
      }),
    );
    const pro = $<HTMLButtonElement>('[data-pro]');
    pro.hidden = me.gifted || me.tier === 'pro';
    if (me.catalog) pro.textContent = t(lang, 'site.account.upgradeAmount', { amount: euros(me.catalog.pro.amountCents) });
    $('[data-portal]').hidden = me.gifted || !me.subscription;
  }

  // Rétractation (CGV section 4, server/withdrawal.ts) : « Se rétracter du
  // contrat ici » ouvre la déclaration, « Confirmer la rétractation » l'envoie.
  const withdrawForm = $<HTMLFormElement>('form[data-form="withdraw"]');
  let chosen: Purchase | null = null;
  const refundText = (p: { kind: string; refundCents: number }) =>
    t(lang, 'site.account.refund', {
      amount: euros(p.refundCents),
      why: t(
        lang,
        p.refundCents > 0
          ? p.kind === 'pro'
            ? 'site.account.whyProLeft'
            : 'site.account.whyCreditsLeft'
          : p.kind === 'pro'
            ? 'site.account.whyProGone'
            : 'site.account.whyCreditsGone',
      ),
    });

  async function loadPurchases() {
    const list = $('[data-purchases]');
    const { purchases, email } = await call<{ purchases: Purchase[]; email: string }>('/v1/billing/withdrawals');
    $('[data-w-email]').textContent = email;
    $('[data-no-purchase]').hidden = purchases.length > 0;
    list.replaceChildren(
      ...purchases.map((p) => {
        const li = document.createElement('li');
        const text = document.createElement('span');
        text.textContent = t(lang, 'site.account.purchase', { label: p.label, date: day(p.until), refund: refundText(p) });
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = t(lang, 'site.account.withdrawHere');
        b.addEventListener('click', () => {
          quiet();
          chosen = p;
          $('[data-w-label]').textContent = p.label;
          $('[data-w-refund]').textContent = refundText(p);
          withdrawForm.hidden = false;
          (withdrawForm.elements.namedItem('name') as HTMLInputElement).focus();
        });
        li.append(text, b);
        return li;
      }),
    );
  }
  $('[data-w-cancel]').addEventListener('click', () => {
    chosen = null;
    withdrawForm.hidden = true;
  });
  on('withdraw', async (f) => {
    if (!chosen) return;
    const r = await call<Withdrawn>('/v1/billing/withdraw', { body: { purchaseId: chosen.id, name: value(f, 'name') } });
    const at = new Date(r.receivedAt).toLocaleString(LOCALE[lang], { dateStyle: lang === 'fr' ? 'long' : 'medium', timeStyle: 'short' });
    say(
      [
        t(lang, 'site.account.withdrawn', { at, label: r.label }),
        r.refundCents > 0 ? t(lang, 'site.account.refundBy', { amount: euros(r.refundCents), date: day(r.refundBy) }) : '',
        t(lang, r.mailed ? 'site.account.mailed' : 'site.account.notMailed'),
      ]
        .filter(Boolean)
        .join(' '),
    );
    f.reset();
    f.hidden = true;
    chosen = null;
    await refresh();
  });

  async function refresh() {
    try {
      render(await call<Me>('/v1/me'));
      if (linking) return location.assign(`${pathFor(lang, '/compte/app/')}?code=${linking}`);
      out.hidden = true;
      inside.hidden = false;
      await loadPurchases().catch((e) => say((e as Error).message, 'error'));
      const withdrawal = ANCHORS.withdrawal[lang];
      if (location.hash === `#${withdrawal}`) document.getElementById(withdrawal)?.scrollIntoView();
    } catch (e) {
      out.hidden = false;
      inside.hidden = true;
      if ((e as { status?: number }).status !== 401) say((e as Error).message, 'error');
    }
  }

  $('[data-pro]').addEventListener('click', () => void go('/v1/billing/checkout', { kind: 'pro' }));
  $('[data-portal]').addEventListener('click', () => void go('/v1/billing/portal'));
  $('[data-logout]').addEventListener('click', async () => {
    quiet();
    try {
      await call('/v1/auth/logout', { method: 'POST' });
    } catch {
      // Session déjà tombée côté serveur : l'état local suit quand même.
    }
    await refresh();
    say(t(lang, 'site.account.loggedOut'));
  });

  void refresh();
}
