/**
 * Chemin de base de l'instance — la brique qui permet à UNE image frontend de
 * servir plusieurs instances sous des sous-chemins distincts
 * (`https://domaine/client-a/`, `https://domaine/client-b/`, …).
 *
 * Source de vérité unique : l'attribut `href` du `<base>` de `index.html`,
 * réécrit au démarrage du conteneur par
 * `deploy/k3s/docker-entrypoint.d/40-annumica-base-path.sh` d'après la variable
 * d'environnement `ANNUMICA_BASE_PATH`.
 *
 * On lit `document.baseURI` plutôt que l'attribut brut : le navigateur l'a déjà
 * résolu en URL absolue, ce qui évite d'avoir à gérer à la main les formes
 * relatives et les slashs manquants.
 */

function readBasePath(): string {
  // `document` est absent en test unitaire hors jsdom et en rendu serveur.
  if (typeof document === 'undefined') return '/';

  try {
    const { pathname } = new URL(document.baseURI);
    return pathname.endsWith('/') ? pathname : `${pathname}/`;
  } catch {
    return '/';
  }
}

/**
 * Chemin de base, toujours terminé par un slash : `/` à la racine,
 * `/client-a/` sous un sous-chemin.
 */
export const basePath = readBasePath();

/**
 * `basename` attendu par React Router : SANS slash final, car le routeur
 * concatène ensuite des chemins qui commencent eux-mêmes par `/`. Laisser le
 * slash produirait `/client-a//admin`.
 *
 * À la racine, React Router veut `/` — d'où le cas particulier.
 */
export const routerBasename = basePath === '/' ? '/' : basePath.replace(/\/+$/, '');
