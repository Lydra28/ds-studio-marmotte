import { useState } from 'react';
import { isTokenKey, resolve, type Token, type TokenSet, type TokenValue } from '../shared/model.js';
import { generateRamp, STANDARD_STEPS } from '../shared/palette.js';
import { t } from '../shared/i18n.js';

type Edit = (key: string, mode: string, value: TokenValue) => void;
type Add = (key: string, token: Token) => void;

const hexPattern = /^#[0-9a-fA-F]{6}$/;
// Paliers numériques d'une rampe ; 0 et 1000 (blanc, noir) ne sont jamais recalculés.
const numericSteps = (set: TokenSet, ramp: string) =>
  Object.keys(set.tokens)
    .filter((k) => k.startsWith(`${ramp}/`) && /^\d+$/.test(k.slice(ramp.length + 1)))
    .map((k) => Number(k.slice(ramp.length + 1)))
    .filter((s) => s > 0 && s < 1000);

// Générateur de gamme : une couleur à son palier → tous les paliers, mis en
// brouillon (valeurs changées ou tokens ajoutés). Rien n'est écrit sans diff.
export function RampGenerator({
  set,
  ramp,
  onEdit,
  onAdd,
  onClose,
}: {
  set: TokenSet;
  ramp?: string; // absente : nouvelle gamme
  onEdit: Edit;
  onAdd: Add;
  onClose: () => void;
}) {
  const existing = ramp ? numericSteps(set, ramp) : [];
  const start = existing.includes(500) ? 500 : existing.includes(600) ? 600 : (existing[Math.floor(existing.length / 2)] ?? 500);
  const [name, setName] = useState(ramp ?? 'color/');
  const [color, setColor] = useState(ramp ? String(resolve(set, `${ramp}/${start}`)).toUpperCase() : '#2F6BFF');
  const [anchor, setAnchor] = useState(start);
  const [complete, setComplete] = useState(!ramp);
  const steps = [...new Set([...existing, ...(complete || !existing.length ? STANDARD_STEPS : [])])].sort((a, b) => a - b);
  const problem = !hexPattern.test(color)
    ? t('ramp.problem.color')
    : !ramp && (!isTokenKey(`${name}/500`) || name === 'color/' || !name.startsWith('color/'))
      ? t('ramp.problem.name')
      : !ramp && Object.keys(set.tokens).some((k) => k.startsWith(`${name}/`))
        ? t('ramp.problem.exists')
        : '';
  const result = problem ? [] : generateRamp(color, steps.includes(anchor) ? anchor : steps[0], steps);
  const modes = set.modes.primitives;

  const apply = () => {
    for (const { step, hex } of result) {
      const key = `${name}/${step}`;
      const token = set.tokens[key];
      if (!token) onAdd(key, { $type: 'color', $collection: 'primitives', $values: Object.fromEntries(modes.map((m) => [m, hex])) });
      else for (const m of modes) if (String(token.$values[m]).toUpperCase() !== hex) onEdit(key, m, hex);
    }
    onClose();
  };

  return (
    <div className="ramp-gen" role="group" aria-label={ramp ? t('ramp.generateLabel', { ramp }) : t('ramp.new')}>
      <div className="ramp-gen__controls">
        {!ramp && (
          <label>
            {t('ramp.name')}
            <input value={name} onChange={(e) => setName(e.target.value.trim())} aria-label={t('ramp.nameLabel')} />
          </label>
        )}
        <label>
          {t('ramp.color')}
          <span className="ramp-gen__color">
            <input type="color" value={hexPattern.test(color) ? color : '#000000'} onChange={(e) => setColor(e.target.value.toUpperCase())} aria-label={t('ramp.colorLabel')} />
            <input value={color} onChange={(e) => setColor(e.target.value.trim().toUpperCase())} aria-label={t('ramp.hexLabel')} />
          </span>
        </label>
        <label>
          {t('ramp.anchor')}
          <select value={anchor} onChange={(e) => setAnchor(Number(e.target.value))} aria-label={t('ramp.anchorLabel')}>
            {steps.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        {ramp && existing.length > 0 && (
          <label className="ramp-gen__check">
            <input type="checkbox" checked={complete} onChange={(e) => setComplete(e.target.checked)} />
            {t('ramp.complete')}
          </label>
        )}
      </div>
      {problem ? (
        <p className="add-error">{problem}</p>
      ) : (
        <ol className="ramp-gen__steps">
          {result.map((r) => {
            const key = `${name}/${r.step}`;
            const current = set.tokens[key] ? String(resolve(set, key)).toUpperCase() : null;
            return (
              <li key={r.step} className={r.step === anchor ? 'is-anchor' : ''}>
                <span className="chip" style={{ background: r.hex }} />
                <strong>{r.step}</strong>
                <code>{r.hex}</code>
                <small>{current === null ? t('ramp.step.new') : current === r.hex ? t('ramp.step.same') : t('ramp.step.before', { value: current })}</small>
                {/* Texte lisible sur ce palier (AA : 4,5 pour du texte courant). */}
                <small className="ramp-gen__contrast">
                  <span className={r.onWhite >= 4.5 ? 'ok' : ''} title={t('ramp.contrast.whiteTitle')}>
                    {t('ramp.contrast.white', { value: r.onWhite.toFixed(1) })}
                  </span>{' '}
                  <span className={r.onBlack >= 4.5 ? 'ok' : ''} title={t('ramp.contrast.blackTitle')}>
                    {t('ramp.contrast.black', { value: r.onBlack.toFixed(1) })}
                  </span>
                </small>
              </li>
            );
          })}
        </ol>
      )}
      <div className="ramp-gen__actions">
        <button className="primary" disabled={!!problem} onClick={apply}>
          {t('ramp.apply')}
        </button>
        <button onClick={onClose}>{t('common.cancel')}</button>
        <small className="hint">{t('ramp.hint')}</small>
      </div>
    </div>
  );
}
