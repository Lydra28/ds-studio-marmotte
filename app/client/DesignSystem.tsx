import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { fontFamilies, loadFonts } from './fonts.js';
import {
  cssName,
  cssValue,
  resolve,
  tokenCss,
  type TokenSet,
} from '../shared/model.js';
import { t, type AppKey } from '../shared/i18n.js';

// Composants partagés du DS : ils ne lisent que des variables CSS issues des
// tokens sémantiques. Le chrome de l'atelier n'en dépend pas.
export function DSScope({
  set,
  children,
  className = '',
}: {
  set: TokenSet;
  children: ReactNode;
  className?: string;
}) {
  // Typographie : mode desktop par défaut, mode mobile sous 768 px.
  const [first, ...others] = set.modes.typography;
  const mobile = others.length
    ? Object.entries(set.tokens)
        .filter(([, t]) => t.$collection === 'typography')
        .map(
          ([key, t]) =>
            `${cssName(key)}:${cssValue(t.$type, resolve(set, key, { typography: others[0] }))};`,
        )
        .join('')
    : '';
  return (
    <div
      className={`ds ${className}`}
      style={tokenCss(set, { typography: first }) as CSSProperties}
    >
      {mobile && (
        <style>{`@media (max-width: 767px){.ds{${mobile}}}`}</style>
      )}
      {children}
    </div>
  );
}

export function Button({
  variant = 'primary',
  state,
  disabled = false,
  children,
  onClick,
}: {
  variant?: 'primary' | 'secondary' | 'ghost';
  state?: 'hover' | 'focus';
  disabled?: boolean;
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      className={`ds-button ${variant} ${state ? `is-${state}` : ''}`}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function Input({
  label,
  placeholder,
  error,
  disabled = false,
  type = 'text',
}: {
  label: string;
  placeholder?: string;
  error?: string;
  disabled?: boolean;
  type?: string;
}) {
  const id = `input-${label.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <div className={`ds-field ${error ? 'has-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type={type}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p className="ds-error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

// Rang d'un bloc dans l'apparition en cascade (styles.css, .ds-rise).
const rank = (i: number) => ({ '--i': i }) as CSSProperties;

// Registre d'activité : lignes à filets, statut en texte seul (pas de pastille).
function Ledger() {
  return (
    <ul className="ds-table">
      {activity.map(([title, when, tone, status]) => (
        <li key={title}>
          <span>{t(title)}</span>
          <small>{t(when)}</small>
          <span className={`ds-status ${tone}`}>{t(status)}</span>
        </li>
      ))}
    </ul>
  );
}

// Écran Composants de la preview : chaque composant du DS dans une mise en
// page de produit (parti pris « registre », 2026-11-26 : sections à filets,
// titre à gauche, chiffres à même le fond, sans cartes ni pastilles).
export function PreviewScreen({ set }: { set: TokenSet }) {
  const [sent, setSent] = useState(false);
  return (
    <DSScope set={set} className="ds-screen">
      <DemoTop current="accueil" />
      <main>
        <section className="ds-intro ds-rise" style={rank(0)}>
          <h1>{t('ds.preview.title')}</h1>
          <p className="ds-lead">{t('ds.preview.lead')}</p>
          <div className="ds-row">
            <Button>{t('ds.preview.primary')}</Button>
            <Button variant="secondary">{t('ds.preview.secondary')}</Button>
            <Button variant="ghost">{t('ds.preview.ghost')}</Button>
            <Button disabled>{t('ds.preview.disabled')}</Button>
          </div>
        </section>
        <section className="ds-section ds-rise" style={rank(1)} aria-labelledby="ds-progress">
          <header>
            <h2 id="ds-progress">{t('ds.preview.progress')}</h2>
            <p className="ds-label">{t('ds.preview.last7')}</p>
          </header>
          <div className="ds-figures">
            <div className="ds-fig">
              <p className="ds-label">{t('ds.preview.documented')}</p>
              <strong>
                86<small>{t('ds.percent')}</small>
              </strong>
              <span className="ds-delta">{t('ds.preview.delta')}</span>
            </div>
            <div className="ds-fig">
              <p className="ds-label">{t('ds.preview.semantic')}</p>
              <strong>142</strong>
              <p>{t('ds.preview.usageLayer')}</p>
            </div>
            <div className="ds-fig">
              <p className="ds-label">{t('ds.preview.issues')}</p>
              <strong>0</strong>
              <p>{t('ds.preview.rulesChecked')}</p>
            </div>
          </div>
        </section>
        <section className="ds-section ds-rise" style={rank(2)} aria-labelledby="ds-activity">
          <header>
            <h2 id="ds-activity">{t('ds.preview.activity')}</h2>
            <p className="ds-label">{t('ds.preview.revisions')}</p>
          </header>
          <div>
            <Ledger />
            <Button variant="ghost">{t('ds.dash.viewAll')}</Button>
          </div>
        </section>
        <section className="ds-section ds-rise" style={rank(3)} aria-labelledby="ds-profile">
          <header>
            <h2 id="ds-profile">{t('ds.demo.profile')}</h2>
            <p className="ds-label">{t('ds.preview.fields')}</p>
          </header>
          <form
            className="ds-form"
            onSubmit={(e) => {
              e.preventDefault();
              setSent(true);
            }}
          >
            <Input label={t('ds.preview.name')} placeholder={t('ds.demo.firstName')} />
            <Input
              label={t('ds.preview.email')}
              type="email"
              placeholder={t('ds.demo.emailPlaceholder')}
              error={t('ds.preview.emailError')}
            />
            <Input label={t('ds.preview.disabledField')} placeholder={t('ds.preview.disabledPlaceholder')} disabled />
            <Button>{t('ds.preview.save')}</Button>
            <p className="ds-text" role="status">
              {sent ? t('ds.preview.profileSaved') : ''}
            </p>
          </form>
        </section>
        <section className="ds-section ds-rise" style={rank(4)} aria-labelledby="ds-button-states">
          <header>
            <h2 id="ds-button-states">{t('ds.preview.statesTitle')}</h2>
            <p className="ds-label">{t('ds.preview.statesLabel')}</p>
          </header>
          <div>
            <div className="ds-row">
              <Button>default</Button>
              <Button state="hover">hover</Button>
              <Button state="focus">focus</Button>
              <Button disabled>disabled</Button>
            </div>
            <p className="ds-text">{t('ds.preview.statesText')}</p>
            <div className="ds-row">
              <span className="ds-status ok">{t('ds.activity.approved')}</span>
              <span className="ds-status alert">{t('ds.activity.review')}</span>
              <span className="ds-status">{t('ds.activity.progress')}</span>
            </div>
          </div>
        </section>
      </main>
    </DSScope>
  );
}

// Écrans d'exemple : le DS appliqué à des interfaces crédibles, pour tout
// projet (avec ou sans site). Seulement des tokens sémantiques, comme la planche.
// Nom : clé de traduction, lue au rendu.
export const screens = [
  ['ds', 'ds.screen.components'],
  ['dashboard', 'ds.screen.dashboard'],
  ['form', 'ds.screen.form'],
  ['article', 'ds.screen.article'],
] as const satisfies readonly (readonly [string, AppKey])[];
export type Screen = (typeof screens)[number][0];
const isScreen = (v: string | null): v is Screen => screens.some(([id]) => id === v);
export const previewSrc = (screen: Screen) => (screen === 'ds' ? '/?preview=1' : `/?preview=1&screen=${screen}`);

// Tokens lus par les écrans d'exemple : noms du gabarit. Un projet lu dans un
// dépôt garde les noms de son code ; les écrans ne suivent alors pas ses tokens.
export const PREVIEW_KEYS = [
  'bg/canvas',
  'bg/surface',
  'bg/brand',
  'text/primary',
  'text/secondary',
  'border/default',
  'radius/control',
  'space/md',
  'font/size/body',
  'font/family/base',
];
// Plus de la moitié manque (un token retiré à la main ou un dépôt qui reprend
// une partie des noms du gabarit ne suffit pas).
export const previewUnfit = (set: TokenSet) =>
  PREVIEW_KEYS.filter((k) => !set.tokens[k]).length * 2 > PREVIEW_KEYS.length;

export function PreviewGap({ set, site = false }: { set: TokenSet; site?: boolean }) {
  if (!previewUnfit(set)) return null;
  return (
    <p className="hint preview-gap" role="note">
      {t('ds.gap.before')}
      <code>bg/brand</code>, <code>text/primary</code>
      {t('ds.gap.after')}
      {site ? t('ds.gap.site') : ''}
    </p>
  );
}

// Choix du contenu d'un cadre : écrans d'exemple, et le site en direct s'il existe.
export function ScreenPicker({
  value,
  onChange,
  site = false,
  label = t('ds.picker.label'),
}: {
  value: Screen | 'site';
  onChange: (value: Screen | 'site') => void;
  site?: boolean;
  label?: string;
}) {
  return (
    <select
      className="screen-pick"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as Screen | 'site')}
    >
      {site && <option value="site">{t('ds.picker.site')}</option>}
      {screens.map(([id, name]) => (
        <option key={id} value={id}>
          {t(name)}
        </option>
      ))}
    </select>
  );
}

// Pages de la démo : ancre stable, libellé traduit au rendu.
const demoPages = [
  ['accueil', 'ds.demo.home'],
  ['suivi', 'ds.demo.updates'],
  ['profil', 'ds.demo.profile'],
] as const;
type DemoPage = (typeof demoPages)[number][0];

function DemoTop({ current }: { current: DemoPage }) {
  return (
    <header className="ds-top">
      <strong className="ds-brand">{t('ds.demo.brand')}</strong>
      <nav aria-label={t('ds.demo.nav')}>
        {demoPages.map(([id, label]) => (
          <a key={id} href={`#${id}`} aria-current={id === current ? 'page' : undefined}>
            {t(label)}
          </a>
        ))}
      </nav>
    </header>
  );
}

// Clés de traduction, lues au rendu.
const activity = [
  ['ds.activity.palette', 'ds.activity.paletteWhen', 'ok', 'ds.activity.approved'],
  ['ds.activity.contrast', 'ds.activity.contrastWhen', 'alert', 'ds.activity.review'],
  ['ds.activity.heading', 'ds.activity.headingWhen', 'ok', 'ds.activity.approved'],
  ['ds.activity.spacing', 'ds.activity.spacingWhen', 'wait', 'ds.activity.progress'],
] as const;

function DashboardScreen({ set }: { set: TokenSet }) {
  return (
    <DSScope set={set} className="ds-screen">
      <DemoTop current="accueil" />
      <main>
        <div className="ds-head ds-rise" style={rank(0)}>
          <div className="ds-intro">
            <h1>{t('ds.dash.title')}</h1>
            <p className="ds-lead">{t('ds.dash.lead')}</p>
          </div>
          <Button>{t('ds.dash.newTask')}</Button>
        </div>
        <div className="ds-figures ds-rise" style={rank(1)}>
          <div className="ds-fig">
            <p className="ds-label">{t('ds.dash.projects')}</p>
            <strong>12</strong>
            <span className="ds-delta">{t('ds.dash.projectsNote')}</span>
          </div>
          <div className="ds-fig">
            <p className="ds-label">{t('ds.dash.late')}</p>
            <strong>3</strong>
            <p>{t('ds.dash.lateNote')}</p>
          </div>
          <div className="ds-fig">
            <p className="ds-label">{t('ds.dash.satisfaction')}</p>
            <strong>
              94<small>{t('ds.percent')}</small>
            </strong>
            <p>{t('ds.dash.satisfactionNote')}</p>
          </div>
        </div>
        <section className="ds-section ds-rise" style={rank(2)} aria-labelledby="ds-recent">
          <header>
            <h2 id="ds-recent">{t('ds.dash.recent')}</h2>
            <p className="ds-label">{t('ds.dash.week')}</p>
          </header>
          <div>
            <Ledger />
            <Button variant="ghost">{t('ds.dash.viewAll')}</Button>
          </div>
        </section>
        <div className="ds-alert ds-rise" style={rank(3)}>
          <p>
            <strong>{t('ds.dash.alertTitle')}</strong> {t('ds.dash.alertText')}
          </p>
          <Button variant="secondary">{t('ds.dash.fix')}</Button>
        </div>
      </main>
    </DSScope>
  );
}

function FormScreen({ set }: { set: TokenSet }) {
  const [plan, setPlan] = useState('pro');
  const [sent, setSent] = useState(false);
  return (
    <DSScope set={set} className="ds-screen">
      <DemoTop current="profil" />
      <main className="ds-narrow">
        <div className="ds-intro ds-rise" style={rank(0)}>
          <h1>{t('ds.form.title')}</h1>
          <p className="ds-lead">{t('ds.form.lead')}</p>
        </div>
        <div className="ds-steps ds-rise" style={rank(1)}>
          <div className="ds-progress" aria-hidden="true">
            <span className="done" />
            <span className="done" />
            <span />
          </div>
          <p className="ds-label">{t('ds.form.step')}</p>
        </div>
        <form
          className="ds-form ds-rise"
          style={rank(2)}
          aria-label={t('ds.form.signup')}
          onSubmit={(e) => {
            e.preventDefault();
            setSent(true);
          }}
        >
          <div className="ds-fields">
            <Input label={t('ds.form.firstName')} placeholder={t('ds.demo.firstName')} />
            <Input label={t('ds.form.lastName')} placeholder={t('ds.demo.lastName')} />
          </div>
          <Input label={t('ds.form.email')} type="email" placeholder={t('ds.demo.emailPlaceholder')} error={t('ds.form.emailError')} />
          <fieldset className="ds-choices">
            <legend>{t('ds.form.plan')}</legend>
            {[
              ['solo', 'Solo', t('ds.form.solo')],
              ['pro', 'Pro', t('ds.form.pro')],
              ['team', t('ds.form.team'), t('ds.form.teamDetail')],
            ].map(([id, name, detail]) => (
              <label key={id} className={plan === id ? 'is-selected' : ''}>
                <input type="radio" name="plan" value={id} checked={plan === id} onChange={() => setPlan(id)} />
                <strong>{name}</strong>
                <small>{detail}</small>
              </label>
            ))}
          </fieldset>
          <label className="ds-check">
            <input type="checkbox" defaultChecked /> {t('ds.form.news')}
          </label>
          <div className="ds-row">
            <Button variant="secondary">{t('ds.form.back')}</Button>
            <Button>{t('ds.form.continue')}</Button>
          </div>
          <p className="ds-text" role="status">
            {sent ? t('ds.form.saved') : ''}
          </p>
        </form>
      </main>
    </DSScope>
  );
}

function ArticleScreen({ set }: { set: TokenSet }) {
  return (
    <DSScope set={set} className="ds-screen">
      <DemoTop current="suivi" />
      <main className="ds-article">
        <header className="ds-intro ds-rise" style={rank(0)}>
          <h1>{t('ds.article.title')}</h1>
          <p className="ds-lead">{t('ds.article.lead')}</p>
          <p className="ds-label">{t('ds.article.kicker')}</p>
        </header>
        {/* Couverture : la palette du projet, en aplats. */}
        <div className="ds-cover ds-rise" style={rank(1)} aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>
        <div className="ds-prose ds-rise" style={rank(2)}>
          <p>{t('ds.article.p1')}</p>
          <h2>{t('ds.article.h3')}</h2>
          <p>{t('ds.article.p2')}</p>
          <blockquote>{t('ds.article.quote')}</blockquote>
          <p>{t('ds.article.p3')}</p>
        </div>
        <aside className="ds-next ds-rise" style={rank(3)}>
          <div>
            <strong>{t('ds.article.ctaTitle')}</strong>
            <p>{t('ds.article.ctaText')}</p>
          </div>
          <Button>{t('ds.article.ctaButton')}</Button>
        </aside>
      </main>
    </DSScope>
  );
}

const screenOf: Record<Screen, (props: { set: TokenSet }) => ReactNode> = {
  ds: PreviewScreen,
  dashboard: DashboardScreen,
  form: FormScreen,
  article: ArticleScreen,
};

// Page chargée dans l'iframe : elle reçoit le jeu de tokens (brouillon
// compris) par postMessage, même origine uniquement.
export function PreviewPage() {
  const [set, setSet] = useState<TokenSet>();
  useEffect(() => {
    // Défilement lié (comparaison côte à côte), même protocole que le site en direct.
    let quiet = 0;
    const room = () => Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin) return;
      if (e.data?.type === 'ds-set') {
        setSet(e.data.set);
        loadFonts(fontFamilies(e.data.set));
      }
      if (e.data?.type === 'ds-scroll-to') {
        quiet = Date.now() + 200;
        window.scrollTo(0, Math.min(1, Math.max(0, Number(e.data.y) || 0)) * room());
      }
    };
    const onScroll = () => {
      if (Date.now() > quiet) window.parent.postMessage({ type: 'ds-scroll', y: window.scrollY / room() }, location.origin);
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.parent.postMessage({ type: 'ds-ready' }, location.origin);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);
  const param = new URLSearchParams(location.search).get('screen');
  const Shown = screenOf[isScreen(param) ? param : 'ds'];
  return set ? <Shown set={set} /> : <p>{t('ds.loading')}</p>;
}
