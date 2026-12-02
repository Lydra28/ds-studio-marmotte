import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { RETENTION } from '../server/retention.js';

// Durées de conservation écrites en clair dans la politique de
// confidentialité, française (qui fait foi) et anglaise : RETENTION changé
// sans les deux pages doit casser ce test (AGENTS, « Conservation des données »).
const read = (p: string) => readFileSync(p, 'utf8').replace(/\s+/g, ' ');

test('Confidentialité : durées écrites = RETENTION (page française)', () => {
  const fr = read('site/src/pages/confidentialite.astro');
  assert.match(fr, new RegExp(`supprimé ${RETENTION.unverifiedDays} jours après sa création`));
  assert.match(fr, new RegExp(`pendant ${RETENTION.inactiveYears} ans : supprimé, après un mail d’avertissement ${RETENTION.warningDays} jours avant`));
  assert.match(fr, new RegExp(`supprimés ${RETENTION.emailTokenDays} jours après leur expiration`));
  assert.match(fr, new RegExp(`modèle : ${RETENTION.usageDetailMonths} mois`));
  assert.match(fr, new RegExp(`gardés ${RETENTION.ledgerYears} ans`));
});

test('Privacy Policy : durées écrites = RETENTION (page anglaise)', () => {
  const en = read('site/src/pages/en/privacy.astro');
  assert.match(en, new RegExp(`deleted ${RETENTION.unverifiedDays} days after its creation`));
  assert.match(en, new RegExp(`for ${RETENTION.inactiveYears} years: deleted, after a warning email ${RETENTION.warningDays} days before`));
  assert.match(en, new RegExp(`deleted ${RETENTION.emailTokenDays} days after they expire`));
  assert.match(en, new RegExp(`model: ${RETENTION.usageDetailMonths} months`));
  assert.match(en, new RegExp(`kept for ${RETENTION.ledgerYears} years`));
});
