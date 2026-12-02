-- Version anglaise (lot 3, plan du 2026-11-26) : langue du compte, pour ses
-- mails et la page de paiement. Comptes existants : français. Posée à
-- l'inscription, puis suivie par l'en-tête `X-DS-Lang` de l'app et du site.
ALTER TABLE accounts ADD COLUMN lang text NOT NULL DEFAULT 'fr' CHECK (lang IN ('fr', 'en'));

INSERT INTO app_meta (key, value) VALUES ('schema', '9')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
