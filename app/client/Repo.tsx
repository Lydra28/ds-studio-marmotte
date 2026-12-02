import { useEffect, useState, type FormEvent } from 'react';
import type { Change, TokenSet } from '../shared/model.js';
import type { Config } from '../shared/project.js';
import type { RepoReport } from '../shared/repo-propose.js';
import {
  attachRepo,
  getGithub,
  getRepoPlan,
  githubAction,
  previewRepoAgent,
  readProjectRepo,
  sendRepoAgent,
  type AgentPreview,
  type GithubRepo,
  type RepoPlanSummary,
  type RepoResult,
} from './api.js';
import { locale, t, tn } from '../shared/i18n.js';

// Panneau « Dépôt » (plan GitHub, G3) : dépôt GitHub lu sur le poste, tokens
// repris, valeurs en dur rattachées à un token (plan gardé pour la PR de G5).
// Rien n'est écrit dans le projet : « Mettre en brouillon » rejoint la boucle
// habituelle (écarts, diff, validation). Rien n'est écrit dans le dépôt.
type Phase =
  | { status: 'idle' }
  | { status: 'loading'; what: string }
  | { status: 'error'; message: string }
  | { status: 'form'; repos: GithubRepo[] | null; reason: string | null }
  | { status: 'done'; result: RepoResult }
  | { status: 'plan'; plan: RepoPlanSummary | null }
  // G6 : écran de consentement, puis réponse de l'agent.
  | { status: 'consent'; preview: AgentPreview; sending: boolean }
  | { status: 'agent'; reason: string; changes: Change[]; dropped: number };

const label = (c: Change) =>
  !('op' in c) ? `${c.key} (${c.mode}) → ${c.value}` : c.op === 'add' ? `+ ${c.key}` : c.op === 'remove' ? `− ${c.key}` : c.name;
const gap = (kind: 'color' | 'px', g: number) => (kind === 'px' ? `${g} px` : `ΔE ${Math.round(g * 1000) / 10}`);

// Changement déjà dans le brouillon (relecture faite avant de valider) :
// le remettre serait refusé en bloc (« Token déjà existant »).
export function inDraft(draft: TokenSet, c: Change) {
  if (!('op' in c)) return draft.tokens[c.key]?.$values[c.mode] === c.value;
  if (c.op === 'remove') return !draft.tokens[c.key];
  if (c.op === 'add') {
    // Type et valeurs par mode, sans dépendre de l'ordre des clés.
    const t = draft.tokens[c.key];
    const values = (v: Record<string, unknown>) => JSON.stringify(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)));
    return !!t && t.$type === c.token.$type && t.$collection === c.token.$collection && values(t.$values) === values(c.token.$values);
  }
  return false;
}

export default function RepoPanel({
  config,
  draft,
  start,
  onConfig,
  onDraft,
  onSemantic,
  onClose,
}: {
  config: Config;
  // Jeu du brouillon (enregistré + brouillon) : ce qui y est déjà n'est pas reproposé.
  draft: TokenSet;
  // `create` : projet tout juste créé depuis un dépôt, lecture lancée tout de suite.
  start: 'create' | 'open';
  onConfig: (config: Config) => void;
  onDraft: (changes: Change[], from?: string) => void;
  // Second brouillon : couleurs à plat → primitives de palette + tokens sémantiques.
  onSemantic: () => void;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ status: 'idle' });
  const attached = config.github?.source === 'repo' ? config.github : null;

  const read = (mode: 'create' | 'attach') => {
    const repo = config.github?.repo;
    setPhase({ status: 'loading', what: repo ? t('repo.loading.readRepo', { repo }) : t('repo.loading.readThis') });
    readProjectRepo(mode).then(
      (result) => setPhase({ status: 'done', result }),
      (e: Error) => setPhase({ status: 'error', message: e.message }),
    );
  };
  const openForm = async () => {
    setPhase({ status: 'loading', what: t('repo.loading.repos') });
    try {
      const status = await getGithub();
      if (!status.pro) return setPhase({ status: 'form', repos: null, reason: t('repo.proOnly') });
      if (status.status !== 'connected') return setPhase({ status: 'form', repos: null, reason: t('repo.connectFirst') });
      const { repos } = await githubAction('repos');
      setPhase({ status: 'form', repos: repos ?? [], reason: null });
    } catch (e) {
      setPhase({ status: 'error', message: (e as Error).message });
    }
  };
  const askAgent = () => {
    setPhase({ status: 'loading', what: t('repo.loading.agent') });
    previewRepoAgent().then(
      (preview) => setPhase({ status: 'consent', preview, sending: false }),
      (e: Error) => setPhase({ status: 'error', message: e.message }),
    );
  };
  const sendAgent = (preview: AgentPreview) => {
    setPhase({ status: 'consent', preview, sending: true });
    sendRepoAgent(preview.nonce).then(
      (r) => setPhase({ status: 'agent', ...r }),
      // Un aperçu ne sert qu'une fois : un nouvel essai repasse par le consentement.
      (e: Error) => setPhase({ status: 'error', message: t('repo.agentRetry', { message: e.message }) }),
    );
  };
  const backToPlan = () =>
    getRepoPlan().then(
      (plan) => setPhase({ status: 'plan', plan }),
      (e: Error) => setPhase({ status: 'error', message: e.message }),
    );
  useEffect(() => {
    if (start === 'create' && attached) return read('create');
    if (!attached) {
      void openForm();
      return;
    }
    getRepoPlan().then(
      (plan) => setPhase({ status: 'plan', plan }),
      (e: Error) => setPhase({ status: 'error', message: e.message }),
    );
    // Lancé une fois à l'ouverture du panneau.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="extract repo" aria-label={t('repo.region')}>
      <div className="extract-head">
        <div>
          <h2>{attached ? t('repo.title.attached', { repo: attached.repo }) : t('repo.title.attach')}</h2>
          <p className="hint">{t('repo.hint')}</p>
        </div>
        <button onClick={onClose} aria-label={t('repo.closeLabel')}>
          {t('repo.close')}
        </button>
      </div>
      {phase.status === 'loading' && (
        <p className="extract-wait" role="status">
          {phase.what}
        </p>
      )}
      {phase.status === 'error' && (
        <div className="extract-error">
          <p role="alert">{phase.message}</p>
          <button onClick={() => (attached ? read('attach') : void openForm())}>{t('common.retry')}</button>
        </div>
      )}
      {phase.status === 'form' && (
        <AttachForm
          repos={phase.repos}
          reason={phase.reason}
          current={config.github?.repo ?? ''}
          onSubmit={(repo, base, subdir) => {
            setPhase({ status: 'loading', what: t('repo.loading.readRepo', { repo }) });
            attachRepo(repo, base, subdir).then(
              (result) => {
                onConfig(result.config);
                setPhase({ status: 'done', result });
              },
              (e: Error) => setPhase({ status: 'error', message: e.message }),
            );
          }}
        />
      )}
      {phase.status === 'plan' && (
        <>
          {phase.plan ? (
            <>
              <p className="hint">
                {t('repo.plan.lastRead', { date: new Date(phase.plan.date).toLocaleString(locale()) })} <code>{phase.plan.ref}</code>
                {phase.plan.commit && (
                  <>
                    , commit <code>{phase.plan.commit.slice(0, 7)}</code>
                  </>
                )}
                {phase.plan.subdir && (
                  <>
                    {t('repo.folder')} <code>{phase.plan.subdir}/</code>
                  </>
                )}
                .
              </p>
              <Summary report={phase.plan.report} tokens={phase.plan.tokenCount} />
              {phase.plan.files.length > 0 && (
                <details className="extract-changes">
                  <summary>{t('repo.plan.files', { n: phase.plan.files.length })}</summary>
                  <ul aria-label={t('repo.plan.filesLabel')}>
                    {phase.plan.files.map((f) => (
                      <li key={f.file}>
                        <code>{f.file}</code> · {f.count}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          ) : (
            <p className="hint">{t('repo.plan.notRead')}</p>
          )}
          <p className="hint">
            {t('repo.plan.semantic.before')} <code>{t('repo.plan.semantic.example')}</code>
            {t('repo.plan.semantic.after')}
          </p>
          <div className="form-actions">
            <button onClick={() => void openForm()}>{t('repo.changeRepo')}</button>
            <button onClick={onSemantic}>{t('repo.proposeSemantic')}</button>
            {(phase.plan?.report.hardcoded.unmapped ?? 0) > 0 && <button onClick={askAgent}>{t('repo.askAgent')}</button>}
            <button className="primary" onClick={() => read('attach')}>
              {t('repo.reread')}
            </button>
          </div>
        </>
      )}
      {phase.status === 'done' && <Result result={phase.result} draft={draft} onDraft={onDraft} />}
      {phase.status === 'consent' && (
        <Consent preview={phase.preview} sending={phase.sending} onSend={() => sendAgent(phase.preview)} onCancel={() => void backToPlan()} />
      )}
      {phase.status === 'agent' && (
        <div className="repo-agent" aria-label={t('repo.agent.region')}>
          <p>{phase.reason}</p>
          {phase.dropped > 0 && <p className="hint">{tn('repo.agent.dropped', phase.dropped)}</p>}
          {phase.changes.length > 0 ? (
            <>
              <ul className="repo-files">
                {phase.changes.map((c, i) => (
                  <li key={i}>{label(c)}</li>
                ))}
              </ul>
              <p className="hint">{t('repo.agent.after')}</p>
            </>
          ) : (
            <p className="hint">{t('repo.agent.none')}</p>
          )}
          <div className="form-actions">
            <button onClick={() => void backToPlan()}>{t('repo.back')}</button>
            <button className="primary" disabled={phase.changes.length === 0} onClick={() => onDraft(phase.changes, t('repo.draftFrom'))}>
              {t('repo.toDraft')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function AttachForm({
  repos,
  reason,
  current,
  onSubmit,
}: {
  repos: GithubRepo[] | null;
  reason: string | null;
  current: string;
  onSubmit: (repo: string, base: string, subdir: string) => void;
}) {
  const [repo, setRepo] = useState(current && repos?.some((r) => r.fullName === current) ? current : (repos?.[0]?.fullName ?? ''));
  const [subdir, setSubdir] = useState('');
  if (reason) return <p className="hint">{reason}</p>;
  if (!repos?.length)
    return (
      <p className="hint">{t('repo.form.none')}</p>
    );
  const chosen = repos.find((r) => r.fullName === repo);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (chosen) onSubmit(chosen.fullName, chosen.defaultBranch, subdir.trim());
  };
  return (
    <form className="repo-form" onSubmit={submit} aria-label={t('repo.form.label')}>
      <label>
        {t('repo.form.repo')}
        <select value={repo} onChange={(e) => setRepo(e.target.value)}>
          {repos.map((r) => (
            <option key={r.fullName} value={r.fullName}>
              {r.fullName}
              {r.private ? t('repo.form.private') : ''}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('repo.form.subdir')}
        <input value={subdir} onChange={(e) => setSubdir(e.target.value)} placeholder="apps/web" />
      </label>
      <p className="hint">
        {t('repo.form.branch')} <code>{chosen?.defaultBranch ?? 'main'}</code>
        {t('repo.form.branchAfter')}
      </p>
      <div className="form-actions">
        <button type="submit" className="primary">
          {t('repo.form.submit')}
        </button>
      </div>
    </form>
  );
}

function Summary({ report, tokens }: { report: RepoReport; tokens?: number }) {
  const d = report.declared;
  const h = report.hardcoded;
  return (
    <>
      <dl className="repo-summary">
        <dt>{t('repo.sum.files')}</dt>
        <dd>{report.files}</dd>
        <dt>{t('repo.sum.reading')}</dt>
        <dd>{report.strategy === 'explicit' ? t('repo.sum.explicit') : t('repo.sum.inventory')}</dd>
        <dt>{t('repo.sum.tokens')}</dt>
        <dd>
          {t('repo.sum.declared', {
            found: d.found,
            kept: d.kept,
            plan: tokens !== undefined ? t('repo.sum.inPlan', { n: tokens }) : '',
            matched: d.matched,
            added: d.added,
            removed: d.removed ? t('repo.sum.removedTemplate', { n: d.removed }) : '',
          })}
        </dd>
        <dt>{t('repo.sum.hard')}</dt>
        <dd>{t('repo.sum.hardDetail', { total: h.total, mapped: h.mapped, exact: h.exact, unmapped: h.unmapped })}</dd>
        {report.classes > 0 && (
          <>
            <dt>{t('repo.sum.classes')}</dt>
            <dd>{t('repo.sum.classesDetail', { n: report.classes })}</dd>
          </>
        )}
      </dl>
      {report.gaps.length > 0 && (
        <details className="extract-changes" open>
          <summary>{t('repo.gaps.title')}</summary>
          <ul aria-label={t('repo.gaps.label')}>
            {report.gaps.map((g, i) => (
              <li key={i}>
                <code>{g.value}</code> → <code>{g.token}</code> ({gap(/^#/.test(g.value) ? 'color' : 'px', g.gap)}) ·{' '}
                <small>
                  {g.file}:{g.line}
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
      {report.unmapped.length > 0 && (
        <details className="extract-changes">
          <summary>{t('repo.unmapped.title')}</summary>
          <ul aria-label={t('repo.unmapped.label')}>
            {report.unmapped.map((u) => (
              <li key={u.value}>
                <code>{u.value}</code> × {u.count}
              </li>
            ))}
          </ul>
        </details>
      )}
      {report.differing.length > 0 && (
        <details className="extract-changes">
          <summary>{tn('repo.differing.title', report.differing.length)}</summary>
          <ul aria-label={t('repo.differing.label')}>
            {report.differing.map((x) => (
              <li key={x.key}>
                <code>{x.key}</code>
                {t('repo.differing.project')} <code>{x.project}</code>
                {t('repo.differing.repo')} <code>{x.repo}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      {report.conflicts.length > 0 && (
        <details className="extract-changes">
          <summary>{tn('repo.conflicts.title', report.conflicts.length)}</summary>
          <ul>
            {report.conflicts.map((c) => (
              <li key={c.name}>
                <code>{c.name}</code>
                {t('repo.colon')}
                {c.values.join(' · ')}
              </li>
            ))}
          </ul>
        </details>
      )}
      {(report.composite?.length ?? 0) > 0 && (
        <details className="extract-changes" open>
          <summary>{tn('repo.composite.title', report.composite!.length)}</summary>
          <ul aria-label={t('repo.composite.label')}>
            {report.composite!.map((c) => (
              <li key={c.name}>
                {c.kind === 'gradient' && !/url\(|var\(/i.test(c.value) && (
                  <span className="repo-swatch" style={{ background: c.value }} aria-hidden="true" />
                )}
                <code>{c.name}</code>
                {t('repo.colon')}
                {c.kind === 'gradient' ? t('repo.composite.gradient') : t('repo.composite.shadow')},{' '}
                {tn('repo.composite.bound', c.colors, { bound: c.bound })}
                {c.colors > c.bound && t('repo.composite.rest')}
              </li>
            ))}
          </ul>
        </details>
      )}
      {report.rejected.length > 0 && (
        <details className="extract-changes">
          <summary>{tn('repo.rejected.title', report.rejected.length)}</summary>
          <ul>
            {report.rejected.map((r) => (
              <li key={r.name}>
                <code>{r.name}</code>
                {t('repo.colon')}
                {r.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
      <ul className="extract-notes">
        {report.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </>
  );
}

// Écran de consentement (G6) : ce qui part, d'où, par où ; confirmé à chaque fois.
function Consent({ preview, sending, onSend, onCancel }: { preview: AgentPreview; sending: boolean; onSend: () => void; onCancel: () => void }) {
  return (
    <div className="repo-consent" role="group" aria-label={t('repo.consent.label')}>
      <h3>{t('repo.consent.title')}</h3>
      <p>
        {t('repo.consent.body.before', {
          values: tn('repo.consent.values', preview.values.length),
          lines: tn('repo.consent.lines', preview.lines),
          files: tn('repo.consent.files', preview.files.length),
        })}{' '}
        <code>.env</code>
        {t('repo.consent.body.after')}
      </p>
      <ul className="repo-files">
        {preview.files.map((f) => (
          <li key={f.file}>
            <code>{f.file}</code> · {tn('repo.consent.lines', f.lines)}
          </li>
        ))}
      </ul>
      <details>
        <summary>{t('repo.consent.show')}</summary>
        <ul className="repo-excerpts">
          {preview.excerpts.map((x) => (
            <li key={`${x.file}:${x.line}`}>
              <code>
                {x.file}:{x.line}
              </code>
              {x.selector && <> · {x.selector}</>}
              <pre>{x.text}</pre>
            </li>
          ))}
        </ul>
      </details>
      <p className="hint">{t('repo.consent.route')}</p>
      <div className="form-actions">
        <button onClick={onCancel} disabled={sending}>
          {t('common.cancel')}
        </button>
        <button className="primary" onClick={onSend} disabled={sending}>
          {sending ? t('repo.consent.sending') : tn('repo.consent.send', preview.lines)}
        </button>
      </div>
    </div>
  );
}

function Result({ result, draft, onDraft }: { result: RepoResult; draft: TokenSet; onDraft: (changes: Change[]) => void }) {
  const { changes, rejected, report, source } = result;
  // Relecture avant validation : seuls les changements absents du brouillon restent à reprendre.
  const pending = changes.filter((c) => !inDraft(draft, c));
  return (
    <>
      <p className="hint">
        {t('repo.result.branch')} <code>{source.ref}</code>
        {source.commit && (
          <>
            , commit <code>{source.commit.slice(0, 7)}</code>
          </>
        )}
        {source.subdir && (
          <>
            {t('repo.folder')} <code>{source.subdir}/</code>
          </>
        )}
        {source.tailwind ? ` · Tailwind ${source.tailwind}` : ''}
        {source.truncated ? t('repo.result.truncated') : ''}.
      </p>
      <Summary report={report} />
      <details className="extract-changes">
        <summary>{tn('repo.result.changes', changes.length)}</summary>
        <ul aria-label={t('repo.result.changesLabel')}>
          {changes.map((c, i) => (
            <li key={i}>
              <code>{label(c)}</code>
            </li>
          ))}
        </ul>
      </details>
      {rejected.length > 0 && (
        <details className="extract-changes">
          <summary>{tn('repo.result.rejected', rejected.length)}</summary>
          <ul>
            {rejected.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </details>
      )}
      {changes.length > 0 && pending.length === 0 && (
        <p className="hint">{t('repo.result.allInDraft')}</p>
      )}
      <div className="form-actions">
        <button className="primary" disabled={pending.length === 0} onClick={() => onDraft(pending)}>
          {pending.length ? t('repo.toDraft') : t('repo.result.nothing')}
        </button>
      </div>
    </>
  );
}
