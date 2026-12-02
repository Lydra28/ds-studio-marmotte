// Messages quand un service manque. L'assistant et le Mur dépendent du compte
// (account.ts) ; la PR GitHub, de la connexion GitHub de l'app (plan GitHub,
// G5 : plus de jeton dans un `.env`).
import { t } from '../shared/i18n.js';

export const githubOff = () => t('server.hints.githubOff');
