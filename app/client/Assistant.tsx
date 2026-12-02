import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Change } from '../shared/model.js';
import { ApiError, askAssistant, getAssistant, resetAssistant, type AssistantMessage, type AssistantState } from './api.js';
import { Mascot } from './Mascot.js';
import { t, type AppKey } from '../shared/i18n.js';

const describe = (c: Change) =>
  'op' in c
    ? c.op === 'add'
      ? `+ ${c.key}`
      : c.op === 'remove'
        ? `− ${c.key}`
        : t('assistant.componentChange', { mark: c.component ? '✎' : '−', name: c.name })
    : `${c.key}@${c.mode} → ${c.value}`;

// Markdown minimal des réponses (gras, code, listes), rendu en éléments React :
// jamais de HTML venu du modèle.
function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
      <code key={i}>{part.slice(1, -1)}</code>
    ) : (
      part
    ),
  );
}
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n{2,}/).map((block, i) => {
        const lines = block.split('\n');
        const item = /^\s*(?:[-*•]|\d+[.)])\s+/;
        if (lines.every((l) => item.test(l)))
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(item, ''))}</li>
              ))}
            </ul>
          );
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <span key={j}>
                {j > 0 && <br />}
                {inline(l.replace(/^#+\s+/, ''))}
              </span>
            ))}
          </p>
        );
      })}
    </>
  );
}

// Clés lues au rendu (langue posée après les imports).
const starters: AppKey[] = ['assistant.starter.semantic', 'assistant.starter.priority', 'assistant.starter.variants'];

// Panneau de l'assistant : questions libres, propositions mises en brouillon
// sur demande. Rien n'est enregistré sans le diff.
export default function AssistantPanel({
  color,
  onDraft,
  onClose,
}: {
  color: string;
  onDraft: (changes: Change[]) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<AssistantState>();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [drafted, setDrafted] = useState<Set<string>>(new Set());
  // Lecture de la conversation en échec : « Effacer » reste le seul recours.
  const [unreadable, setUnreadable] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    getAssistant()
      .then(setState)
      .catch((e) => {
        setError(e.message);
        // Seulement le fichier illisible (code de `Assistant.history`) : une
        // coupure de réseau ne doit pas offrir d'effacer une conversation saine.
        setUnreadable(e instanceof ApiError && e.code === 'conversation-unreadable');
      });
  }, []);
  // Défilement du seul journal (scrollIntoView faisait aussi sauter la page) :
  // le début de la dernière bulle en haut, pour lire une longue réponse d'abord.
  useEffect(() => {
    const el = log.current;
    const last = el?.querySelector<HTMLElement>('.bubble:last-of-type');
    if (!el || !last) return;
    el.scrollTop += last.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
  }, [state?.messages.length, busy]);

  const send = async (message: string) => {
    if (!message.trim() || busy) return;
    setBusy(true);
    setError('');
    setText('');
    const pending: AssistantMessage = { role: 'user', content: message, date: new Date().toISOString() };
    setState((s) => s && { ...s, messages: [...s.messages, pending] });
    try {
      const { messages } = await askAssistant(message);
      setState((s) => s && { ...s, messages: [...s.messages.slice(0, -1), ...messages] });
    } catch (e) {
      setError((e as Error).message);
      setState((s) => s && { ...s, messages: s.messages.slice(0, -1) });
      setText(message);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(text);
  };
  return (
    <aside className="assistant" aria-label={t('assistant.label')}>
      <header className="assistant-head">
        <Mascot color={color} mood={busy ? 'thinking' : 'idle'} />
        <div>
          <strong>Lenny</strong>
        </div>
        <div className="assistant-tools">
          <button
            // Conversation illisible (lecture en échec) : effacer reste possible, puis on relit.
            onClick={() =>
              resetAssistant()
                .then(getAssistant)
                .then((s) => {
                  setState(s);
                  setError('');
                  setUnreadable(false);
                })
                .catch((e) => setError(e.message))
            }
            disabled={busy || (state ? !state.messages.length : !unreadable)}
            title={t('assistant.newConversation')}
          >
            {t('assistant.clear')}
          </button>
          <button onClick={onClose} aria-label={t('assistant.close')}>
            ×
          </button>
        </div>
      </header>
      <div className="assistant-log" ref={log} aria-live="polite">
        {state && !state.enabled && (
          <p className="assistant-off">
            {state.reason === 'offline' ? (
              <>{t('assistant.offline')}</>
            ) : (
              <>
                {t('assistant.signin.before')} <a href="#/reglages">{t('settings.title')}</a>
                {t('assistant.signin.after')}
              </>
            )}
          </p>
        )}
        {state?.enabled && !state.messages.length && (
          <div className="starters">
            <p>{t('assistant.intro')}</p>
            {starters.map((s) => (
              <button key={s} onClick={() => void send(t(s))}>
                {t(s)}
              </button>
            ))}
          </div>
        )}
        {state?.messages.map((m, i) => (
          <div key={m.date + i} className={`bubble bubble--${m.role}`}>
            {m.content && (m.role === 'assistant' ? <Rich text={m.content} /> : <p>{m.content}</p>)}
            {m.proposal && (
              <div className="proposal">
                <p>{m.proposal.reason}</p>
                <ul className="mono">
                  {m.proposal.changes.map((c, j) => (
                    <li key={j}>{describe(c)}</li>
                  ))}
                </ul>
                <button
                  className="primary"
                  disabled={drafted.has(m.date)}
                  onClick={() => {
                    onDraft(m.proposal!.changes);
                    setDrafted((d) => new Set(d).add(m.date));
                  }}
                >
                  {drafted.has(m.date) ? t('assistant.inDraft') : t('assistant.toDraft')}
                </button>
              </div>
            )}
          </div>
        ))}
        {busy && <div className="bubble bubble--assistant bubble--pending">{t('assistant.thinking')}</div>}
      </div>
      {error && (
        <p className="add-error assistant-error" role="alert">
          {error}
        </p>
      )}
      <form className="assistant-input" onSubmit={submit}>
        <textarea
          aria-label={t('assistant.message')}
          rows={3}
          value={text}
          disabled={!state?.enabled}
          placeholder={t('assistant.placeholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
        />
        <button type="submit" className="primary" disabled={!state?.enabled || busy || !text.trim()}>
          {t('assistant.send')}
        </button>
      </form>
    </aside>
  );
}
