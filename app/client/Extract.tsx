import { useEffect, useMemo, useState } from 'react';
import { applyChanges, type Change, type TokenSet } from '../shared/model.js';
import { proposeFromInventory, type PageInventory } from '../shared/extract.js';
import { extractSite, type ExtractResult } from './api.js';
import { t, tn } from '../shared/i18n.js';

// Panneau « Extraction » (lot 5) : styles lus sur le site par le Chromium du
// poste, inventaire lisible puis propositions. Rien n'est écrit : « Mettre en
// brouillon » rejoint la boucle habituelle (écarts, diff, validation).
type Phase = { status: 'loading' } | { status: 'error'; message: string } | { status: 'done'; result: ExtractResult };

const percent = (n: number) => t('extract.percent', { n: Math.round(n * 100) });
const host = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

// Teintes candidates (marque possible) toujours listées, même peu étendues (logo).
function colourShares(page: PageInventory, keep: Set<string>) {
  const text = page.colors.reduce((n, c) => n + c.text, 0) || 1;
  // Surfaces peintes : fonds (dégradés compris) et formes SVG (logos, pictos).
  const area = page.colors.reduce((n, c) => n + c.area + c.graphic, 0) || 1;
  const role = (c: PageInventory['colors'][number]) =>
    c.canvas
      ? t('extract.role.canvas')
      : c.button
        ? t('extract.role.button')
        : c.interactive
          ? t('extract.role.link')
          : c.graphic > c.area
            ? t('extract.role.graphic')
            : c.text > 0
              ? t('extract.role.text')
              : c.border
                ? t('extract.role.border')
                : '';
  return page.colors
    .map((c) => ({ hex: c.hex, share: (c.text / text + (c.area + c.graphic) / area) / 2, role: role(c) }))
    .filter((c) => c.share >= 0.005 || keep.has(c.hex))
    .sort((a, b) => b.share - a.share)
    .slice(0, 16);
}
function bySize(page: PageInventory) {
  const m = new Map<number, number>();
  for (const t of page.texts) m.set(t.size, (m.get(t.size) ?? 0) + t.chars);
  const total = [...m.values()].reduce((n, v) => n + v, 0) || 1;
  return [...m]
    .filter(([, n]) => n / total >= 0.005)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 8)
    .map(([size, n]) => `${size} px (${percent(n / total)})`)
    .join(' · ');
}
function families(page: PageInventory) {
  const m = new Map<string, number>();
  const unread = t('extract.fontUnread');
  for (const text of page.texts) m.set(text.family || unread, (m.get(text.family || unread) ?? 0) + text.chars);
  const total = [...m.values()].reduce((n, v) => n + v, 0) || 1;
  return [...m]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([f, n]) => `${f} (${percent(n / total)})`)
    .join(' · ');
}
const values = (list: { value: number; count: number }[], full = false) =>
  [...list]
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map((v) => (full && v.value === 999 ? t('extract.full') : `${v.value} px`))
    .join(' · ') || t('extract.none');
const label = (c: Change) =>
  !('op' in c) ? `${c.key} (${c.mode}) → ${c.value}` : c.op === 'add' ? `+ ${c.key}` : c.op === 'remove' ? `− ${c.key}` : c.name;

export default function ExtractPanel({
  url,
  set,
  onDraft,
  onClose,
}: {
  url: string;
  // Jeu enregistré du projet : la proposition est recalculée dessus quand
  // Romain choisit une autre teinte de marque (aucune relecture du site).
  set: TokenSet | undefined;
  onDraft: (changes: Change[]) => void;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setPhase({ status: 'loading' });
    extractSite(url).then(
      (result) => {
        if (alive) setPhase({ status: 'done', result });
      },
      (e: Error) => {
        if (alive) setPhase({ status: 'error', message: e.message });
      },
    );
    return () => {
      alive = false;
    };
  }, [url, attempt]);

  return (
    <section className="extract" aria-label={t('extract.region')}>
      <div className="extract-head">
        <div>
          <h2>{t('extract.title', { host: host(url) })}</h2>
          <p className="hint">{t('extract.hint')}</p>
        </div>
        <button onClick={onClose} aria-label={t('extract.closeLabel')}>
          {t('extract.close')}
        </button>
      </div>
      {phase.status === 'loading' && (
        <p className="extract-wait" role="status">
          {t('extract.wait')}
        </p>
      )}
      {phase.status === 'error' && (
        <div className="extract-error">
          <p role="alert">{phase.message}</p>
          <button onClick={() => setAttempt((n) => n + 1)}>{t('common.retry')}</button>
        </div>
      )}
      {phase.status === 'done' && <Result result={phase.result} set={set} onDraft={onDraft} />}
    </section>
  );
}

function Result({ result, set, onDraft }: { result: ExtractResult; set: TokenSet | undefined; onDraft: (changes: Change[]) => void }) {
  const { inventory } = result;
  const [brand, setBrand] = useState(result.report.brand);
  const proposal = useMemo(
    () => (!set || brand === result.report.brand || !brand ? result : proposeFromInventory(inventory, set, { brand })),
    [result, set, brand, inventory],
  );
  const { changes, rejected, report } = proposal;
  const { desktop, mobile } = inventory;
  // Gamme de marque telle qu'elle sera mise en brouillon.
  const ramp = useMemo(() => {
    if (!set) return [];
    let next = set;
    try {
      next = applyChanges(set, changes);
    } catch {
      // Rejets déjà listés par la proposition.
    }
    return Object.entries(next.tokens)
      .filter(([k]) => /^color\/brand\/\d+$/.test(k))
      .map(([k, t]) => ({ step: k.slice('color/brand/'.length), hex: String(Object.values(t.$values)[0]) }))
      .sort((a, b) => Number(a.step) - Number(b.step));
  }, [set, changes]);
  return (
    <>
      <div className="extract-brand" role="group" aria-label={t('extract.brandGroup')}>
        <h3>
          {t('extract.brandTitle')} {report.brand ? <code>{report.brand}</code> : t('extract.brandNotFound')}
        </h3>
        {ramp.length > 0 && (
          <ul className="extract-ramp" aria-label={t('extract.rampLabel')}>
            {ramp.map((s) => (
              <li key={s.step}>
                <span className="chip" style={{ background: s.hex }} aria-hidden="true" />
                <span>{s.step}</span> <code>{s.hex}</code>
              </li>
            ))}
          </ul>
        )}
        {report.candidates.length > 1 && (
          <>
            <p className="hint">{t('extract.pickHint')}</p>
            <div className="extract-picks">
              {report.candidates.map((c) => (
                <button
                  key={c.hex}
                  aria-pressed={c.hex === report.brand}
                  disabled={!set}
                  onClick={() => setBrand(c.hex)}
                  title={t('extract.weight', { share: percent(c.share) })}
                >
                  <span className="chip" style={{ background: c.hex }} aria-hidden="true" />
                  <code>{c.hex}</code>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="extract-grid">
        <div>
          <h3>{t('extract.colors')}</h3>
          <ul className="extract-colours" aria-label={t('extract.colorsLabel')}>
            {colourShares(desktop, new Set(report.candidates.map((c) => c.hex))).map((c) => (
              <li key={c.hex} title={c.role}>
                <span className="chip" style={{ background: c.hex }} aria-hidden="true" />
                <code>{c.hex}</code> {percent(c.share)}
                {c.hex === report.brand && <strong> {t('extract.tag.brand')}</strong>}
                {/* « danger » : même mot en français et en anglais. */}
                {c.hex === report.danger && <strong> danger</strong>}
                {c.hex === report.accent && <strong> {t('extract.tag.accent')}</strong>}
              </li>
            ))}
          </ul>
        </div>
        <dl>
          <dt>{t('extract.fonts')}</dt>
          <dd>{families(desktop) || t('extract.noneRead')}</dd>
          <dt>{t('extract.sizesDesktop')}</dt>
          <dd>{bySize(desktop) || t('extract.noneF')}</dd>
          <dt>{t('extract.sizesMobile')}</dt>
          <dd>{bySize(mobile) || t('extract.noneF')}</dd>
          <dt>{t('extract.spacing')}</dt>
          <dd>{values(desktop.spacings)}</dd>
          <dt>{t('extract.radii')}</dt>
          <dd>{values(desktop.radii, true)}</dd>
          <dt>{t('extract.shadows')}</dt>
          <dd>{desktop.shadows.length ? tn('extract.shadowsFound', desktop.shadows.length) : t('extract.noneF')}</dd>
        </dl>
      </div>
      <ul className="extract-notes">
        {report.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <details className="extract-changes">
        <summary>{tn('extract.changes', changes.length)}</summary>
        <ul>
          {changes.map((c, i) => (
            <li key={i}>
              <code>{label(c)}</code>
            </li>
          ))}
        </ul>
      </details>
      {rejected.length > 0 && (
        <details className="extract-changes">
          <summary>{tn('extract.rejected', rejected.length)}</summary>
          <ul>
            {rejected.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="form-actions">
        <button className="primary" disabled={changes.length === 0} onClick={() => onDraft(changes)}>
          {t('extract.toDraft')}
        </button>
      </div>
    </>
  );
}
