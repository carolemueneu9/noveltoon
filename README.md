# NOVELTOON

NOVELTOON est une application web personnelle qui prépare l'adaptation d'un roman en storyboard de webtoon/manhwa.

## Lancer l'application

Le projet est un site statique. Pour le publier gratuitement avec GitHub Pages :

1. Ouvre **Settings** dans le dépôt GitHub.
2. Va dans **Pages**.
3. Dans **Build and deployment**, sélectionne **Deploy from a branch**.
4. Choisis la branche `main` et le dossier `/(root)`, puis **Save**.
5. Attends la publication. L'adresse sera normalement `https://carolemueneu9.github.io/noveltoon/`.

## Fonctionnalités actuelles

- Import local de fichiers TXT, EPUB et PDF contenant du texte sélectionnable.
- Extraction du texte dans le navigateur.
- Repérage heuristique des chapitres, noms propres récurrents et passages entre guillemets.
- Proposition d'un découpage en scènes et de cases descriptives provisoires.
- Bibliothèque locale, sauvegarde dans IndexedDB et export d'un projet en JSON.
- Interface responsive, utilisable sur iPad.

## Confidentialité

Les romans importés et les projets sont conservés dans le stockage du navigateur sur l'appareil. Ils ne sont pas ajoutés au dépôt GitHub et ne sont pas transmis à un serveur par cette application. Évite toutefois d'effacer les données du site ou de changer de navigateur avant d'avoir exporté une sauvegarde JSON.

Le dépôt est public pour permettre l'hébergement gratuit. Seul le code de l'application s'y trouve : n'y ajoute aucun manuscrit privé.

## Limites honnêtes de cette première version

Cette version est un **outil d'import et de pré-storyboard**, pas encore un générateur IA complet. L'analyse des noms et le découpage en scènes reposent sur des règles simples ; ils peuvent se tromper et doivent être relus. Elle ne génère pas encore d'illustrations, de personnages cohérents ou de planches finales. Les PDF scannés sans couche texte ne sont pas encore pris en charge (pas d'OCR intégré).

Aucune clé API ni aucun abonnement n'est requis pour les fonctions présentes. Les bibliothèques PDF/EPUB sont chargées depuis des CDN publics et nécessitent une connexion Internet lors de leur chargement.

## Fichiers

- `index.html` : structure de l'application.
- `styles.css` : interface et mise en page responsive.
- `app.js` : import, analyse heuristique, stockage local et export.
