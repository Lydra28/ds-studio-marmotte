// Droit de rétractation (lot 7.4, option A validée par Romain le 2026-11-06 ;
// texte public : CGV section 4). 14 jours après chaque achat (recharge ou
// premier paiement de Pro, registre `purchases` rempli par le webhook), la
// personne se rétracte depuis son compte sur le site : bouton « Se rétracter
// du contrat ici », puis déclaration (nom, contrat, adresse de l'accusé) et
// « Confirmer la rétractation » (fonction de rétractation, ordonnance
// 2026-2, en vigueur depuis le 19 juin 2026). Accusé de réception par mail
// tout de suite, avec la date et l'heure ; Romain est prévenu par mail et
// rembourse dans Stripe sous 14 jours, puis le marque dans admin:ui.
// Remboursé : ce qui n'a pas servi. Recharge : le solde restant, au plus le
// montant du pack (retiré du solde à la déclaration). Pro : au prorata du
// mois restant (inclus coupé à la déclaration ; Romain résilie l'abonnement
// dans Stripe).
// shortcut: remboursement et résiliation faits à la main dans Stripe ; à
// automatiser (refunds.create, subscriptions.cancel) quand les rétractations
// dépassent quelques-unes par mois.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { body, requireAccount, sessionClient } from './auth.js';
import { ApiError, clock, type Deps } from './core.js';
import type { ServerKey } from './i18n.js';
import { addCredits } from './credits.js';
import type { Db, Tx } from './db.js';
import { dateTime, longDate, money, moneyExact, tr, type Lang } from './i18n.js';

export const WITHDRAWAL_DAYS = 14;
/** Délai légal de remboursement après la déclaration. */
export const REFUND_DAYS = 14;
const DAY = 86400_000;

export interface PurchaseRow {
  id: string | number;
  account_id: string;
  kind: 'credits' | 'pro';
  amount_cents: number;
  purchased_at: Date | string;
  withdrawn_at: Date | string | null;
  refund_cents: number | null;
  refunded_at: Date | string | null;
}

const plusMonth = (d: Date) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + 1);
  return x;
};
// Montants et dates de l'heure de Paris, dans la langue voulue (le mail à
// l'admin et admin:ui restent en français).
const eur = (c: number, lang: Lang = 'fr') => moneyExact(c, 'EUR', lang);
const day = (d: Date, lang: Lang = 'fr') => longDate(d, lang, 'Europe/Paris');

export const purchaseLabel = (p: Pick<PurchaseRow, 'kind' | 'amount_cents' | 'purchased_at'>, lang: Lang = 'fr') => {
  const date = day(new Date(p.purchased_at), lang);
  return p.kind === 'pro' ? tr(lang, 'server.withdrawal.labelPro', { date }) : tr(lang, 'server.withdrawal.labelCredits', { amount: eur(p.amount_cents, lang), date });
};

/** Montant à rembourser si la personne se rétracte maintenant : ce qui n'a pas servi. */
export function refundFor(p: Pick<PurchaseRow, 'kind' | 'amount_cents' | 'purchased_at'>, creditCents: number, now: Date) {
  if (p.kind === 'credits') return Math.max(0, Math.min(p.amount_cents, Math.floor(creditCents)));
  const start = new Date(p.purchased_at);
  const length = plusMonth(start).getTime() - start.getTime();
  const left = Math.max(0, Math.min(1, 1 - (now.getTime() - start.getTime()) / length));
  return Math.floor(p.amount_cents * left);
}

/** Achats de moins de 14 jours sans rétractation, avec ce qui serait remboursé. */
export async function withdrawable(db: Pick<Db, 'query'>, accountId: string, now: Date, lang: Lang = 'fr') {
  const { rows } = await db.query<PurchaseRow & { credit_cents: number }>(
    `SELECT p.*, a.credit_cents FROM purchases p JOIN accounts a ON a.id = p.account_id
      WHERE p.account_id = $1 AND p.withdrawn_at IS NULL AND p.purchased_at > $2
      ORDER BY p.purchased_at DESC`,
    [accountId, new Date(now.getTime() - WITHDRAWAL_DAYS * DAY)],
  );
  return rows.map((p) => ({
    id: Number(p.id),
    kind: p.kind,
    label: purchaseLabel(p, lang),
    amountCents: p.amount_cents,
    purchasedAt: new Date(p.purchased_at).toISOString(),
    until: new Date(new Date(p.purchased_at).getTime() + WITHDRAWAL_DAYS * DAY).toISOString(),
    refundCents: refundFor(p, Number(p.credit_cents), now),
  }));
}

/** Achat enregistré par le webhook (dans sa transaction) ; une fois par session Checkout. */
export async function recordPurchase(tx: Tx, m: { accountId: string; kind: 'credits' | 'pro'; ref: string; amountCents: number; now: Date }) {
  await tx.query(
    'INSERT INTO purchases (account_id, kind, ref, amount_cents, purchased_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (ref) DO NOTHING',
    [m.accountId, m.kind, m.ref, m.amountCents, m.now],
  );
}

export type WithdrawResult = { purchaseId: number; label: string; refundCents: number; receivedAt: string; refundBy: string; kind: 'credits' | 'pro' };

/** Enregistre la déclaration : achat marqué, solde ou inclus coupé, montant figé. */
/** `label` dans la langue `lang` (celle du compte), `labelFr` pour le mail à l'admin. */
export async function withdraw(
  db: Db,
  m: { accountId: string; purchaseId: number; name: string; now: Date; lang?: Lang },
): Promise<WithdrawResult & { labelFr: string }> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<PurchaseRow & { credit_cents: number }>(
      `SELECT p.*, a.credit_cents FROM purchases p JOIN accounts a ON a.id = p.account_id
        WHERE p.id = $1 AND p.account_id = $2 FOR UPDATE OF p, a`,
      [m.purchaseId, m.accountId],
    );
    const p = rows[0];
    if (!p) throw new ApiError('server.withdrawal.notFound', 404);
    if (p.withdrawn_at) throw new ApiError('server.withdrawal.already', 409);
    const until = new Date(p.purchased_at).getTime() + WITHDRAWAL_DAYS * DAY;
    if (m.now.getTime() > until) throw new ApiError('server.withdrawal.late', 409, { days: WITHDRAWAL_DAYS });
    const refund = refundFor(p, Number(p.credit_cents), m.now);
    await tx.query('UPDATE purchases SET withdrawn_at = $2, withdrawal_name = $3, refund_cents = $4 WHERE id = $1', [p.id, m.now, m.name, refund]);
    if (p.kind === 'credits' && refund > 0)
      await addCredits(tx, { accountId: m.accountId, deltaCents: -refund, reason: 'withdrawal', ref: `withdrawal:${p.id}`, now: m.now });
    if (p.kind === 'pro') {
      // CGV § 4 : « L'abonnement Pro est alors arrêté » (décision de Romain du
      // 2026-11-20, rc.20). Compte gratuit dès la déclaration, abonnement noté
      // résilié : ses événements Stripe en retard (`invoice.paid`,
      // `customer.subscription.updated` actif) sont refusés par la garde de
      // `startPro` et des webhooks d'abonnement (billing.ts). Seulement si
      // c'est le dernier abonnement payé du compte : un réabonnement plus
      // récent n'est pas touché. L'annulation chez Stripe reste à faire à la
      // main (`shortcut:` existant, mail à l'admin).
      // shortcut: « plus récent » lu dans `purchases`, qui ne note pas un
      // abonnement payé 0 € (code promo à 100 %) ; revoir à l'activation des
      // codes promo dans Checkout (noter alors l'abonnement de chaque achat).
      const newer = await tx.query(
        "SELECT 1 FROM purchases WHERE account_id = $1 AND kind = 'pro' AND id <> $2 AND purchased_at > $3 LIMIT 1",
        [m.accountId, p.id, p.purchased_at],
      );
      if (newer.rows.length === 0)
        await tx.query(
          "UPDATE accounts SET plan = 'free', subscription_status = 'canceled', monthly_included_cents = 0, cancel_at_period_end = false, current_period_end = NULL WHERE id = $1",
          [m.accountId],
        );
    }
    return {
      purchaseId: Number(p.id),
      kind: p.kind,
      label: purchaseLabel(p, m.lang),
      labelFr: purchaseLabel(p),
      refundCents: refund,
      receivedAt: m.now.toISOString(),
      refundBy: new Date(m.now.getTime() + REFUND_DAYS * DAY).toISOString(),
    };
  });
}

/** Rétractations reçues, à rembourser d'abord (admin:ui). */
export async function listWithdrawals(db: Pick<Db, 'query'>) {
  const { rows } = await db.query<PurchaseRow & { email: string; withdrawal_name: string | null }>(
    `SELECT p.*, a.email FROM purchases p JOIN accounts a ON a.id = p.account_id
      WHERE p.withdrawn_at IS NOT NULL ORDER BY p.refunded_at IS NOT NULL, p.withdrawn_at DESC LIMIT 100`,
  );
  return rows.map((p) => ({
    id: Number(p.id),
    email: p.email,
    name: p.withdrawal_name,
    label: purchaseLabel(p),
    kind: p.kind,
    amountCents: p.amount_cents,
    refundCents: p.refund_cents ?? 0,
    withdrawnAt: new Date(p.withdrawn_at!).toISOString(),
    refundBy: new Date(new Date(p.withdrawn_at!).getTime() + REFUND_DAYS * DAY).toISOString(),
    refundedAt: p.refunded_at ? new Date(p.refunded_at).toISOString() : null,
  }));
}

export async function markRefunded(db: Pick<Db, 'query'>, purchaseId: number, now: Date) {
  const { rows } = await db.query('UPDATE purchases SET refunded_at = $2 WHERE id = $1 AND withdrawn_at IS NOT NULL AND refunded_at IS NULL RETURNING id', [
    purchaseId,
    now,
  ]);
  return rows.length === 1;
}

const withdrawBody = z.object({
  purchaseId: z.number().int().positive(),
  name: z.string().trim().min(2, 'server.withdrawal.nameRequired' satisfies ServerKey).max(120),
});

export function withdrawalRoutes(deps: Deps) {
  const app = new Hono();
  const account = requireAccount(deps);
  const clientOf = sessionClient(deps);
  const now = clock(deps);
  // Comme le portail : une session de l'app (lien piégé, jeton volé) ne lit ni
  // ne déclare de rétractation ; seule la page Compte du site le fait (audit
  // final du 2026-11-18, n° 3).
  const siteOnly = async (c: Context) => {
    const me = await account(c);
    if ((await clientOf(c)) !== 'site') throw new ApiError('server.withdrawal.siteOnly', 403);
    return me;
  };

  app.get('/withdrawals', async (c) => {
    const me = await siteOnly(c);
    return c.json({ days: WITHDRAWAL_DAYS, email: me.email, purchases: await withdrawable(deps.db, me.id, now(), me.lang) });
  });

  app.post('/withdraw', async (c) => {
    const me = await siteOnly(c);
    const input = await body(c, withdrawBody);
    // Accusé dans la langue du compte (celle de la page qui déclare).
    const lang = me.lang;
    const { labelFr, ...r } = await withdraw(deps.db, { accountId: me.id, purchaseId: input.purchaseId, name: input.name, now: now(), lang });
    const received = dateTime(new Date(r.receivedAt), lang);
    const refund =
      r.refundCents > 0
        ? tr(lang, 'mail.withdrawal.refund', {
            amount: eur(r.refundCents, lang),
            why: tr(lang, r.kind === 'pro' ? 'mail.withdrawal.whyPro' : 'mail.withdrawal.whyCredits'),
            date: day(new Date(r.refundBy), lang),
          })
        : tr(lang, 'mail.withdrawal.refundNone', {
            amount: money(0, 'EUR', lang),
            why: tr(lang, r.kind === 'pro' ? 'mail.withdrawal.whyProNone' : 'mail.withdrawal.whyCreditsNone'),
          });
    // Accusé de réception sur un support durable (mail), sans délai. La
    // déclaration est déjà enregistrée : un mail en échec est signalé, pas perdu.
    let mailed = true;
    try {
      await deps.mailer.send({
        to: me.email,
        subject: tr(lang, 'mail.withdrawal.subject'),
        text: tr(lang, 'mail.withdrawal.body', {
          name: input.name,
          received,
          label: r.label,
          refund,
          pro: r.kind === 'pro' ? `\n${tr(lang, 'mail.withdrawal.pro')}\n` : '',
        }),
      });
    } catch (e) {
      mailed = false;
      deps.report?.(e);
    }
    // Mail à l'admin (Romain) : toujours en français.
    if (deps.adminEmail) {
      const receivedFr = dateTime(new Date(r.receivedAt), 'fr');
      try {
        await deps.mailer.send({
          to: deps.adminEmail,
          subject: `DS-Studio : rétractation à rembourser (${eur(r.refundCents)})`, // i18n-ignore : mail à l'admin
          text:
            `Rétractation reçue le ${receivedFr}.\nCompte : ${me.email}\nNom déclaré : ${input.name}\nAchat : ${labelFr}\n` + // i18n-ignore : mail à l'admin
            `À rembourser : ${eur(r.refundCents)} avant le ${day(new Date(r.refundBy))}.\n\n` + // i18n-ignore : mail à l'admin
            `Stripe → Clients → ${me.email} → le paiement → Rembourser (montant partiel si besoin).` +
            (r.kind === 'pro' ? ' Puis l’abonnement → Annuler l’abonnement → Immédiatement.' : '') + // i18n-ignore : mail à l'admin
            `\nEnsuite : npm run admin:ui → Rétractations → Remboursé.` + // i18n-ignore : mail à l'admin
            (mailed ? '' : '\n\nATTENTION : l’accusé de réception au client n’est pas parti, l’envoyer à la main.'), // i18n-ignore : mail à l'admin
        });
      } catch (e) {
        deps.report?.(e);
      }
    }
    return c.json({ ...r, mailed });
  });

  return app;
}
