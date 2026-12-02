# Fiche Community du plugin DS-Studio

Textes et visuels à coller dans l'écran « Publier » de Figma (app desktop :
menu Figma → Plugins → Gérer les plugins → DS-Studio → Publier). Les deux
PNG de ce dossier sont générés par `node scripts/plugin-assets.mjs` depuis
le logo de l'app `desktop/icon.png` ; ne pas les retoucher à la main.

## Visuels

- Icône 128 × 128 : `icon-128.png` (logo requin marteau, fond transparent).
- Vignette 1920 × 1080 : `cover-1920x1080.png`.
- Captures (jusqu'à neuf, facultatives) : à prendre dans Figma une fois le
  plugin testé en vrai (connexion, transfert, remise à zéro).

## Textes

Nom : DS-Studio

Accroche (tagline) : Écrit la version acceptée de votre design system dans
Figma, et renvoie vos composants à l'atelier.

Description :

DS-Studio est un atelier de design system installé sur votre poste
(Windows, macOS, Linux), pour faire évoluer vos tokens avec un aperçu en
direct, des règles de correction et un historique de versions acceptées. Ce
plugin relie Figma à cet atelier, sur votre ordinateur seulement.

Ce que le plugin écrit dans votre fichier : les variables (collections
dédiées) et le composant Button de la dernière version acceptée, dans une
page qui lui est réservée. Il ne renomme rien et ne touche pas à ce qu'il
n'a pas créé.

Ce que le plugin lit, en lecture seule :
- les composants de toutes les pages du fichier, seulement au clic sur
  « Envoyer les composants » (400 au plus : nom, description, page,
  propriétés de variante, nom et type des autres
  propriétés, noms des variables liées), envoyés à l'atelier
  sur votre poste seulement ;
- la sélection courante, seulement si la case « Envoyer la sélection » est
  cochée au moment d'une question à l'assistant (décochée à chaque
  ouverture ; 60 calques au plus : nom et type des calques, tailles,
  espacements, rayon, couleurs, texte, police et style, composant principal
  des instances, variables liées, nom du fichier).

Remise à zéro : supprime uniquement ce que DS-Studio a écrit, après avoir
montré la liste et demandé une confirmation.

Réseau : le plugin ne parle qu'à l'application DS-Studio sur votre poste
(localhost). Tout reste sur le poste, sauf les questions à l'assistant
(facultatif, compte DS-Studio requis) : chaque question part avec les
8 derniers messages, le design system du projet ouvert dans DS-Studio
(nom, doctrine et idées du projet, tokens et modes, fiches de composants,
écarts aux règles) et, si la
case est cochée, le résumé de la sélection. Trajet : application DS-Studio
→ serveur DS-Studio (api.design-system-studio.fr) → OpenRouter → fournisseur
du modèle d'IA (DeepSeek). DS-Studio n'enregistre pas ce contenu,
seulement le coût, la date, le modèle et le nombre de jetons de chaque
appel (12 mois, puis un total mensuel) ; OpenRouter et le fournisseur du
modèle le traitent selon leurs propres règles, sans exigence de
non-conservation (ZDR) pour ce flux. La conversation reste dans la fenêtre
du plugin. Figma garde pour le plugin, sur le poste, l'adresse locale de
l'app, le code d'appairage et le projet choisi. Confidentialité :
https://design-system-studio.fr/confidentialite/

Il faut l'application DS-Studio installée et un code d'appairage affiché
par celle-ci.

Catégorie : Design tools.

Étiquette d'accès réseau attendue : « Restricted » (trois origines
`localhost`). Si l'écran affiche « Unknown », le manifeste est incomplet.

Contact de support : adresse à renseigner par Romain au moment de publier.
