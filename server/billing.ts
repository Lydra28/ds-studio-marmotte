// Stripe (lot 4, cadrage O4) : abonnement Pro et recharges de crédits par
// Checkout, portail client, webhooks signés et idempotents, catalogue posé
// par `npm run admin -- stripe-setup`. Le client Stripe est injectable : vrai
// SDK en production, faux objet dans les tests (zéro réseau) ; la
// vérification de signature reste celle du SDK. Montants de test, provisoires
// (revoir quand les dix générations du lot 7 sont mesurées).
import { Hono } from 'hono';
import Stripe from 'stripe';
import { z } from 'zod';
import { body, htmlPage, requireAccount, sessionClient as clientOf, type Account } from './auth.js';
import { ApiError, clock, type Deps } from './core.js';
import { addCredits, PRO_INCLUDED_CENTS, WELCOME_CENTS } from './credits.js';
import type { Db, Tx } from './db.js';
import { recordPurchase } from './withdrawal.js';
import { langQuery, pageLang, sitePath, tr, type Lang } from './i18n.js';

export type Pack = '5' | '10' | '20';
/** Catalogue : un produit et un prix par clé, retrouvés par `lookup_key` (jamais d'identifiant de prix en configuration). */
export const CATALOG = [
  { key: 'pro_monthly', name: 'DS-Studio Pro', unitAmount: 999, recurring: true },
  // Noms des produits chez Stripe (page de paiement) : un seul nom par produit,
  // posé par stripe-setup, donc en français pour toutes les langues.
  { key: 'credits_5', name: 'Crédits DS-Studio · 5 €', unitAmount: 500, recurring: false }, // i18n-ignore : nom du produit Stripe
  { key: 'credits_10', name: 'Crédits DS-Studio · 10 €', unitAmount: 1000, recurring: false }, // i18n-ignore : nom du produit Stripe
  { key: 'credits_20', name: 'Crédits DS-Studio · 20 €', unitAmount: 2000, recurring: false }, // i18n-ignore : nom du produit Stripe
] as const;
export const PACKS: Record<Pack, string> = { '5': 'credits_5', '10': 'credits_10', '20': 'credits_20' };
/**
 * Débit moyen d'une génération, centimes d'euro, par origine : sert aux
 * « ≈ N générations » de l'app et du site. Mesure du 2026-11-05 (Mur 0,46 à
 * 0,77 c$, assistant 0,03 à 0,34 c$, × RATE 5,5 arrondi : 4 et 1,24 c€) ;
 * revoir avec RATE.
 */
export const GENERATION_CENTS = { wall: 4, assistant: 1 } as const;
/** Mode de paiement du serveur : clé live, clé de test, ou pas de Stripe. */
export type BillingMode = 'live' | 'test' | 'off';
/**
 * Catalogue public (lot 7) : seule source des prix pour l'app (Réglages,
 * via /v1/me) et le site vitrine (GET /v1/billing/catalog). Montants en
 * centimes d'euro.
 */
export function catalog(mode: BillingMode) {
  const amount = (key: string) => CATALOG.find((i) => i.key === key)?.unitAmount ?? 0;
  return {
    currency: 'eur' as const,
    mode,
    pro: { amountCents: amount('pro_monthly'), interval: 'month' as const, includedCents: PRO_INCLUDED_CENTS },
    packs: (Object.entries(PACKS) as [Pack, string][]).map(([pack, key]) => ({ pack, amountCents: amount(key) })),
    welcomeCents: WELCOME_CENTS,
    generationCents: GENERATION_CENTS,
  };
}
/** Clé live, secrète (`sk_live_`) ou restreinte (`rk_live_`) : vrais paiements. */
export const isLiveKey = (key: string) => /^[sr]k_live_/.test(key);
export const billingMode = (billing: Billing | undefined): BillingMode => (!billing ? 'off' : billing.live ? 'live' : 'test');
/** Événements à cocher sur l'endpoint webhook du Dashboard (runbook server.md). */
export const WEBHOOK_EVENTS = [
  'checkout.session.completed',
  // Moyen de paiement différé (prélèvement SEPA…) : le paiement arrive après la session.
  'checkout.session.async_payment_succeeded',
  'invoice.paid',
  'invoice.payment_failed',
  'customer.subscription.updated',
  'customer.subscription.deleted',
] as const;
const PRICES_TTL_MS = 10 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ref = string | { id: string } | null | undefined;
const idOf = (r: Ref) => (typeof r === 'string' ? r : (r?.id ?? null));

/** Un événement Stripe tel que le webhook le reçoit ; `Stripe.Event` s'y conforme. */
export interface WebhookEvent {
  id: string;
  type: string;
  data: { object: unknown };
}

/** Ce que le serveur demande à Stripe ; le vrai SDK s'y conforme, les tests le simulent. */
export interface BillingClient {
  customers: { create(params: Stripe.CustomerCreateParams): Promise<{ id: string }> };
  products: { create(params: Stripe.ProductCreateParams): Promise<{ id: string }> };
  prices: {
    list(params: Stripe.PriceListParams): Promise<{ data: { id: string; lookup_key: string | null; unit_amount: number | null; active: boolean; product: string | { id: string } }[] }>;
    create(params: Stripe.PriceCreateParams): Promise<{ id: string }>;
  };
  checkout: { sessions: { create(params: Stripe.Checkout.SessionCreateParams): Promise<{ id: string; url: string | null }> } };
  billingPortal: { sessions: { create(params: Stripe.BillingPortal.SessionCreateParams): Promise<{ url: string }> } };
  webhooks: { constructEvent(payload: string, header: string, secret: string): WebhookEvent };
}
export interface Billing {
  client: BillingClient;
  /** Secret de signature de l'endpoint webhook (`whsec_…`), différent en test et en live. */
  webhookSecret: string;
  /** Clé live (`isLiveKey`) : vrais paiements (lot 7). Absent : mode test. */
  live?: boolean;
  /**
   * Case « J'accepte les conditions de vente » sur la page Stripe (lot 7).
   * Stripe refuse la session tant que l'URL des CGV manque dans ses Public
   * details : n'activer (`STRIPE_TERMS_CONSENT=1`) qu'après l'avoir posée.
   */
  termsConsent?: boolean;
}

export function stripeClient(secretKey: string): BillingClient {
  const stripe = new Stripe(secretKey, { appInfo: { name: 'DS-Studio', url: 'https://design-system-studio.fr' } });
  return {
    customers: { create: (p) => stripe.customers.create(p) },
    products: { create: (p) => stripe.products.create(p) },
    prices: { list: (p) => stripe.prices.list(p), create: (p) => stripe.prices.create(p) },
    checkout: { sessions: { create: (p) => stripe.checkout.sessions.create(p) } },
    billingPortal: { sessions: { create: (p) => stripe.billingPortal.sessions.create(p) } },
    webhooks: { constructEvent: (payload, header, secret) => stripe.webhooks.constructEvent(payload, header, secret) },
  };
}
/** Vérificateur de signature du SDK, sans client ni réseau (les tests l'injectent dans leur faux client). */
export const stripeWebhooks: BillingClient['webhooks'] = Stripe.webhooks;

// Catalogue : crée ce qui manque, remplace un prix dont le montant a changé
// (les prix Stripe sont immuables : nouveau prix, `lookup_key` transféré),
// ne touche à rien d'à jour. Même commande en test puis en live.
export async function setupCatalog(client: BillingClient, out: (line: string) => void) {
  for (const item of CATALOG) {
    const { data } = await client.prices.list({ lookup_keys: [item.key], limit: 1 });
    const current = data[0];
    if (current && current.active && current.unit_amount === item.unitAmount) {
      out(`${item.key} : déjà en place (${current.id}, ${item.unitAmount} c)`); // i18n-ignore : sortie de la CLI admin
      continue;
    }
    const product = (current && idOf(current.product)) || (await client.products.create({ name: item.name })).id;
    const price = await client.prices.create({
      product,
      currency: 'eur',
      unit_amount: item.unitAmount,
      lookup_key: item.key,
      transfer_lookup_key: true,
      ...(item.recurring ? { recurring: { interval: 'month' } } : {}),
    });
    out(`${item.key} : ${current ? 'nouveau prix' : 'produit et prix créés'} (${price.id}, ${item.unitAmount} c)`); // i18n-ignore : sortie de la CLI admin
  }
}

const SUBSCRIPTION_ENDED = new Set(['canceled', 'unpaid', 'incomplete_expired']);
const SUBSCRIPTION_LIVE = new Set(['active', 'trialing', 'past_due']);
const unixDate = (s: number | null | undefined) => (typeof s === 'number' ? new Date(s * 1000) : null);
// Condition SQL : le compte ne suit pas un AUTRE abonnement encore en cours
// que celui du paramètre `param`. Après un réabonnement, un événement en
// retard de l'ancien abonnement (résiliation, facture) ne doit ni rétrograder
// le compte ni reprendre sa place ; un abonnement terminé, lui, laisse passer
// le suivant.
const followsNoOther = (param: string) =>
  `(stripe_subscription_id IS NULL OR stripe_subscription_id = ${param} OR subscription_status IS NULL OR subscription_status NOT IN ('active', 'trialing', 'past_due'))`;

async function accountByCustomer(tx: Tx, customer: Ref) {
  const id = idOf(customer);
  if (!id) return null;
  const { rows } = await tx.query<{ id: string }>('SELECT id FROM accounts WHERE stripe_customer_id = $1', [id]);
  return rows[0]?.id ?? null;
}

// Abonnement payé (première fois ou renouvellement) : Pro, crédits inclus
// remis, période d'inclus repartie de maintenant. Faux si cet abonnement est
// déjà résilié sur le compte : Stripe ne garantit pas l'ordre des événements,
// et un abonnement résilié ne redevient jamais actif (revue du 2026-11-13,
// n° 5 : un `invoice.paid` rejoué après la résiliation redonnait Pro). Faux
// aussi si le compte suit un autre abonnement encore en cours.
async function startPro(tx: Tx, accountId: string, customer: Ref, subscription: Ref, now: Date) {
  const { rows } = await tx.query(
    `UPDATE accounts SET stripe_customer_id = COALESCE(stripe_customer_id, $2), stripe_subscription_id = COALESCE($3, stripe_subscription_id),
       plan = 'pro', subscription_status = 'active', monthly_included_cents = $4, included_since = $5, cancel_at_period_end = false
     WHERE id = $1 AND (subscription_status IS DISTINCT FROM 'canceled' OR stripe_subscription_id IS DISTINCT FROM $3)
       AND ($3::text IS NULL OR ${followsNoOther('$3')})
     RETURNING id`,
    [accountId, idOf(customer), idOf(subscription), PRO_INCLUDED_CENTS, now],
  );
  return rows.length === 1;
}

/**
 * Applique un événement Stripe, une seule fois par id (`stripe_events`), dans
 * une transaction. `new` : appliqué ; `seen` : déjà reçu ; `ignored` : type
 * inconnu, compte introuvable ou objet hors périmètre (journalisé).
 */
export async function handleEvent(db: Db, event: WebhookEvent, now: Date): Promise<'new' | 'seen' | 'ignored'> {
  return db.transaction(async (tx) => {
    const seen = await tx.query<{ id: string }>(
      'INSERT INTO stripe_events (id, type, received_at) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING RETURNING id',
      [event.id, event.type, now],
    );
    if (seen.rows.length === 0) return 'seen';
    const ignore = (why: string) => {
      console.warn(`Stripe ${event.type} ${event.id} ignoré : ${why}.`); // i18n-ignore : journal
      return 'ignored' as const;
    };

    // `async_payment_succeeded` : même session, payée après coup ; les
    // références `checkout:<session>` empêchent de créditer deux fois.
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const s = event.data.object as {
        id: string;
        mode: string;
        payment_status: string;
        amount_total: number | null;
        currency: string | null;
        client_reference_id: string | null;
        customer: Ref;
        subscription: Ref;
        metadata: Record<string, string> | null;
      };
      const ref = s.client_reference_id ?? s.metadata?.account_id ?? null;
      let accountId: string | null = null;
      if (ref && UUID.test(ref)) accountId = (await tx.query<{ id: string }>('SELECT id FROM accounts WHERE id = $1', [ref])).rows[0]?.id ?? null;
      accountId ??= await accountByCustomer(tx, s.customer);
      if (!accountId) return ignore('compte introuvable');
      if (s.mode === 'subscription') {
        // Paiement encore en attente : Pro viendra avec `invoice.paid` ou `async_payment_succeeded`.
        if (s.payment_status !== 'paid' && s.payment_status !== 'no_payment_required') return ignore(`paiement ${s.payment_status}`);
        // Achat enregistré d'abord : payé, il ouvre le droit de rétractation
        // même si l'abonnement est déjà résilié quand la session arrive.
        if (s.payment_status === 'paid' && s.currency === 'eur' && s.amount_total && s.amount_total > 0)
          await recordPurchase(tx, { accountId, kind: 'pro', ref: `checkout:${s.id}`, amountCents: s.amount_total, now });
        if (!(await startPro(tx, accountId, s.customer, s.subscription, now))) return ignore('abonnement déjà résilié'); // i18n-ignore : journal
        return 'new';
      }
      if (s.mode !== 'payment') return ignore(`mode ${s.mode}`);
      if (s.payment_status !== 'paid') return ignore(`paiement ${s.payment_status}`);
      if (s.currency !== 'eur' || !s.amount_total || s.amount_total <= 0) return ignore(`montant ${s.amount_total} ${s.currency}`);
      await addCredits(tx, { accountId, deltaCents: s.amount_total, reason: 'topup', ref: `checkout:${s.id}`, now });
      await recordPurchase(tx, { accountId, kind: 'credits', ref: `checkout:${s.id}`, amountCents: s.amount_total, now });
      await tx.query('UPDATE accounts SET stripe_customer_id = COALESCE(stripe_customer_id, $2) WHERE id = $1', [accountId, idOf(s.customer)]);
      return 'new';
    }

    if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
      const inv = event.data.object as {
        customer: Ref;
        subscription?: Ref;
        parent?: { subscription_details?: { subscription?: Ref } | null } | null;
      };
      const accountId = await accountByCustomer(tx, inv.customer);
      if (!accountId) return ignore('client inconnu');
      const subscription = idOf(inv.parent?.subscription_details?.subscription) ?? idOf(inv.subscription);
      if (!subscription) return ignore('facture sans abonnement');
      if (event.type === 'invoice.paid') {
        if (!(await startPro(tx, accountId, inv.customer, subscription, now))) return ignore('abonnement déjà résilié'); // i18n-ignore : journal
      } else await tx.query("UPDATE accounts SET subscription_status = 'past_due' WHERE id = $1 AND plan = 'pro'", [accountId]);
      return 'new';
    }

    if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
      const sub = event.data.object as {
        id: string;
        customer: Ref;
        status: string;
        cancel_at_period_end?: boolean;
        cancel_at?: number | null;
        current_period_end?: number;
        items?: { data?: { current_period_end?: number }[] };
      };
      const accountId = await accountByCustomer(tx, sub.customer);
      if (!accountId) return ignore('client inconnu');
      const periodEnd = unixDate(sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end);
      if (event.type === 'customer.subscription.deleted') {
        // Un ancien abonnement supprimé après un nouveau ne rétrograde pas le compte.
        await tx.query(
          // L'abonnement résilié est noté sur le compte : ses événements en retard seront reconnus.
          `UPDATE accounts SET plan = 'free', subscription_status = 'canceled', monthly_included_cents = 0, cancel_at_period_end = false, current_period_end = $3,
             stripe_subscription_id = $2
           WHERE id = $1 AND (stripe_subscription_id IS NULL OR stripe_subscription_id = $2)`,
          [accountId, sub.id, periodEnd],
        );
        return 'new';
      }
      const ended = SUBSCRIPTION_ENDED.has(sub.status);
      // Résiliation programmée : le portail (API 2025+) pose une date `cancel_at` (fin de période)
      // et laisse `cancel_at_period_end` à false ; vu en production le 2026-11-03. Les deux formes valent.
      const scheduled = Boolean(sub.cancel_at_period_end) || typeof sub.cancel_at === 'number';
      // Abonnement déjà résilié sur le compte : seul un état terminé le touche
      // encore, jamais un « actif » arrivé en retard (même garde que startPro).
      const { rows } = await tx.query(
        `UPDATE accounts SET stripe_subscription_id = $2, subscription_status = $3, cancel_at_period_end = $4, current_period_end = $5,
           plan = CASE WHEN $6::boolean THEN 'free' WHEN $7::boolean THEN 'pro' ELSE plan END,
           monthly_included_cents = CASE WHEN $6::boolean THEN 0 ELSE monthly_included_cents END
         WHERE id = $1 AND ($6::boolean OR subscription_status IS DISTINCT FROM 'canceled' OR stripe_subscription_id IS DISTINCT FROM $2)
           AND ${followsNoOther('$2')}
         RETURNING id`,
        [accountId, sub.id, sub.status, scheduled, periodEnd, ended, SUBSCRIPTION_LIVE.has(sub.status)],
      );
      if (rows.length === 0) return ignore('abonnement déjà résilié, ou autre abonnement en cours sur le compte'); // i18n-ignore : journal
      return 'new';
    }

    return ignore('type non traité'); // i18n-ignore : journal
  });
}

const checkoutSchema = z.object({ kind: z.enum(['pro', 'credits']), pack: z.enum(['5', '10', '20']).optional() });

export function billingRoutes(deps: Deps) {
  const app = new Hono();
  const account = requireAccount(deps);
  const sessionClient = clientOf(deps);
  const now = clock(deps);
  const billing = () => {
    if (!deps.billing) throw new ApiError('server.billing.unavailable', 503);
    return deps.billing;
  };
  const done = () => `${deps.publicUrl}/v1/billing/done`;
  // Retours de Stripe : pages du site en ligne dans la langue du compte,
  // sinon pages minimales de l'API (`&lang=`).
  const site = deps.siteUrl;
  const back = (lang: Lang) => ({
    ok: site ? `${site}${sitePath(lang, '/merci/')}` : `${done()}?s=ok${langQuery(lang)}`,
    cancel: site ? `${site}${sitePath(lang, '/paiement-annule/')}` : `${done()}?s=cancel${langQuery(lang)}`,
    portal: site ? `${site}${sitePath(lang, '/compte/')}` : `${done()}?s=portal${langQuery(lang)}`,
  });

  // Prix par clé, retenus dix minutes.
  const prices = new Map<string, { id: string; at: number }>();
  async function priceId(client: BillingClient, key: string) {
    const cached = prices.get(key);
    if (cached && now().getTime() - cached.at < PRICES_TTL_MS) return cached.id;
    const { data } = await client.prices.list({ lookup_keys: [key], active: true, limit: 1 });
    if (!data[0]) throw new ApiError('server.billing.priceMissing', 503, { key });
    prices.set(key, { id: data[0].id, at: now().getTime() });
    return data[0].id;
  }

  // Un client Stripe par compte, créé au premier achat et mémorisé avant la
  // session : tous les événements se retrouvent ensuite par ce client.
  async function customerId(client: BillingClient, me: Account) {
    if (me.stripeCustomerId) return me.stripeCustomerId;
    const customer = await client.customers.create({ email: me.email, metadata: { account_id: me.id } });
    await deps.db.query('UPDATE accounts SET stripe_customer_id = $2 WHERE id = $1 AND stripe_customer_id IS NULL', [me.id, customer.id]);
    const { rows } = await deps.db.query<{ stripe_customer_id: string }>('SELECT stripe_customer_id FROM accounts WHERE id = $1', [me.id]);
    return rows[0].stripe_customer_id;
  }

  app.post('/checkout', async (c) => {
    const me = await account(c);
    const { client, termsConsent } = billing();
    const input = await body(c, checkoutSchema);
    if (input.kind === 'pro' && me.gifted) throw new ApiError('server.billing.gifted', 409);
    if (input.kind === 'pro' && me.plan === 'pro') throw new ApiError('server.billing.alreadyPro', 409);
    const key = input.kind === 'pro' ? 'pro_monthly' : PACKS[input.pack ?? '5'];
    const customer = await customerId(client, me);
    const session = await client.checkout.sessions.create({
      mode: input.kind === 'pro' ? 'subscription' : 'payment',
      customer,
      client_reference_id: me.id,
      line_items: [{ price: await priceId(client, key), quantity: 1 }],
      // Carte seule (choix de Romain, 2026-11-13) : paiement encaissé tout de
      // suite, jamais différé (SEPA, etc.), quels que soient les moyens
      // activés dans le Dashboard (filtre de l'API endive ; Apple Pay et Google Pay restent des cartes).
      allowed_payment_method_types: ['card'],
      success_url: back(me.lang).ok,
      cancel_url: back(me.lang).cancel,
      locale: me.lang,
      // Service fourni tout de suite à la demande exprès du client, qui garde
      // 14 jours pour se rétracter (CGV section 4, server/withdrawal.ts) : ce
      // qui a servi n'est pas remboursé (art. L221-25 du Code de la consommation).
      // Texte dans la langue du compte ; en anglais, la version française des
      // CGV fait foi (dit dans la case).
      ...(termsConsent && site
        ? {
            consent_collection: { terms_of_service: 'required' as const },
            custom_text: {
              terms_of_service_acceptance: {
                message: tr(me.lang, 'server.billing.terms', { url: `${site}${sitePath(me.lang, '/cgv/')}` }),
              },
            },
          }
        : {}),
      metadata: { account_id: me.id, kind: input.kind },
      ...(input.kind === 'pro' ? { subscription_data: { metadata: { account_id: me.id } } } : {}),
    });
    if (!session.url) throw new ApiError('server.billing.noUrl', 502);
    return c.json({ url: session.url });
  });

  // Portail Stripe (résilier, factures, carte) ouvert seulement par le site :
  // une session de l'app reçoit la page Compte du site, où le portail
  // redemande le cookie. Une app connectée par un lien piégé n'y touche pas.
  app.post('/portal', async (c) => {
    const me = await account(c);
    if (await sessionClient(c) !== 'site') return c.json({ url: back(me.lang).portal, site: true });
    const { client } = billing();
    if (!me.stripeCustomerId) throw new ApiError('server.billing.nothingYet', 409);
    const session = await client.billingPortal.sessions.create({ customer: me.stripeCustomerId, return_url: back(me.lang).portal, locale: me.lang });
    return c.json({ url: session.url });
  });

  // Catalogue public : aucun compte demandé, même réponse pour tous.
  app.get('/catalog', (c) => {
    c.header('Cache-Control', 'public, max-age=300');
    return c.json(catalog(billingMode(deps.billing)));
  });

  // Pages de retour minimales (le site du lot 7 les remplacera).
  app.get('/done', (c) => {
    const s = c.req.query('s');
    const lang = pageLang(c);
    const page = (title: 'server.billing.doneOkTitle' | 'server.billing.doneCancelTitle' | 'server.billing.donePortalTitle', text: 'server.billing.doneOk' | 'server.billing.doneCancel' | 'server.billing.donePortal') =>
      c.html(htmlPage(lang, tr(lang, title), tr(lang, text)));
    if (s === 'ok') return page('server.billing.doneOkTitle', 'server.billing.doneOk');
    if (s === 'cancel') return page('server.billing.doneCancelTitle', 'server.billing.doneCancel');
    return page('server.billing.donePortalTitle', 'server.billing.donePortal');
  });

  // Webhook : corps brut (jamais parsé avant la signature), 400 si la
  // signature est fausse, 200 même pour un événement déjà vu ou inconnu.
  app.post('/webhook', async (c) => {
    const { client, webhookSecret } = billing();
    const raw = await c.req.text();
    let event: WebhookEvent;
    try {
      event = client.webhooks.constructEvent(raw, c.req.header('stripe-signature') ?? '', webhookSecret);
    } catch {
      throw new ApiError('server.billing.badSignature', 400);
    }
    const handled = await handleEvent(deps.db, event, now());
    return c.json({ received: true, handled });
  });

  return app;
}
