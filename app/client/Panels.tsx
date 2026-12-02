import { useEffect, useRef, useState } from 'react';
import type { Patch, Proposal, State, TokenSet, TokenValue } from '../shared/model.js';
import { exportCss, exportTailwind } from '../shared/export.js';
import { downloadText } from './api.js';
import { rules, type Finding } from '../shared/rules.js';
import type { ComponentDoc } from '../shared/components.js';
import type { Config } from '../shared/project.js';
import { t, tn } from '../shared/i18n.js';

// Libellés lus à l'accès (getters), jamais au chargement du module ; mots
// identiques dans les deux langues gardés tels quels.
export const sourceLabel: Record<string, string> = {
  get manual() {
    return t('panels.source.manual');
  },
  import: 'import',
  get undo() {
    return t('panels.source.undo');
  },
  get correction() {
    return t('panels.source.correction');
  },
  migration: 'migration',
  codex: 'Codex (V1)',
};

function Value({ v }: { v: TokenValue | undefined }) {
  if (v === undefined) return <span className="none">—</span>;
  const color = typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
  return (
    <span className="value">
      {color && <span className="dot" style={{ background: v }} />}
      {String(v)}
    </span>
  );
}

// Champs d'une fiche de composant, dans l'ordre d'affichage du diff.
const fieldLabel: Record<keyof ComponentDoc, string> = {
  get status() {
    return t('panels.field.status');
  },
  get props() {
    return t('panels.field.props');
  },
  get role() {
    return t('panels.field.role');
  },
  get use() {
    return t('panels.field.use');
  },
  get avoid() {
    return t('panels.field.avoid');
  },
  get a11y() {
    return t('panels.field.a11y');
  },
  tokens: 'tokens',
};
const fieldText = (doc: ComponentDoc | null, f: keyof ComponentDoc) => {
  if (!doc) return undefined;
  if (f === 'props')
    return Object.entries(doc.props)
      .map(([k, v]) => `${k}=${v.join('/')}`)
      .join(' · ');
  if (f === 'tokens') return doc.tokens.join(', ');
  return doc[f];
};

function ComponentRows({ patch }: { patch: Extract<Patch, { kind: 'component' }> }) {
  const label = !patch.before ? t('panels.tag.added') : !patch.after ? t('panels.tag.removed') : '';
  const fields = (Object.keys(fieldLabel) as (keyof ComponentDoc)[]).filter(
    (f) => (fieldText(patch.before, f) || '') !== (fieldText(patch.after, f) || ''),
  );
  return (
    <>
      {fields.map((f) => (
        <tr key={f}>
          <th scope="row">
            <code>{patch.key}</code> <small>{fieldLabel[f]}</small>{' '}
            {label && <small className="tag">{label}</small>}
          </th>
          <td>
            <Value v={fieldText(patch.before, f)} />
          </td>
          <td>
            <Value v={fieldText(patch.after, f)} />
          </td>
        </tr>
      ))}
    </>
  );
}

function PatchRows({ patch }: { patch: Patch }) {
  if (patch.kind === 'component') return <ComponentRows patch={patch} />;
  const modes = [
    ...new Set([
      ...Object.keys(patch.before?.$values ?? {}),
      ...Object.keys(patch.after?.$values ?? {}),
    ]),
  ];
  const label = !patch.before ? t('panels.tag.added') : !patch.after ? t('panels.tag.removed') : '';
  return (
    <>
      {modes
        .filter((m) => patch.before?.$values[m] !== patch.after?.$values[m])
        .map((m) => (
          <tr key={m}>
            <th scope="row">
              <code>{patch.key}</code> {modes.length > 1 && <small>{m}</small>}{' '}
              {label && <small className="tag">{label}</small>}
            </th>
            <td>
              <Value v={patch.before?.$values[m]} />
            </td>
            <td>
              <Value v={patch.after?.$values[m]} />
            </td>
          </tr>
        ))}
    </>
  );
}

// Résumé d'un diff : ce qui est ajouté, modifié ou retiré, tokens et fiches à part.
export function diffSummary(patches: Patch[]) {
  const count = (kind: 'token' | 'component', what: 'added' | 'changed' | 'removed') =>
    patches.filter(
      (p) =>
        (p.kind === 'component') === (kind === 'component') &&
        (what === 'added' ? !p.before : what === 'removed' ? !p.after : p.before && p.after),
    ).length;
  const part = (kind: 'token' | 'component', noun: string) => {
    const [a, c, r] = (['added', 'changed', 'removed'] as const).map((w) => count(kind, w));
    const bits = [
      a && t('panels.summary.added', { n: a }),
      c && t('panels.summary.changed', { n: c }),
      r && t('panels.summary.removed', { n: r }),
    ].filter(Boolean);
    return bits.length ? t('panels.summary.part', { noun, list: bits.join(', ') }) : '';
  };
  return [part('token', 'Tokens'), part('component', t('panels.summary.specs'))].filter(Boolean).join(' · ') || t('panels.summary.none');
}

// Tableau avant / après d'une liste de patchs : diff d'une proposition,
// comparaison de deux versions, ou de l'état courant avec la dernière version.
export function ChangesDialog({
  title,
  hint,
  patches,
  busy,
  cancelLabel = t('common.cancel'),
  onCancel,
  confirmLabel,
  onConfirm,
}: {
  title: string;
  hint: string;
  patches: Patch[];
  busy?: boolean;
  cancelLabel?: string;
  onCancel: () => void;
  confirmLabel?: string;
  onConfirm?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="diff" aria-labelledby="diff-title" onCancel={onCancel}>
      <h2 id="diff-title">{title}</h2>
      <p className="diff-summary">{diffSummary(patches)}</p>
      <p className="hint">{hint}</p>
      {patches.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Token</th>
                <th scope="col">{t('panels.table.before')}</th>
                <th scope="col">{t('panels.table.after')}</th>
              </tr>
            </thead>
            <tbody>
              {patches.map((p) => (
                <PatchRows key={`${p.kind ?? 'token'}:${p.key}`} patch={p} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="dialog-actions">
        <button onClick={onCancel} autoFocus>
          {cancelLabel}
        </button>
        {onConfirm && (
          <button className="primary" disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </button>
        )}
      </div>
    </dialog>
  );
}

export function DiffDialog({
  proposal,
  busy,
  onCancel,
  onValidate,
}: {
  proposal: Proposal;
  busy: boolean;
  onCancel: () => void;
  onValidate: () => void;
}) {
  return (
    <ChangesDialog
      title={tn('panels.diff.title', proposal.patches.length, { source: sourceLabel[proposal.source] })}
      hint={t('panels.diff.hint')}
      patches={proposal.patches}
      busy={busy}
      onCancel={onCancel}
      confirmLabel={t('panels.diff.confirm')}
      onConfirm={onValidate}
    />
  );
}

export function Corrections({
  findings,
  onFix,
  onFixAll,
}: {
  findings: Finding[];
  onFix: (f: Finding) => void;
  onFixAll: (list: Finding[]) => void;
}) {
  const fixable = findings.filter((f) => f.fix);
  // Onglet dédié (demande de Romain du 2026-11-26) : le total en grand, l'état
  // de chaque règle, puis les écarts groupés par règle.
  return (
    <section className="corrections" id="corrections" aria-labelledby="h-corr">
      <div className="corrections-head">
        <div>
          <h2 id="h-corr">{t('panels.fixes.title')}</h2>
          <p className="hint">
            {findings.length === 0
              ? t('panels.fixes.none', { n: rules.length })
              : fixable.length
                ? t('panels.fixes.hint')
                : t('panels.fixes.manual')}
          </p>
        </div>
        <p className={`corrections-total ${findings.length ? 'is-warn' : 'is-ok'}`}>
          <strong>{findings.length}</strong>
          <span>{tn('panels.fixes.unit', findings.length)}</span>
        </p>
        {fixable.length > 0 && (
          <button className="primary" onClick={() => onFixAll(fixable)}>
            {t('panels.fixes.all', { n: fixable.length })}
          </button>
        )}
      </div>
      <ul className="corrections-rules" aria-label={t('panels.fixes.rules')}>
        {rules.map((r) => {
          const n = findings.filter((f) => f.rule === r.id).length;
          return (
            <li key={r.id} className={n ? 'is-warn' : 'is-ok'}>
              <span className="corrections-count" aria-hidden="true">
                {n || '✓'}
              </span>
              {r.label}
              <span className="sr-only">{n ? tn('panels.fixes.ruleIssues', n) : t('panels.fixes.ruleOk')}</span>
            </li>
          );
        })}
      </ul>
      {[
        ...rules.map((r) => [r.id, r.label, findings.filter((f) => f.rule === r.id)] as const),
        // Écart d'une règle inconnue : compté dans le total, donc listé aussi.
        ['autres', t('panels.fixes.other'), findings.filter((f) => !rules.some((r) => r.id === f.rule))] as const,
      ]
        .filter(([, , list]) => list.length > 0)
        .map(([id, label, list]) => (
          <div key={id} className="corrections-group">
            <h3>{label}</h3>
            <ul>
              {list.map((f, i) => (
                <li key={`${f.rule}-${f.key}-${f.mode}-${i}`}>
                  <p>
                    <code>{f.key}</code> {f.mode && <small>{f.mode}</small>}
                    <br />
                    {f.message}
                  </p>
                  {f.fix ? (
                    <button
                      onClick={() => onFix(f)}
                      aria-label={t('panels.fixes.tryFor', { label: f.fixLabel ?? '', target: `${f.key}${f.mode ? ` (${f.mode})` : ''}` })}
                    >
                      {t('panels.fixes.try', { label: f.fixLabel ?? '' })}
                    </button>
                  ) : (
                    f.fixLabel && <small className="hint">{t('panels.fixes.lead', { label: f.fixLabel })}</small>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
    </section>
  );
}

// Plugin Figma DS-Studio : où l'installer, le code d'appairage, la cible du projet.
export function FigmaDialog({
  code,
  config,
  onClose,
}: {
  code: string | null;
  config: Config | undefined;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const target = config?.figma;
  return (
    <dialog ref={dialog} className="diff figma-dialog" aria-labelledby="figma-title" onCancel={onClose}>
      <h2 id="figma-title">{t('panels.figma.title')}</h2>
      <p className="hint">
        {target ? (
          <>
            {t('panels.figma.target.before')} <code>{target.fileKey}</code>
            {t('panels.figma.target.after', { page: target.page })}
          </>
        ) : (
          t('panels.figma.noTarget')
        )}
      </p>
      <p>
        {t('panels.figma.code')} <code className="pair">{code ?? t('panels.figma.disabled')}</code>
      </p>
      <ol>
        <li>
          {t('panels.figma.step1')}{' '}
          <code>studio/figma-plugin/manifest.json</code>.
        </li>
        <li>{t('panels.figma.step2')}</li>
        <li>{t('panels.figma.step3')}</li>
      </ol>
      <div className="dialog-actions">
        <button onClick={onClose} autoFocus>
          {t('panels.close')}
        </button>
      </div>
    </dialog>
  );
}

// Export du code en un clic : l'état enregistré, avec les noms du code du
// projet (`github.rename`) comme la PR. JSON : le jeu de l'atelier, réimportable.
const formats = [
  ['css', 'CSS', 'tokens.css', 'text/css'],
  ['tailwind', 'Tailwind v4', 'tailwind.css', 'text/css'],
  ['json', 'JSON', 'tokens.json', 'application/json'],
] as const;
export function ExportDialog({
  set,
  name,
  revision,
  config,
  drafts,
  onClose,
}: {
  set: TokenSet;
  name: string;
  revision: number;
  config: Config | undefined;
  drafts: number;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [format, setFormat] = useState<(typeof formats)[number][0]>('css');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const naming = { rename: config?.github?.rename ?? {}, mobileQuery: config?.github?.mobileQuery ?? '(max-width: 767.98px)' };
  const header = `DS-Studio · ${name} · r${revision}`;
  const code =
    format === 'css'
      ? exportCss(set, naming, header)
      : format === 'tailwind'
        ? exportTailwind(set, naming, header)
        : JSON.stringify(set, null, 2) + '\n';
  const [, label, file, type] = formats.find(([id]) => id === format)!;
  const slug = name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ds';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Presse-papiers refusé (app desktop, contexte non sûr) : ancienne méthode.
      const area = Object.assign(document.createElement('textarea'), { value: code, readOnly: true });
      dialog.current?.append(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      if (!ok) return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <dialog ref={dialog} className="diff export-dialog" aria-labelledby="export-title" onCancel={onClose}>
      <h2 id="export-title">{t('panels.export.title')}</h2>
      <p className="hint">
        {t('panels.export.saved', { revision })}
        {drafts > 0 && tn('panels.export.drafts', drafts)}
        {Object.keys(naming.rename).length > 0 && t('panels.export.renamed')}
      </p>
      <div className="export-tabs" role="tablist" aria-label="Format">
        {formats.map(([id, text]) => (
          <button
            key={id}
            role="tab"
            aria-selected={format === id}
            onClick={() => {
              setFormat(id);
              setCopied(false);
            }}
          >
            {text}
          </button>
        ))}
      </div>
      <pre className="export-code" role="tabpanel" aria-label={t('panels.export.codeLabel', { format: label })} tabIndex={0}>
        <code>{code}</code>
      </pre>
      <div className="dialog-actions">
        <button onClick={onClose}>{t('panels.close')}</button>
        <button onClick={() => downloadText(`${slug}.${file}`, code, type)}>{t('panels.export.download')}</button>
        <button className="primary" onClick={() => void copy()} autoFocus>
          {copied ? t('panels.export.copied') : t('panels.export.copy')}
        </button>
      </div>
    </dialog>
  );
}
