import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createProject, getGithub, githubAction, listProjects, type GithubRepo, type ProjectSummary } from './api.js';
import { ACCOUNT_HASH, AppLinks, GithubMark, GlassBadge, rememberStart, SETTINGS_HASH, useAccount, useGithub, WELCOME_HASH } from './Chrome.js';
import { Onboarding, onboardingSeen, type Step } from './Onboarding.js';
import { Ocean } from './Ocean.js';
import { locale, t, tn, type AppKey } from '../shared/i18n.js';

// Route dans le hash : `#/p/<projet>` ouvre un projet, `#/reglages` les
// réglages de l'application, `#/compte` le compte, sinon l'accueil.
const slugOf = (hash: string) => /^#\/p\/([a-z0-9-]+)$/.exec(hash)?.[1];
export type Page = 'settings' | 'account' | null;
export function useRoute(): [string | undefined, (slug?: string) => void, Page] {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = (slug?: string) => {
    location.hash = slug ? `/p/${slug}` : slug === undefined ? '/' : '/nouveau';
  };
  return [slugOf(hash), go, hash === SETTINGS_HASH ? 'settings' : hash === ACCOUNT_HASH ? 'account' : null];
}

function useProjects() {
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    listProjects().then(setProjects).catch((e) => setError(e.message));
  }, []);
  return { projects, error };
}

// Sections de la planche dans la sous-barre, numérotées comme les étapes d'un DS.
// Clé du libellé, lue au rendu (langue posée après les imports) ; « Primitives »
// est le même mot dans les deux langues.
export const sections: readonly (readonly [string, AppKey | null])[] = [
  ['h-colors', null],
  ['h-tokens', 'shell.section.semantic'],
  ['h-type', 'shell.section.type'],
  ['h-scales', 'shell.section.scales'],
  ['h-components', 'shell.section.components'],
  ['h-names', 'shell.section.names'],
];
const sectionLabel = (key: AppKey | null) => (key ? t(key) : 'Primitives');
// Sections repliables : celles de la sous-barre et « Autres primitives ».
export const foldable = ['h-colors', 'h-tokens', 'h-type', 'h-scales', 'h-others', 'h-components', 'h-names'];

export type View = 'wall' | 'board' | 'corrections' | 'versions';
const NEW = '__new';

// Barre du haut, dans l'ordre du travail : s'inspirer, construire, voir, versionner.
export function TopNav({
  current,
  name,
  revision,
  multi,
  onOpen,
  view,
  onView,
  versions,
  onVersion,
  correctionsBadge,
  children,
}: {
  current: string;
  name: string;
  revision: number;
  multi: boolean;
  onOpen: (slug?: string) => void;
  view: View;
  onView: (view: View) => void;
  // Révisions des versions acceptées : une marche de « chaleur » chacune.
  versions: number[];
  onVersion: (revision: number) => void;
  // Écarts du projet, en badge sur l'onglet Corrections (onglet dédié, demande de Romain du 2026-11-26).
  correctionsBadge?: ReactNode;
  children: ReactNode;
}) {
  const { projects } = useProjects();
  const steps: [View, string][] = [
    ['wall', t('shell.step.wall')],
    ['board', 'Design system'],
    ['corrections', t('shell.step.corrections')],
    ['versions', 'Versions'],
  ];
  return (
    <header className="bar">
      <div className="brand">
        <button className="logo" onClick={() => multi && onOpen()} disabled={!multi} aria-label={t('shell.home')}>
          DS-Studio
        </button>
        {/* Sélecteur natif sous le nom : accessible, et le nom garde le style des titres. */}
        <label className={`project-pick ${multi ? '' : 'is-fixed'}`}>
          <span className="project">{name}</span>
          {multi && (
            <select
              aria-label={t('shell.project')}
              value={current}
              onChange={(e) => onOpen(e.target.value === NEW ? '' : e.target.value)}
            >
              {!projects?.some((p) => p.slug === current) && <option value={current}>{name}</option>}
              {projects?.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
              <option value={NEW}>{t('shell.newProjectOption')}</option>
            </select>
          )}
        </label>
        <span className="rev" title={t('shell.revSaved')}>r{revision}</span>
      </div>
      <nav className="steps" aria-label={t('shell.steps')}>
        <ol>
          {steps.map(([v, label]) => (
            <li key={v}>
              <button aria-current={view === v ? 'page' : undefined} onClick={() => onView(v)}>
                {label}
              </button>
              {v === 'corrections' && correctionsBadge}
            </li>
          ))}
        </ol>
        {versions.length > 0 && <Stairs versions={versions} onVersion={onVersion} />}
      </nav>
      <div className="actions">
        {children}
        <AppLinks />
      </div>
    </header>
  );
}

// Frise des versions (DA « Atelier 8-bit ») : une marche par version acceptée,
// gamme « chaleur », les six dernières ; une marche ouvre Comparer avec cette
// version en « Avant ».
function Stairs({ versions, onVersion }: { versions: number[]; onVersion: (revision: number) => void }) {
  const shown = [...versions].sort((a, b) => a - b).slice(-6);
  return (
    <div className="stairs" role="group" aria-label={tn('shell.stairs', versions.length)}>
      {shown.map((v, i) => (
        <button
          key={v}
          style={{ height: 6 + 4 * (i + 1), background: `var(--c-heat-${Math.min(5, i + 1)})` }}
          aria-label={t('shell.compareWith', { version: v })}
          title={`v${v}`}
          onClick={() => onVersion(v)}
        />
      ))}
      <small>v{shown[shown.length - 1]}</small>
    </div>
  );
}

// Sous-barre de la planche : sections numérotées, celle à l'écran surlignée.
export function SectionBar({
  folded,
  onJump,
  onFoldAll,
}: {
  folded: Set<string>;
  onJump: (id: string) => void;
  onFoldAll: (fold: boolean) => void;
}) {
  const [active, setActive] = useState<string>(sections[0][0]);
  useEffect(() => {
    let frame = 0;
    const on = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Dernière section dont le haut est passé sous la barre.
        const top = (document.querySelector('.top') as HTMLElement | null)?.offsetHeight ?? 0;
        let current: string = sections[0][0];
        for (const [id] of sections) {
          const el = document.getElementById(id);
          if (el && el.getBoundingClientRect().top <= top + 24) current = id;
        }
        setActive(current);
      });
    };
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', on);
    };
  }, []);
  const anyOpen = foldable.some((id) => !folded.has(id));
  return (
    <nav className="section-bar" aria-label={t('shell.sectionsNav')}>
      <ol>
        {sections.map(([id, label], i) => (
          <li key={id}>
            <button aria-current={active === id ? 'location' : undefined} onClick={() => onJump(id)}>
              {i < 5 && <span className="nav-num">0{i + 1}</span>}
              {sectionLabel(label)}
            </button>
          </li>
        ))}
      </ol>
      <button className="fold-all" onClick={() => onFoldAll(anyOpen)}>
        {anyOpen ? t('shell.foldAll') : t('shell.unfoldAll')}
      </button>
    </nav>
  );
}

// Création : `#/nouveau` (formulaire complet) ou `#/nouveau/depot` (depuis
// un dépôt GitHub, bouton GitHub de l'accueil).
const NEW_REPO_HASH = '#/nouveau/depot';
const creatingOf = (hash: string) => (hash === '#/nouveau' ? 'blank' : hash === NEW_REPO_HASH ? 'repo' : null);

export function Home({ onOpen, plugin }: { onOpen: (slug?: string) => void; plugin: string | null }) {
  const { projects, error } = useProjects();
  const account = useAccount();
  const github = useGithub();
  const [creating, setCreating] = useState(() => creatingOf(location.hash));
  // Pop-in d'accueil : rouverte par `#/bienvenue` (page Compte), ouverte d'office
  // au premier lancement, ou à l'étape GitHub par le bouton GitHub.
  const [welcome, setWelcome] = useState<Step | null>(() => (location.hash === WELCOME_HASH ? 'account' : null));
  useEffect(() => {
    const on = () => {
      setCreating(creatingOf(location.hash));
      if (location.hash === WELCOME_HASH) setWelcome('account');
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const status = account?.status;
  useEffect(() => {
    // Pas par-dessus un formulaire de création ouvert par lien.
    if (status === 'none' && !onboardingSeen() && !creatingOf(location.hash)) setWelcome((w) => w ?? 'account');
  }, [status]);
  const closeWelcome = () => {
    setWelcome(null);
    if (location.hash === WELCOME_HASH) location.replace('#/');
  };
  const linked = !!github?.pro && github.status === 'connected';
  // Le plus récemment modifié d'abord : c'est celui qu'on rouvre.
  const sorted = projects && [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <div className="home home--ocean">
      <Ocean />
      <div className="home-top">
        <AppLinks />
      </div>
      <header className="home-hero">
        <div>
          <p className="home-kicker">{t('shell.kicker')}</p>
          <h1>DS-Studio</h1>
          <p className="home-lead">{t('shell.lead')}</p>
        </div>
        {github && (
          <div className="home-github">
            <button
              className="github-btn"
              onClick={() => (linked ? (location.hash = NEW_REPO_HASH.slice(1)) : setWelcome('github'))}
            >
              <GithubMark size={18} />
              {linked ? t('shell.newFromRepo') : t('github.connect')}
              {!github.pro && <GlassBadge>Pro</GlassBadge>}
            </button>
            <p className={`home-github-state${linked ? ' is-on' : ''}`}>
              {linked ? (
                <>
                  {t('shell.connectedAs')} <strong className="mono">{github.login}</strong>
                </>
              ) : github.status === 'pending' ? (
                t('shell.githubPending')
              ) : (
                t('shell.githubOff')
              )}
            </p>
          </div>
        )}
      </header>
      <div className="home-section-head">
        <h2>{t('shell.projects')}</h2>
        {sorted && <span className="count">{sorted.length}</span>}
      </div>
      {error && <p className="message error" role="alert">{error}</p>}
      {!sorted && !error && <p className="home-loading">{t('shell.loadingProjects')}</p>}
      <ul className="project-grid" aria-label={t('shell.projects')}>
        {sorted?.map((p) => (
          <li key={p.slug}>
            <button className="project-card" onClick={() => onOpen(p.slug)}>
              <Cover cover={p.cover} />
              <span className="project-card__body">
                <strong>{p.name}</strong>
                <span className="mono">
                  r{p.revision}
                  {p.accepted !== null ? t('shell.acceptedVersion', { version: p.accepted }) : t('shell.noVersion')}
                </span>
                <small>
                  {p.updatedAt
                    ? t('shell.modified', { date: new Date(p.updatedAt).toLocaleDateString(locale()) })
                    : t('shell.neverModified')}
                </small>
                {p.versions > 0 && (
                  <span className="card-stairs" aria-hidden="true">
                    {Array.from({ length: Math.min(5, p.versions) }, (_, i) => (
                      <i key={i} style={{ height: 4 + 4 * (i + 1), background: `var(--c-heat-${i + 1})` }} />
                    ))}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
        <li>
          <button className="project-card new" onClick={() => onOpen('')}>
            <span className="cover cover--new" aria-hidden="true">
              +
            </span>
            <span className="project-card__body">
              <strong>{t('shell.newProject')}</strong>
              <small>{t('shell.newProjectHint')}</small>
            </span>
          </button>
        </li>
      </ul>
      {creating && <NewProject key={creating} fromRepo={creating === 'repo'} onCreated={onOpen} onCancel={() => onOpen()} />}
      {welcome && (
        <Onboarding
          start={welcome}
          plugin={plugin}
          onClose={closeWelcome}
          onProject={(slug) => {
            setWelcome(null);
            onOpen(slug);
          }}
        />
      )}
    </div>
  );
}

// Couverture : un échantillon du projet à ses propres couleurs et police.
function Cover({ cover }: { cover: ProjectSummary['cover'] }) {
  return (
    <span
      className="cover"
      aria-hidden="true"
      style={{
        background: cover.canvas ?? undefined,
        color: cover.text ?? undefined,
        fontFamily: cover.font ? `${cover.font}, system-ui, sans-serif` : undefined,
      }}
    >
      <span className="cover__sample">
        <span className="cover__aa">Aa</span>
        <span className="cover__card" style={{ background: cover.surface ?? undefined }}>
          <span className="cover__line" style={{ background: cover.text ?? undefined }} />
          <span className="cover__line short" style={{ background: cover.text ?? undefined }} />
          <span className="cover__button" style={{ background: cover.brand ?? undefined, color: cover.onBrand ?? undefined }}>
            {t('shell.coverButton')}
          </span>
        </span>
        {cover.accent && <span className="cover__dot" style={{ background: cover.accent }} />}
      </span>
      {cover.palette.length > 0 && (
        <span className="cover__palette">
          {cover.palette.map((c, i) => (
            <span key={i} style={{ background: c }} />
          ))}
        </span>
      )}
    </span>
  );
}

function NewProject({
  fromRepo = false,
  onCreated,
  onCancel,
}: {
  // Depuis le bouton GitHub de l'accueil : le dépôt d'abord, le nom en découle.
  fromRepo?: boolean;
  onCreated: (slug: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [doctrine, setDoctrine] = useState('');
  const [ideas, setIdeas] = useState('');
  const [figmaUrl, setFigmaUrl] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  // Plan GitHub, G3 : dépôts proposés seulement si GitHub est connecté (Pro).
  const [repos, setRepos] = useState<GithubRepo[]>([]);
  const [repo, setRepo] = useState('');
  const [subdir, setSubdir] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    getGithub()
      .then((g) => (g.pro && g.status === 'connected' ? githubAction('repos') : null))
      .then((r) => {
        if (live && r?.repos) {
          setRepos(r.repos);
          if (fromRepo && r.repos[0]) {
            setRepo(r.repos[0].fullName);
            setName((n) => n || (r.repos![0].fullName.split('/')[1] ?? ''));
          }
        }
      })
      .catch(() => {
        /* Facultatif : le formulaire reste sans dépôt. */
      });
    return () => {
      live = false;
    };
  }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError(t('shell.form.nameRequired'));
    const site = siteUrl.trim();
    if (site) {
      let parsed: URL | null = null;
      try {
        parsed = new URL(site);
      } catch {
        /* Message ci-dessous. */
      }
      // http accepté : styles lus quand même ; le serveur l'écarte du Site en
      // direct et le dit (`notice`, affiché à l'ouverture du projet).
      if (!parsed || !/^https?:$/.test(parsed.protocol))
        return setError(t('shell.form.siteInvalid'));
    }
    setBusy(true);
    setError('');
    try {
      const chosen = repos.find((r) => r.fullName === repo);
      const { slug, notice } = await createProject({
        name,
        doctrine,
        ideas,
        figmaUrl,
        siteUrl: site,
        ...(chosen ? { repo: chosen.fullName, base: chosen.defaultBranch, subdir: subdir.trim() } : {}),
      });
      // Projet neuf : il s'ouvre sur le Mur des DA, première étape du parcours ;
      // depuis un site (lot 5) ou un dépôt (G3), sur la planche avec la lecture
      // lancée (le dépôt prime : ses tokens sont déclarés, ceux du site devinés).
      rememberStart(slug, { repo: !!chosen, site, notice });
      onCreated(slug);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="new-project" onSubmit={submit} aria-label={t('shell.newProject')}>
      <h2>{fromRepo ? t('shell.newFromRepo') : t('shell.newProject')}</h2>
      <label>
        {t('shell.form.name')}
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('shell.form.namePlaceholder')} autoFocus />
      </label>
      <label>
        {t('shell.form.doctrine')}
        <textarea
          rows={4}
          value={doctrine}
          onChange={(e) => setDoctrine(e.target.value)}
          placeholder={t('shell.form.doctrinePlaceholder')}
        />
      </label>
      <label>
        {t('shell.form.ideas')}
        <textarea rows={3} value={ideas} onChange={(e) => setIdeas(e.target.value)} placeholder={t('shell.form.ideasPlaceholder')} />
      </label>
      <label>
        {t('shell.form.figma')}
        <input value={figmaUrl} onChange={(e) => setFigmaUrl(e.target.value)} placeholder="https://www.figma.com/design/…" />
      </label>
      <label>
        {t('shell.form.site')}
        <input value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder={t('shell.form.sitePlaceholder')} inputMode="url" />
      </label>
      <p className="hint">{t('shell.form.siteHint')}</p>
      {repos.length > 0 && (
        <>
          <label>
            {t('shell.form.repo')}
            <select value={repo} onChange={(e) => setRepo(e.target.value)}>
              <option value="">{t('shell.form.noRepo')}</option>
              {repos.map((r) => (
                <option key={r.fullName} value={r.fullName}>
                  {r.fullName}
                  {r.private ? t('github.private') : ''}
                </option>
              ))}
            </select>
          </label>
          {repo && (
            <label>
              {t('shell.form.subdir')}
              <input value={subdir} onChange={(e) => setSubdir(e.target.value)} placeholder="apps/web" />
            </label>
          )}
          <p className="hint">{t('shell.form.repoHint')}</p>
        </>
      )}
      <p className="hint">{t('shell.form.privacyHint')}</p>
      {error && <p className="add-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="primary" disabled={busy}>
          {t('shell.form.create')}
        </button>
      </div>
    </form>
  );
}
