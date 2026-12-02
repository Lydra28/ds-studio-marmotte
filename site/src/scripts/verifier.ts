// Confirmation de l'adresse (components/pages/Verify.astro) : le jeton du
// lien du mail est lu dans l'adresse puis retiré de l'historique. Textes
// dans la langue de la page ; erreurs de l'API affichées telles quelles
// (déjà dans la langue demandée par `X-DS-Lang`).
import { docLang, t } from '../lib/i18n.ts';

const root = document.querySelector<HTMLElement>('[data-verify]');
if (root) {
  const lang = docLang();
  const message = root.querySelector<HTMLElement>('[data-message]')!;
  const token = new URLSearchParams(location.search).get('token') ?? '';
  history.replaceState(null, '', location.pathname);
  const done = (text: string, kind: 'ok' | 'error') => {
    message.textContent = text;
    message.className = `message ${kind}`;
    root.querySelector<HTMLElement>('[data-next]')!.hidden = false;
  };
  if (!token) done(t(lang, 'site.verify.incomplete'), 'error');
  else
    fetch(`${root.dataset.verify}/v1/auth/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ds-lang': lang },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
        if (res.ok) done(data.message ?? t(lang, 'site.verify.ok'), 'ok');
        else done(data.error ?? t(lang, 'site.verify.refused', { status: res.status }), 'error');
      })
      .catch(() => done(t(lang, 'site.verify.unreachable'), 'error'));
}
