import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { handleEvent, type BillingClient } from '../../server/billing.js';
import { ENDPOINTS, GOOGLE_USERINFO, STATE_COOKIE } from '../../server/oauth.js';
import { purge, RETENTION } from '../../server/retention.js';
import { connect, lastToken, testApp, type TestApp } from './helpers.js';

// Version anglaise du serveur en ligne (lot 3) : langue par requête
// (`X-DS-Lang`), par compte pour les mails et Stripe ; français sans en-tête.
const EN = { 'x-ds-lang': 'en' };
const SITE = 'https://site.test';
const EN_RESET = 'DS-Studio: new password';
const FR_RESET = 'DS-Studio : nouveau mot de passe';
const DAY = 86400_000;
const user = (n: number) => ({ email: `lang${n}@example.com`, password: 'un-mot-de-passe-solide' });
const langOf = async (t: TestApp, email: string) =>
  (await t.db.query<{ lang: string }>('SELECT lang FROM accounts WHERE email = $1', [email])).rows[0]?.lang;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

test('langue : erreurs en anglais avec X-DS-Lang: en, en français sans lui', async () => {
  const t = await testApp();
  try {
    assert.equal((await t.api('/v1/inconnu', { headers: EN })).body.error, 'Unknown route.');
    assert.equal((await t.api('/v1/inconnu')).body.error, 'Route inconnue.');
    const bad = { email: 'pas-une-adresse', password: 'un-mot-de-passe-solide' };
    assert.equal((await t.api('/v1/auth/signup', { json: bad, headers: EN })).body.error, 'Invalid email address.');
    assert.equal((await t.api('/v1/auth/signup', { json: bad })).body.error, 'Adresse mail invalide.');
    // Langue inconnue : français, comme un client d'avant.
    assert.equal((await t.api('/v1/me', { headers: { 'x-ds-lang': 'de' } })).body.error, 'Connexion requise.');
    assert.equal((await t.api('/v1/me', { headers: EN })).body.error, 'Sign-in required.');
    // Corps sans message propre (Zod par défaut) : « Requête invalide. » / « Invalid request. ».
    assert.equal((await t.api('/v1/auth/verify', { json: { token: 3 }, headers: EN })).body.error, 'Invalid request.');
  } finally {
    await t.close();
  }
});

test('langue : inscription en anglais → compte en anglais, mail anglais vers /en/account/verify/', async () => {
  const t = await testApp({ siteUrl: SITE });
  try {
    const signup = await t.api('/v1/auth/signup', { json: user(1), headers: EN });
    assert.equal(signup.status, 201);
    assert.equal(signup.body.message, 'Account created: a confirmation email is on its way.');
    assert.equal(await langOf(t, user(1).email), 'en');
    const mail = t.mailer.sent.at(-1)!;
    assert.equal(mail.subject, 'DS-Studio: confirm your email address');
    assert.match(mail.text, new RegExp(`${SITE}/en/account/verify/\\?token=`));
    assert.match(mail.text, /valid for 24 h/);
    // Le même mail redemandé sans en-tête reste dans la langue du compte.
    t.tick(61_000);
    const before = t.mailer.sent.length;
    await t.api('/v1/auth/resend', { json: { email: user(1).email } });
    assert.equal(t.mailer.sent.length, before + 1);
    assert.equal(t.mailer.sent.at(-1)!.subject, 'DS-Studio: confirm your email address');
    // Mot de passe oublié depuis une page anglaise : mail anglais, même pour un compte français.
    await t.api('/v1/auth/signup', { json: user(2) });
    const n = t.mailer.sent.length;
    await t.api('/v1/auth/forgot', { json: { email: user(2).email }, headers: EN });
    assert.equal(t.mailer.sent.length, n + 1);
    assert.equal(t.mailer.sent.at(-1)!.subject, EN_RESET);
    assert.equal(await langOf(t, user(2).email), 'fr');
    t.tick(61_000);
    await t.api('/v1/auth/forgot', { json: { email: user(2).email } });
    assert.equal(t.mailer.sent.at(-1)!.subject, FR_RESET);
    // Inscription sans en-tête : tout reste en français, adresses d'avant.
    t.tick(61_000);
    await t.api('/v1/auth/resend', { json: { email: user(2).email } });
    assert.equal(await langOf(t, user(2).email), 'fr');
    assert.equal(t.mailer.sent.at(-1)!.subject, 'DS-Studio : confirmation de votre adresse');
    assert.match(t.mailer.sent.at(-1)!.text, new RegExp(`${SITE}/compte/verifier/\\?token=`));
  } finally {
    await t.close();
  }
});

test('langue : sans site, le lien du mail garde la langue et la page de l’API la suit', async () => {
  const t = await testApp();
  try {
    await t.api('/v1/auth/signup', { json: user(3), headers: EN });
    const text = t.mailer.sent.at(-1)!.text;
    assert.match(text, /\/v1\/auth\/verify\?token=[\w-]+&lang=en/);
    const page = await t.api(`/v1/auth/verify?token=${lastToken(t.mailer, user(3).email)}&lang=en`);
    assert.match(String(page.body.html), /<html lang="en">/);
    assert.match(String(page.body.html), /Address confirmed/);
    // Lien déjà servi, `?lang=` inconnu : page française.
    const again = await t.api(`/v1/auth/verify?token=${lastToken(t.mailer, user(3).email)}&lang=xx`);
    assert.equal(again.status, 400);
    assert.match(String(again.body.html), /<html lang="fr">/);
    assert.match(String(again.body.html), /Lien invalide ou déjà utilisé/);
  } finally {
    await t.close();
  }
});

test('langue : requireAccount suit la langue demandée, sans en-tête elle ne change pas', async () => {
  const t = await testApp();
  try {
    const token = await connect(t, user(4));
    assert.equal(await langOf(t, user(4).email), 'fr');
    const me = await t.api('/v1/me', { token, headers: EN });
    assert.equal(me.body.lang, 'en');
    assert.equal(await langOf(t, user(4).email), 'en');
    await t.api('/v1/me', { token });
    assert.equal(await langOf(t, user(4).email), 'en', 'sans en-tête : langue gardée');
    await t.api('/v1/me', { token, headers: { 'x-ds-lang': 'fr' } });
    assert.equal(await langOf(t, user(4).email), 'fr');
  } finally {
    await t.close();
  }
});

// Faux Stripe minimal : enregistre les sessions demandées.
function fakeStripe() {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const client: BillingClient = {
    customers: { create: async () => ({ id: 'cus_lang' }) },
    products: { create: async () => ({ id: 'prod_lang' }) },
    prices: {
      list: async (p) => ({ data: (p.lookup_keys ?? []).map((k) => ({ id: `price_${k}`, lookup_key: k, unit_amount: 999, active: true, product: 'prod_lang' })) }),
      create: async () => ({ id: 'price_new' }),
    },
    checkout: { sessions: { create: async (p) => (calls.push({ method: 'checkout', params: p as never }), { id: 'cs_lang', url: 'https://checkout.stripe.test/1' }) } },
    billingPortal: { sessions: { create: async (p) => (calls.push({ method: 'portal', params: p as never }), { url: 'https://portal.stripe.test/' }) } },
    webhooks: { constructEvent: () => { throw new Error('non utilisé'); } },
  };
  return { client, calls };
}

test('langue : Checkout et portail d’un compte anglais → locale en, case CGV anglaise vers /en/terms/, retours /en/…', async () => {
  const stripe = fakeStripe();
  const t = await testApp({ siteUrl: SITE, billing: { client: stripe.client, webhookSecret: 'whsec_x', termsConsent: true } });
  try {
    const token = await connect(t, user(5));
    const r = await t.api('/v1/billing/checkout', { json: { kind: 'credits', pack: '10' }, token, headers: EN });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const s = stripe.calls.find((c) => c.method === 'checkout')!.params;
    assert.equal(s.locale, 'en');
    assert.equal(s.success_url, `${SITE}/en/thank-you/`);
    assert.equal(s.cancel_url, `${SITE}/en/payment-cancelled/`);
    const terms = (s.custom_text as { terms_of_service_acceptance: { message: string } }).terms_of_service_acceptance.message;
    assert.match(terms, /^I accept the \[Terms of Sale\]\(https:\/\/site\.test\/en\/terms\/\)/);
    assert.match(terms, /14 days to withdraw/);
    assert.match(terms, /withdraw from this purchase from my account page/);
    assert.match(terms, /The French version of the Terms of Sale is the legally binding one\.$/);
    // Portail : session de l'app → page Compte anglaise du site ; session du site → locale et retour anglais.
    assert.equal((await t.api('/v1/billing/portal', { json: {}, token })).body.url, `${SITE}/en/account/`);
    await t.db.query("UPDATE sessions SET client = 'site' WHERE token_hash = $1", [sha256(token)]);
    await t.api('/v1/billing/portal', { json: {}, token });
    const portal = stripe.calls.find((c) => c.method === 'portal')!.params;
    assert.equal(portal.locale, 'en');
    assert.equal(portal.return_url, `${SITE}/en/account/`);
    // Erreur métier traduite : déjà… (compte offert).
    await t.db.query('UPDATE accounts SET gifted = true WHERE email = $1', [user(5).email]);
    assert.equal((await t.api('/v1/billing/checkout', { json: { kind: 'pro' }, token, headers: EN })).body.error, 'Complimentary account: Pro is already included.');
  } finally {
    await t.close();
  }
});

test('langue : Checkout d’un compte français inchangé (locale fr, case française, pages françaises)', async () => {
  const stripe = fakeStripe();
  const t = await testApp({ siteUrl: SITE, billing: { client: stripe.client, webhookSecret: 'whsec_x', termsConsent: true } });
  try {
    const token = await connect(t, user(6));
    await t.api('/v1/billing/checkout', { json: { kind: 'pro' }, token });
    const s = stripe.calls[0].params;
    assert.equal(s.locale, 'fr');
    assert.equal(s.success_url, `${SITE}/merci/`);
    const terms = (s.custom_text as { terms_of_service_acceptance: { message: string } }).terms_of_service_acceptance.message;
    assert.match(terms, /^J’accepte les \[conditions de vente\]\(https:\/\/site\.test\/cgv\/\)/);
  } finally {
    await t.close();
  }
});

test('langue : OAuth ?lang=en → retour /en/account/, compte neuf en anglais ; lien de l’app /en/account/app/', async () => {
  const fetchImpl = (async (url: RequestInfo | URL) => {
    const u = String(url);
    if (u === ENDPOINTS.google.token) return Response.json({ access_token: 'jeton' });
    if (u === GOOGLE_USERINFO) return Response.json({ sub: 'g-lang', email: 'oauth-en@example.com', email_verified: true });
    return new Response('inconnu', { status: 404 });
  }) as typeof fetch;
  const t = await testApp({ siteUrl: SITE, oauth: { google: { clientId: 'id', clientSecret: 'secret' }, fetch: fetchImpl } });
  try {
    const start = await t.api('/v1/auth/oauth/google/start?lang=en');
    assert.equal(start.status, 302);
    const state = new URL(String(start.headers.get('location'))).searchParams.get('state');
    const cookie = start.headers.getSetCookie().find((l) => l.startsWith(`${STATE_COOKIE}=`))!.split(';')[0];
    const back = await t.api(`/v1/auth/oauth/google/callback?code=c&state=${state}`, { headers: { cookie } });
    assert.equal(back.headers.get('location'), `${SITE}/en/account/`);
    assert.equal(await langOf(t, 'oauth-en@example.com'), 'en');
    // Échec (état faux) : paramètre `?oauth=` gardé, page anglaise.
    const again = await t.api('/v1/auth/oauth/google/start?lang=en');
    const cookie2 = again.headers.getSetCookie().find((l) => l.startsWith(`${STATE_COOKIE}=`))!.split(';')[0];
    const bad = await t.api('/v1/auth/oauth/google/callback?code=c&state=autre', { headers: { cookie: cookie2 } });
    assert.equal(bad.headers.get('location'), `${SITE}/en/account/?oauth=etat`);
    // `?lang=` inconnu : français.
    const fr = await t.api('/v1/auth/oauth/github/start?lang=xx');
    assert.equal(fr.headers.get('location'), `${SITE}/compte/?oauth=indisponible`);
    // Lien de l'app : page de liaison dans la langue de la requête.
    const link = await t.api('/v1/auth/app-link', { method: 'POST', headers: EN });
    assert.match(String(link.body.url), new RegExp(`^${SITE}/en/account/app/\\?code=`));
    assert.match(String((await t.api('/v1/auth/app-link', { method: 'POST' })).body.url), new RegExp(`^${SITE}/compte/app/\\?code=`));
  } finally {
    await t.close();
  }
});

test('langue : mails d’un compte anglais (rétractation en « €… », avertissement d’inactivité)', async () => {
  const t = await testApp({ siteUrl: SITE, adminEmail: 'romain@example.com' });
  try {
    const token = await connect(t, user(7));
    const id = (await t.db.query<{ id: string }>('SELECT id FROM accounts WHERE email = $1', [user(7).email])).rows[0].id;
    await t.db.query("UPDATE sessions SET client = 'site' WHERE token_hash = $1", [sha256(token)]);
    await handleEvent(
      t.db,
      { id: 'evt_lang', type: 'checkout.session.completed', data: { object: { id: 'cs_lang', mode: 'payment', payment_status: 'paid', amount_total: 1000, currency: 'eur', client_reference_id: id, customer: 'cus_lang', subscription: null, metadata: null } } },
      t.now(),
    );
    const list = await t.api('/v1/billing/withdrawals', { token, headers: EN });
    const purchase = (list.body.purchases as { id: number; label: string }[])[0];
    assert.equal(purchase.label, '€10.00 credit top-up on 31 Oct 2026');
    const before = t.mailer.sent.length;
    const r = await t.api('/v1/billing/withdraw', { json: { purchaseId: purchase.id, name: 'Sam Test' }, token, headers: EN });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.label, '€10.00 credit top-up on 31 Oct 2026');
    assert.equal('labelFr' in r.body, false);
    const [ack, admin] = t.mailer.sent.slice(before);
    assert.equal(ack.subject, 'DS-Studio: acknowledgement of your withdrawal');
    assert.match(ack.text, /^Hello Sam Test,/);
    assert.match(ack.text, /Amount refunded: €10\.00 \(unused credits\), to the payment method used for the purchase, by 14 Nov 2026 at the latest\./);
    assert.match(ack.text, /31 Oct 2026, 13:00/);
    // Le mail à l'admin reste en français.
    assert.match(admin.subject, /rétractation à rembourser \(10,00 €\)/);
    assert.match(admin.text, /Achat : Recharge de crédits de 10,00 € du 31 octobre 2026/);

    // Avertissement d'inactivité : anglais, lien vers la page Compte anglaise.
    // (Compte sans achat : un compte qui a acheté et garde un solde n'est pas averti.)
    const idle = await connect(t, user(8));
    await t.api('/v1/me', { token: idle, headers: EN });
    const later = new Date(t.now().getTime() + RETENTION.inactiveYears * 366 * DAY);
    await purge(t.db, t.mailer, later, SITE);
    const warn = t.mailer.sent.find((m) => m.to === user(8).email && /deleted/.test(m.subject))!;
    assert.equal(warn.subject, 'DS-Studio: your account will be deleted in 30 days');
    assert.match(warn.text, new RegExp(`in the DS-Studio app or at ${SITE}/en/account/`));
  } finally {
    await t.close();
  }
});
