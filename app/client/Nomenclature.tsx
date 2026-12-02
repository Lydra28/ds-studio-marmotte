import { useState } from 'react';
import { checkNames } from '../shared/rules.js';
import { t, tn } from '../shared/i18n.js';

// Vérificateur de noms : colle des noms de composants Figma (un par ligne),
// l'outil signale les écarts et propose un nom. Il ne renomme rien.
export default function Nomenclature() {
  const [text, setText] = useState('');
  const results = checkNames(text.split('\n'));
  const faulty = results.filter((r) => r.issues.length);
  const nameWord = t('naming.rule.name');
  const valueWord = t('naming.rule.value');
  return (
    <div className="naming">
      <p className="hint">
        {t('naming.rule.before')}
        <code>Button</code>, <code>Card/Project</code>
        {t('naming.rule.props')}
        <code>Variant</code>, <code>State</code>, <code>Size</code>
        {t('naming.rule.formats')}
        <code>{nameWord}</code>, <code>Prop={valueWord}</code> {t('common.or')}{' '}
        <code>
          {nameWord} · Prop={valueWord}
        </code>
        .
      </p>
      <label htmlFor="names">{t('naming.label')}</label>
      <textarea
        id="names"
        rows={5}
        value={text}
        placeholder={t('naming.placeholder')}
        onChange={(e) => setText(e.target.value)}
      />
      {results.length > 0 && (
        <p className="summary" role="status">
          {tn('naming.summary', faulty.length, { total: results.length })}
        </p>
      )}
      <ul className="name-results">
        {results.map((r, i) => (
          <li key={`${r.name}-${i}`} className={r.issues.length ? 'bad' : 'ok'}>
            <span className="from">{r.name}</span>
            <span className="to">{r.issues.length ? `→ ${r.suggestion}` : t('naming.ok')}</span>
            {r.issues.length > 0 && (
              <ul>
                {r.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
