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

export function Card({
  kicker,
  title,
  children,
  action,
}: {
  kicker: string;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <article className="ds-card">
      <p className="ds-kicker">{kicker}</p>
      <h3>{title}</h3>
      <p className="ds-text">{children}</p>
      {action}
    </article>
  );
}

// Écran générique de la preview : textes, actions, cartes, saisie.
export function PreviewScreen({ set }: { set: TokenSet }) {
  const [sent, setSent] = useState(false);
  return (
    <DSScope set={set} className="ds-screen">
      <header className="ds-top">
        <strong>{t('ds.demo.brand')}</strong>
        <nav aria-label={t('ds.demo.nav')}>
          <a href="#accueil" aria-current="page">
            {t('ds.demo.home')}
          </a>
          <a href="#suivi">{t('ds.demo.updates')}</a>
          <a href="#profil">{t('ds.demo.profile')}</a>
        </nav>
      </header>
      <main>
        <p className="ds-kicker">{t('ds.preview.kicker')}</p>
        <h1>{t('ds.preview.title')}</h1>
        <p className="ds-lead">{t('ds.preview.lead')}</p>
        <div className="ds-row">
          <Button>{t('ds.preview.primary')}</Button>
          <Button variant="secondary">{t('ds.preview.secondary')}</Button>
          <Button variant="ghost">{t('ds.preview.ghost')}</Button>
          <Button disabled>{t('ds.preview.disabled')}</Button>
        </div>
        <div className="ds-grid">
          <Card
            kicker={t('ds.preview.card1.kicker')}
            title={t('ds.preview.card1.title')}
            action={<Button variant="secondary">{t('ds.preview.card1.action')}</Button>}
          >
            {t('ds.preview.card1.text')}
          </Card>
          <Card
            kicker={t('ds.preview.card2.kicker')}
            title={t('ds.preview.card2.title')}
            action={<Button variant="ghost">{t('ds.preview.card2.action')}</Button>}
          >
            {t('ds.preview.card2.text')}
          </Card>
        </div>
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
          <Button>{sent ? t('ds.demo.saved') : t('ds.preview.save')}</Button>
        </form>
        <section className="ds-states" aria-label={t('ds.preview.states')}>
          <p className="ds-kicker">Button · State</p>
          <div className="ds-row">
            <Button>default</Button>
            <Button state="hover">hover</Button>
            <Button state="focus">focus</Button>
            <Button disabled>disabled</Button>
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
      <strong>{t('ds.demo.brand')}</strong>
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
        <div className="ds-head">
          <div className="ds-intro">
            <p className="ds-kicker">{t('ds.dash.kicker')}</p>
            <h1>{t('ds.dash.title')}</h1>
          </div>
          <Button>{t('ds.dash.newTask')}</Button>
        </div>
        <div className="ds-stats">
          {[
            [t('ds.dash.projects'), '12', t('ds.dash.projectsNote')],
            [t('ds.dash.late'), '3', t('ds.dash.lateNote')],
            [t('ds.dash.satisfaction'), t('ds.dash.satisfactionValue'), t('ds.dash.satisfactionNote')],
          ].map(([label, value, note]) => (
            <article key={label} className="ds-card ds-stat">
              <p className="ds-kicker">{label}</p>
              <strong>{value}</strong>
              <p className="ds-text">{note}</p>
            </article>
          ))}
        </div>
        <section className="ds-card ds-list" aria-label={t('ds.dash.recent')}>
          <div className="ds-head">
            <h3>{t('ds.dash.recent')}</h3>
            <Button variant="ghost">{t('ds.dash.viewAll')}</Button>
          </div>
          <ul>
            {activity.map(([title, when, tone, status]) => (
              <li key={title}>
                <span>
                  <strong>{t(title)}</strong>
                  <small>{t(when)}</small>
                </span>
                <span className={`ds-badge ${tone}`}>{t(status)}</span>
              </li>
            ))}
          </ul>
        </section>
        <div className="ds-banner">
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
      <main>
        <div className="ds-intro">
          <p className="ds-kicker">{t('ds.form.kicker')}</p>
          <h1>{t('ds.form.title')}</h1>
          <p className="ds-lead">{t('ds.form.lead')}</p>
        </div>
        <div className="ds-progress" aria-hidden="true">
          <span className="done" />
          <span className="done" />
          <span />
        </div>
        <form
          className="ds-form ds-form--wide"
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
            <Button>{sent ? t('ds.demo.saved') : t('ds.form.continue')}</Button>
          </div>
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
        <p className="ds-kicker">{t('ds.article.kicker')}</p>
        <h1>{t('ds.article.title')}</h1>
        <p className="ds-lead">{t('ds.article.lead')}</p>
        <div className="ds-cover" aria-hidden="true" />
        <p>{t('ds.article.p1')}</p>
        <h3>{t('ds.article.h3')}</h3>
        <p>{t('ds.article.p2')}</p>
        <blockquote>{t('ds.article.quote')}</blockquote>
        <p>{t('ds.article.p3')}</p>
        <aside className="ds-cta">
          <div>
            <strong>{t('ds.article.ctaTitle')}</strong>
            <p>{t('ds.article.ctaText')}</p>
          </div>
          <Button variant="secondary">{t('ds.article.ctaButton')}</Button>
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
