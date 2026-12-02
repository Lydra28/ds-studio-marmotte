import { createRoot } from 'react-dom/client';
import App from './App.js';
import { PreviewPage } from './DesignSystem.js';
import { guardDrafts } from './draft-guard.js';
import './styles.css';
import './pixel.css';
import { isLang, setLang } from '../shared/i18n.js';
// Langue de l'interface lue avant le premier rendu (aucun texte dans une
// mauvaise langue) ; serveur muet : français, comme avant.
const lang = await fetch('/api/lang', { signal: AbortSignal.timeout(3000) })
  .then((r) => r.json() as Promise<{ lang?: unknown }>)
  .then((r) => r.lang)
  .catch(() => 'fr');
if (isLang(lang)) setLang(lang);
document.documentElement.lang = isLang(lang) ? lang : 'fr';
const preview = new URLSearchParams(location.search).get('preview') === '1';
if (preview) document.body.classList.add('preview-body');
// Fenêtre de l'atelier seulement : les cadres de preview partagent le stockage.
else guardDrafts();
createRoot(document.getElementById('root')!).render(
  preview ? <PreviewPage /> : <App />,
);
