// Bandeau de langue (version anglaise, option A validée par Romain le
// 2026-11-26) : sur une page française, un navigateur dont aucune langue
// n'est le français voit « This page is in French. View in English ».
// Jamais de redirection automatique (consigne de Google : les robots, en
// anglais, doivent voir les pages françaises). Bandeau caché sans script
// (attribut `hidden` de Base.astro) ; fermé, il ne revient plus.
const KEY = 'ds-lang-banner';
const banner = document.querySelector<HTMLElement>('[data-lang-banner]');

const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
const readsFrench = languages.some((l) => l?.toLowerCase().startsWith('fr'));

function wasClosed() {
  try {
    return localStorage.getItem(KEY) === 'closed';
  } catch {
    return false; // stockage bloqué : le bandeau revient à chaque page
  }
}

if (banner && !readsFrench && !wasClosed()) {
  banner.hidden = false;
  banner.querySelector('[data-lang-banner-close]')?.addEventListener('click', () => {
    banner.hidden = true;
    try {
      localStorage.setItem(KEY, 'closed');
    } catch {
      // Stockage bloqué : fermé pour cette page seulement.
    }
  });
}

// Changement de langue (bandeau, sélecteur) : la page équivalente garde la
// requête et l'ancre (code de liaison de l'app `/compte/app/?code=…`).
if (location.search || location.hash) {
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[data-keep-query]')) {
    const url = new URL(a.href);
    url.search = location.search;
    url.hash = location.hash;
    a.href = url.href;
  }
}
