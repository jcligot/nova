/* eslint-disable */
/**
 * Annumica — runtime configuration (LAN dev, Keycloak sur 192.168.1.176).
 *
 * Ce fichier est servi statiquement par Vite (en dev) et par nginx (en
 * prod). Il est chargé AVANT le bundle React via `<script src="./config.js">`
 * dans index.html. Pas de rebuild nécessaire pour changer ces valeurs.
 *
 * Strict contract validé par src/auth/runtime-config.ts.
 *
 * ---------------------------------------------------------------------------
 * MULTI-INSTANCE PAR SOUS-CHEMIN
 *
 * `ANNUMICA_BASE` ci-dessous est déduit du `<base href>` de index.html, que
 * l'entrypoint du conteneur réécrit d'après ANNUMICA_BASE_PATH. Les trois
 * valeurs qui dépendent du sous-chemin (les deux URI de redirection OIDC et
 * `apiBaseUrl`) en découlent automatiquement.
 *
 * Conséquence : pour déployer une instance sous /client-a/, il suffit de
 * poser ANNUMICA_BASE_PATH=/client-a/ sur le conteneur. Ce fichier n'a PAS à
 * être modifié — seules restent à ajuster les valeurs propres à l'IdP.
 *
 * Le `<base>` est déclaré avant ce script dans index.html, il est donc déjà
 * présent dans le DOM au moment où cette ligne s'exécute.
 * ---------------------------------------------------------------------------
 */
var ANNUMICA_BASE = (function () {
  try {
    var p = new URL(document.baseURI).pathname;
    return p.charAt(p.length - 1) === '/' ? p : p + '/';
  } catch (e) {
    return '/';
  }
})();

window.__ANNUMICA_CONFIG__ = {
  oidcAuthority: 'http://192.168.1.176:9080/realms/annumica',
  oidcClientId: 'annumica-frontend',
  oidcRedirectUri: window.location.origin + ANNUMICA_BASE,
  oidcPostLogoutUri: window.location.origin + ANNUMICA_BASE,
  oidcScopes: 'openid profile email groups',
  apiBaseUrl: ANNUMICA_BASE + 'api',
  claimRoles: 'groups',
};
