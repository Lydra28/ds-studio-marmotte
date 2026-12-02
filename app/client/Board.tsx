import { useEffect, useState, type ReactNode } from 'react';
import {
  isAlias,
  isTokenKey,
  resolve,
  type Collection,
  type Token,
  type TokenSet,
  type TokenType,
  type TokenValue,
} from '../shared/model.js';
import { checkComponentName, type Finding } from '../shared/rules.js';
import { componentName, propNames, type ComponentDoc } from '../shared/components.js';
import Nomenclature from './Nomenclature.js';
import { RampGenerator } from './RampGenerator.js';
import { t, tn, type AppKey } from '../shared/i18n.js';

// N éléments à pas régulier (toutes les gammes représentées dans la bande).
const sample = <T,>(list: T[], n: number) =>
  list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]);

type Edit = (key: string, mode: string, value: TokenValue) => void;
type Add = (key: string, token: Token) => void;
interface BoardProps {
  set: TokenSet;
  drafts: Map<string, TokenValue>;
  added: Map<string, Token | null>;
  findings: Finding[];
  onEdit: Edit;
  onAdd: Add;
  onRemove: (key: string) => void;
  componentDrafts: Map<string, ComponentDoc | null>;
  onComponent: (name: string, doc: ComponentDoc | null) => void;
  // Sections repliées (id du titre) ; persistées par l'atelier, par projet.
  folded: Set<string>;
  onFold: (id: string) => void;
}

// Section repliable : le titre est le bouton ; repliée, elle garde ses écarts
// et ses brouillons en vue pour ne rien cacher.
function Fold({
  id,
  title,
  num,
  folded,
  onFold,
  flags,
  drafts,
  count,
  unit = 'tokens',
  colors = [],
  children,
}: {
  id: string;
  title: string;
  num?: string;
  folded: boolean;
  onFold: (id: string) => void;
  flags: number;
  drafts: number;
  // Gros compteur pixel de la section, et bande de couleurs quand elle est repliée (2026-11-26).
  count?: number;
  unit?: string;
  colors?: string[];
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={folded ? 'is-folded' : undefined}>
      <div className="fold-head">
        <h2 id={id}>
          <button className="fold" aria-expanded={!folded} aria-controls={`${id}-body`} onClick={() => onFold(id)}>
            {num && <span className="nav-num" aria-hidden="true">{num}</span>}
            {title}
          </button>
        </h2>
        {folded && (flags > 0 || drafts > 0) && (
          <span className="fold-meta">
            {flags > 0 && <span className="count warn">{tn('board.fold.issues', flags)}</span>}
            {drafts > 0 && <span className="count draft">{t('board.fold.drafts', { n: drafts })}</span>}
          </span>
        )}
        {folded && colors.length > 0 && (
          <span className="fold-strip" aria-hidden="true">
            {colors.slice(0, 16).map((c, i) => (
              <span key={i} style={{ background: c }} />
            ))}
          </span>
        )}
        {count !== undefined && (
          <span className="fold-count">
            {count} <small>{unit}</small>
          </span>
        )}
      </div>
      <div id={`${id}-body`} className="fold-body" hidden={folded}>
        {children}
      </div>
    </section>
  );
}

// Valeur de départ d'un nouveau token, à régler ensuite sur la planche.
const starter: Record<TokenType, TokenValue> = {
  color: '#808080',
  dimension: 16,
  fontFamily: 'system-ui',
  fontWeight: 400,
  number: 100,
};
// Clés des libellés, lues au rendu (jamais au chargement du module).
const typeLabel: Record<TokenType, AppKey> = {
  color: 'board.type.color',
  dimension: 'board.type.dimension',
  fontFamily: 'board.type.fontFamily',
  fontWeight: 'board.type.fontWeight',
  number: 'board.type.number',
};

function AddToken({
  set,
  collection,
  types,
  prefix,
  onAdd,
}: {
  set: TokenSet;
  collection: Collection;
  types: TokenType[];
  prefix: string;
  onAdd: Add;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(prefix);
  const [type, setType] = useState(types[0]);
  if (!open)
    return (
      <button className="add" onClick={() => setOpen(true)}>
        {t('board.add.token')}
      </button>
    );
  const problem = set.tokens[key]
    ? t('board.add.exists')
    : !isTokenKey(key)
      ? t('board.add.invalid')
      : '';
  const submit = () => {
    if (problem) return;
    onAdd(key, {
      $type: type,
      $collection: collection,
      $values: Object.fromEntries(set.modes[collection].map((m) => [m, starter[type]])),
    });
    setKey(prefix);
    setOpen(false);
  };
  return (
    <form
      className="add-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        aria-label={t('board.add.nameLabel')}
        autoFocus
        value={key}
        onChange={(e) => setKey(e.target.value.trim())}
        placeholder={`${prefix}${t('board.add.namePlaceholder')}`}
      />
      {types.length > 1 && (
        <select
          aria-label={t('board.add.typeLabel')}
          value={type}
          onChange={(e) => setType(e.target.value as TokenType)}
        >
          {types.map((type) => (
            <option key={type} value={type}>
              {t(typeLabel[type])}
            </option>
          ))}
        </select>
      )}
      <button type="submit" className="primary" disabled={!!problem}>
        {t('board.add.submit')}
      </button>
      <button type="button" onClick={() => setOpen(false)}>
        {t('common.cancel')}
      </button>
      {key !== prefix && problem && <small className="add-error">{problem}</small>}
    </form>
  );
}

const emptyDoc: ComponentDoc = {
  status: 'fiche',
  props: {},
  role: '',
  use: '',
  avoid: '',
  a11y: '',
  tokens: [],
};
const splitList = (raw: string) =>
  raw
    .split(/[,\s]+/)
    .map((v) => v.trim())
    .filter(Boolean);

// Formulaire de fiche : création ou modification, le nom est vérifié en direct
// par la nomenclature. Rien n'est enregistré avant le diff et la validation.
function ComponentForm({
  set,
  name: initialName = '',
  doc = emptyDoc,
  onSave,
  onCancel,
}: {
  set: TokenSet;
  name?: string;
  doc?: ComponentDoc;
  onSave: (name: string, doc: ComponentDoc) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [status, setStatus] = useState(doc.status);
  const [props, setProps] = useState<Record<string, string>>(
    Object.fromEntries(propNames.map((p) => [p, (doc.props[p] ?? []).join(', ')])),
  );
  const [text, setText] = useState({ role: doc.role, use: doc.use, avoid: doc.avoid, a11y: doc.a11y });
  const [tokens, setTokens] = useState(doc.tokens.join(', '));
  const check = checkComponentName(name);
  const taken = name !== initialName && !!set.components?.[name];
  const valid = componentName.test(name) && !taken;
  const unknown = splitList(tokens).filter((t) => !set.tokens[t]);
  const submit = () => {
    if (!valid) return;
    onSave(name, {
      status,
      props: Object.fromEntries(
        propNames
          .map((p) => [p, splitList(props[p]).map((v) => v.toLowerCase())] as const)
          .filter(([, v]) => v.length),
      ),
      ...text,
      tokens: splitList(tokens),
    });
  };
  const area = (field: keyof typeof text, label: string) => (
    <label>
      {label}
      <textarea
        rows={2}
        value={text[field]}
        onChange={(e) => setText({ ...text, [field]: e.target.value })}
      />
    </label>
  );
  return (
    <form
      className="fiche fiche-form"
      aria-label={initialName ? t('board.component.editLabel', { name: initialName }) : t('board.component.new')}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label>
        {t('board.component.name')}
        <input value={name} autoFocus onChange={(e) => setName(e.target.value.trim())} placeholder="Card/Project" />
      </label>
      {name && (check.issues.length > 0 || taken) && (
        <p className="add-error">
          {taken ? t('board.component.taken') : check.issues.join(' ')}{' '}
          {check.suggestion && check.suggestion !== name && (
            <button type="button" onClick={() => setName(check.suggestion)}>
              {t('board.component.useSuggestion', { name: check.suggestion })}
            </button>
          )}
        </p>
      )}
      <label>
        {t('board.component.status')}
        <select value={status} onChange={(e) => setStatus(e.target.value as ComponentDoc['status'])}>
          <option value="fiche">{t('board.component.statusSpec')}</option>
          <option value="figma">{t('board.component.statusFigma')}</option>
        </select>
      </label>
      <div className="props-edit">
        {propNames.map((p) => (
          <label key={p}>
            {p}
            <input
              value={props[p]}
              placeholder={p === 'State' ? 'default, hover, disabled' : ''}
              onChange={(e) => setProps({ ...props, [p]: e.target.value })}
            />
          </label>
        ))}
      </div>
      {area('role', t('board.component.role'))}
      {area('use', t('board.component.use'))}
      {area('avoid', t('board.component.avoid'))}
      {area('a11y', t('board.component.a11y'))}
      <label>
        {t('board.component.tokens')}
        <textarea rows={2} value={tokens} onChange={(e) => setTokens(e.target.value)} />
      </label>
      {unknown.length > 0 && <p className="add-error">{t('board.component.unknown', { list: unknown.join(', ') })}</p>}
      <div className="form-actions">
        <button type="submit" className="primary" disabled={!valid}>
          {initialName ? t('board.component.update') : t('board.component.add')}
        </button>
        <button type="button" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}

function Remove({ tokenKey, onRemove }: { tokenKey: string; onRemove: (key: string) => void }) {
  return (
    <button
      className="remove"
      aria-label={t('board.remove.label', { key: tokenKey })}
      title={t('board.remove.title')}
      onClick={() => onRemove(tokenKey)}
    >
      ×
    </button>
  );
}

// Éditeur d'une valeur : alias vers une primitive du même type, ou valeur brute.
function ValueEditor({
  set,
  tokenKey,
  token,
  mode,
  onEdit,
  label,
}: {
  set: TokenSet;
  tokenKey: string;
  token: Token;
  mode: string;
  onEdit: Edit;
  label: string;
}) {
  const value = token.$values[mode];
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const aliases =
    token.$collection === 'primitives'
      ? []
      : Object.entries(set.tokens)
          .filter(
            ([k, t]) =>
              k !== tokenKey &&
              t.$type === token.$type &&
              t.$collection === 'primitives',
          )
          .map(([k]) => k);
  const commitText = (raw: string) => {
    setText(raw);
    if (token.$type === 'color') {
      if (/^#[0-9a-fA-F]{6}$/.test(raw)) onEdit(tokenKey, mode, raw.toUpperCase());
    } else if (token.$type === 'fontFamily') {
      if (raw.trim()) onEdit(tokenKey, mode, raw);
    } else if (raw.trim() !== '' && Number.isFinite(Number(raw)))
      onEdit(tokenKey, mode, Number(raw));
  };
  if (isAlias(value) || aliases.length)
    return (
      <span className="editor">
        <select
          aria-label={label}
          value={isAlias(value) ? value : '__raw'}
          onChange={(e) =>
            e.target.value === '__raw'
              ? onEdit(tokenKey, mode, resolve(set, tokenKey, { [token.$collection]: mode }))
              : onEdit(tokenKey, mode, e.target.value)
          }
        >
          {aliases.map((k) => (
            <option key={k} value={`{${k}}`}>
              {k}
            </option>
          ))}
          <option value="__raw">{t('board.value.raw')}</option>
        </select>
        {!isAlias(value) && (
          <input
            aria-label={t('board.value.rawLabel', { label })}
            className="raw"
            value={text}
            onChange={(e) => commitText(e.target.value)}
          />
        )}
      </span>
    );
  return (
    <span className="editor">
      {token.$type === 'color' && (
        <input
          type="color"
          aria-label={t('board.value.pickerLabel', { label })}
          value={String(value).toLowerCase()}
          onChange={(e) => commitText(e.target.value)}
        />
      )}
      <input
        aria-label={label}
        className="raw"
        inputMode={token.$type === 'fontFamily' || token.$type === 'color' ? 'text' : 'numeric'}
        value={text}
        onChange={(e) => commitText(e.target.value)}
      />
      {token.$type === 'dimension' && <span className="unit">px</span>}
      {token.$type === 'number' && <span className="unit">%</span>}
    </span>
  );
}

function Flag({ findings }: { findings: Finding[] }) {
  if (!findings.length) return null;
  return (
    <span className="flag" title={findings.map((f) => f.message).join('\n')}>
      {tn('board.flag', findings.length)}
    </span>
  );
}

export default function Board({
  set,
  drafts,
  added,
  findings,
  onEdit,
  onAdd,
  onRemove,
  componentDrafts,
  onComponent,
  folded,
  onFold,
}: BoardProps) {
  // Fiche en cours d'édition : son nom, '' pour une nouvelle, undefined sinon.
  const [editing, setEditing] = useState<string>();
  // Gamme en cours de génération : son nom, '' pour une nouvelle, undefined sinon.
  const [generating, setGenerating] = useState<string>();
  const entries = Object.entries(set.tokens);
  const byKey = (key: string) => findings.filter((f) => f.key === key);
  const isDraft = (key: string) =>
    added.has(key) || [...drafts.keys()].some((d) => d.startsWith(`${key}@`));
  const ramps = new Map<string, [string, Token][]>();
  for (const [key, token] of entries)
    if (token.$collection === 'primitives' && token.$type === 'color') {
      const ramp = key.split('/').slice(0, -1).join('/');
      ramps.set(ramp, [...(ramps.get(ramp) ?? []), [key, token]]);
    }
  const semantic = entries.filter(([, t]) => t.$collection === 'tokens');
  const groups = [...new Set(semantic.map(([k]) => k.split('/')[0]))];
  const typography = entries.filter(([, t]) => t.$collection === 'typography');
  const scales = entries.filter(
    ([k, t]) => t.$collection === 'primitives' && t.$type === 'dimension' && !k.startsWith('color/'),
  );
  const scaleGroups = [...new Set(scales.map(([k]) => k.split('/')[0]))];
  const others = entries.filter(
    ([, t]) => t.$collection === 'primitives' && t.$type !== 'color' && t.$type !== 'dimension',
  );
  const baseFont = set.tokens['font/family/base'] ? String(resolve(set, 'font/family/base')) : undefined;
  const rowClass = (key: string) =>
    `token-row ${isDraft(key) ? 'is-draft' : ''} ${byKey(key).length ? 'has-flag' : ''}`;

  // Clés de chaque section : compteurs affichés quand elle est repliée.
  const keysOf: Record<string, string[]> = {
    'h-colors': [...ramps.values()].flat().map(([k]) => k),
    'h-tokens': semantic.map(([k]) => k),
    'h-type': typography.map(([k]) => k),
    'h-scales': scales.map(([k]) => k),
    'h-others': others.map(([k]) => k),
    'h-components': Object.keys(set.components ?? {}),
  };
  const fold = (id: string, title: string, num?: string) => {
    const keys = keysOf[id] ?? [];
    return {
      id,
      title,
      num,
      folded: folded.has(id),
      onFold,
      flags: findings.filter((f) => keys.includes(f.key)).length,
      drafts: id === 'h-components' ? componentDrafts.size : keys.filter(isDraft).length,
      count: keysOf[id] ? keys.length : undefined,
      unit: id === 'h-components' ? t('board.fold.unitSpecs') : 'tokens',
      // Bande : seulement repliée, 16 couleurs au plus prises à pas régulier.
      colors:
        folded.has(id) && (id === 'h-colors' || id === 'h-tokens')
          ? sample(keys.filter((k) => set.tokens[k]?.$type === 'color'), 16).map((k) => String(resolve(set, k)))
          : [],
    };
  };

  return (
    <div className="board">
      <Fold {...fold('h-colors', t('board.colors.title'), '01')}>
        <p className="hint">{t('board.colors.hint')}</p>
        {[...ramps].map(([ramp, list]) => (
          <div className="ramp" key={ramp}>
            <h3>
              {ramp}
              <button className="ramp__generate" onClick={() => setGenerating(ramp)} aria-label={t('ramp.generateLabel', { ramp })}>
                {t('board.colors.generate')}
              </button>
            </h3>
            {generating === ramp && (
              <RampGenerator set={set} ramp={ramp} onEdit={onEdit} onAdd={onAdd} onClose={() => setGenerating(undefined)} />
            )}
            <div className="swatches">
              {list.map(([key, token]) => (
                <div className={`swatch ${isDraft(key) ? 'is-draft' : ''}`} key={key}>
                  <span className="name">
                    {key.split('/').at(-1)}
                    <Remove tokenKey={key} onRemove={onRemove} />
                  </span>
                  <ValueEditor set={set} tokenKey={key} token={token} mode="default" onEdit={onEdit} label={key} />
                </div>
              ))}
            </div>
          </div>
        ))}
        <AddToken set={set} collection="primitives" types={['color']} prefix="color/" onAdd={onAdd} />
        {generating === '' ? (
          <RampGenerator set={set} onEdit={onEdit} onAdd={onAdd} onClose={() => setGenerating(undefined)} />
        ) : (
          <button className="add" onClick={() => setGenerating('')}>
            {t('ramp.newButton')}
          </button>
        )}
      </Fold>

      <Fold {...fold('h-tokens', t('board.semantic.title'), '02')}>
        <p className="hint">{t('board.semantic.hint')}</p>
        {groups.map((group) => (
          <div className="token-group" key={group}>
            <h3>{group}/</h3>
            {semantic
              .filter(([k]) => k.startsWith(`${group}/`))
              .map(([key, token]) => (
                <div className={rowClass(key)} key={key}>
                  {token.$type === 'color' ? (
                    <span className="chip" style={{ background: String(resolve(set, key)) }} />
                  ) : (
                    <span className="chip chip-dim">{String(resolve(set, key))}</span>
                  )}
                  <span className="meta">
                    <code>{key}</code>
                    {token.$description && <small>{token.$description}</small>}
                  </span>
                  {set.modes.tokens.map((mode) => (
                    <ValueEditor key={mode} set={set} tokenKey={key} token={token} mode={mode} onEdit={onEdit} label={`${key} ${mode}`} />
                  ))}
                  <Flag findings={byKey(key)} />
                  <Remove tokenKey={key} onRemove={onRemove} />
                </div>
              ))}
          </div>
        ))}
        <AddToken
          set={set}
          collection="tokens"
          types={['color', 'dimension', 'fontWeight', 'number', 'fontFamily']}
          prefix=""
          onAdd={onAdd}
        />
      </Fold>

      <Fold {...fold('h-type', t('board.type.title'), '03')}>
        <p className="hint">{t('board.type.hint', { modes: set.modes.typography.join(' / ') })}</p>
        <div className="type-head token-row">
          <span />
          <span className="meta">Token</span>
          {set.modes.typography.map((m) => (
            <span key={m} className="mode-label">{m}</span>
          ))}
        </div>
        {typography.map(([key, token]) => (
          <div className={rowClass(key)} key={key}>
            {key.startsWith('font/size/') ? (
              <span
                className="specimen"
                style={{ fontSize: Math.min(Number(resolve(set, key)), 40), fontFamily: baseFont }}
              >
                Aa
              </span>
            ) : (
              <span className="chip chip-dim">{String(resolve(set, key)).slice(0, 10)}</span>
            )}
            <span className="meta">
              <code>{key}</code>
              {token.$description && <small>{token.$description}</small>}
            </span>
            {set.modes.typography.map((mode) => (
              <ValueEditor key={mode} set={set} tokenKey={key} token={token} mode={mode} onEdit={onEdit} label={`${key} ${mode}`} />
            ))}
            <Flag findings={byKey(key)} />
            <Remove tokenKey={key} onRemove={onRemove} />
          </div>
        ))}
        <AddToken
          set={set}
          collection="typography"
          types={['dimension', 'fontWeight', 'number', 'fontFamily']}
          prefix="font/size/"
          onAdd={onAdd}
        />
      </Fold>

      <Fold {...fold('h-scales', t('board.scales.title'), '04')}>
        {scaleGroups.map((group) => (
          <div className="token-group" key={group}>
            <h3>{group}/</h3>
            {scales
              .filter(([k]) => k.startsWith(`${group}/`))
              .map(([key, token]) => {
                const v = Number(token.$values.default);
                return (
                  <div className={rowClass(key)} key={key}>
                    {group === 'radius' ? (
                      <span className="radius-demo" style={{ borderRadius: Math.min(v, 28) }} />
                    ) : (
                      <span className="scale-bar" style={{ width: Math.min(v, 120), height: group === 'border-width' ? v : 12 }} />
                    )}
                    <span className="meta">
                      <code>{key}</code>
                    </span>
                    <ValueEditor set={set} tokenKey={key} token={token} mode="default" onEdit={onEdit} label={key} />
                    <Flag findings={byKey(key)} />
                    <Remove tokenKey={key} onRemove={onRemove} />
                  </div>
                );
              })}
          </div>
        ))}
        <AddToken set={set} collection="primitives" types={['dimension']} prefix="space/" onAdd={onAdd} />
      </Fold>

      <Fold {...fold('h-others', t('board.others.title'))}>
        <p className="hint">{t('board.others.hint')}</p>
        {others.map(([key, token]) => (
          <div className={rowClass(key)} key={key}>
            <span className="chip chip-dim">{String(token.$values.default).slice(0, 10)}</span>
            <span className="meta">
              <code>{key}</code>
              {token.$description && <small>{token.$description}</small>}
            </span>
            <ValueEditor set={set} tokenKey={key} token={token} mode="default" onEdit={onEdit} label={key} />
            <Flag findings={byKey(key)} />
            <Remove tokenKey={key} onRemove={onRemove} />
          </div>
        ))}
        <AddToken
          set={set}
          collection="primitives"
          types={['fontWeight', 'fontFamily', 'number']}
          prefix="font/"
          onAdd={onAdd}
        />
      </Fold>

      <Fold {...fold('h-components', t('board.components.title'), '05')}>
        <p className="hint">{t('board.components.hint')}</p>
        <div className="fiches">
          {Object.entries(set.components ?? {}).map(([name, c]) =>
            editing === name ? (
              <ComponentForm
                key={name}
                set={set}
                name={name}
                doc={c}
                onCancel={() => setEditing(undefined)}
                onSave={(next, doc) => {
                  if (next !== name) onComponent(name, null);
                  onComponent(next, doc);
                  setEditing(undefined);
                }}
              />
            ) : (
              <article className={`fiche ${componentDrafts.has(name) ? 'is-draft' : ''}`} key={name}>
                <header>
                  <h3>{name}</h3>
                  <span className={`status ${c.status}`}>{c.status === 'figma' ? 'Figma' : t('board.component.spec')}</span>
                  <Flag findings={byKey(name)} />
                  <span className="fiche-actions">
                    <button
                      className="remove"
                      aria-label={t('board.component.editLabel', { name })}
                      title={t('board.component.editTitle')}
                      onClick={() => setEditing(name)}
                    >
                      ✎
                    </button>
                    <button
                      className="remove"
                      aria-label={t('board.remove.label', { key: name })}
                      title={t('board.remove.title')}
                      onClick={() => onComponent(name, null)}
                    >
                      ×
                    </button>
                  </span>
                </header>
                <p className="props">
                  {Object.entries(c.props).map(([k, v]) => (
                    <span key={k}>
                      <code>{k}</code> {v.join(' · ')}
                    </span>
                  ))}
                </p>
                <dl>
                  <dt>{t('board.component.role')}</dt>
                  <dd>{c.role || '—'}</dd>
                  <dt>{t('board.component.use')}</dt>
                  <dd>{c.use || '—'}</dd>
                  <dt>{t('board.component.avoid')}</dt>
                  <dd>{c.avoid || '—'}</dd>
                  <dt>{t('board.component.a11y')}</dt>
                  <dd>{c.a11y || '—'}</dd>
                  <dt>Tokens</dt>
                  <dd className="token-list">
                    {c.tokens.map((token) => (
                      <code key={token} className={set.tokens[token] ? '' : 'missing'} title={set.tokens[token] ? '' : t('board.component.missing')}>
                        {token}
                      </code>
                    ))}
                  </dd>
                </dl>
              </article>
            ),
          )}
          {editing === '' && (
            <ComponentForm
              set={set}
              onCancel={() => setEditing(undefined)}
              onSave={(name, doc) => {
                onComponent(name, doc);
                setEditing(undefined);
              }}
            />
          )}
        </div>
        {editing === undefined && (
          <button className="add" onClick={() => setEditing('')}>
            {t('board.component.addButton')}
          </button>
        )}
      </Fold>

      <Fold {...fold('h-names', t('board.naming.title'))}>
        <Nomenclature />
      </Fold>
    </div>
  );
}
