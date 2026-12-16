#!/usr/bin/env python3
"""
Rend `realm-export.json` pour un déploiement donné : hôte public et
sous-chemin d'instance.

Le realm versionné ne contient que des URI `localhost` — il vise le poste de
développement. Une instance servie sous `https://serveur/vauban/` a besoin
d'URI de redirection différentes, sinon Keycloak refuse le retour avec
« Invalid parameter: redirect_uri ».

Ce script RE-RÉND le fichier de référence au lieu d'en dupliquer une copie :
un second export figé divergerait du premier dès le prochain changement de
mapper ou de groupe.

    python3 auth/keycloak/render-realm.py \\
        --host https://serveur --base-path /vauban \\
        -o /tmp/realm-vauban.json

Puis, dans Keycloak : Realm settings → Action → Partial import, ou
`kcadm.sh create realms -f /tmp/realm-vauban.json`.

Seules ces cinq valeurs changent, toutes sur le client `annumica-frontend` :
`rootUrl`, `baseUrl`, `redirectUris`, `webOrigins` et l'attribut
`post.logout.redirect.uris`. Les mappers, groupes et scopes sont laissés
strictement intacts — ce sont eux le contrat avec le code applicatif.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

FRONTEND_CLIENT = "annumica-frontend"


def normalise_base_path(raw: str) -> str:
    """`vauban`, `/vauban`, `/vauban/` → `/vauban/` ; `/` et `` → `/`."""
    stripped = raw.strip().strip("/")
    return "/" if not stripped else f"/{stripped}/"


def normalise_host(raw: str) -> str:
    """Garde schéma + autorité, rejette tout chemin : `https://s/x` → erreur."""
    parts = urlsplit(raw.strip())
    if not parts.scheme or not parts.netloc:
        raise SystemExit(
            f"--host doit être une origine complète (ex. https://serveur), reçu : {raw!r}"
        )
    if parts.path not in ("", "/"):
        raise SystemExit(
            f"--host ne doit pas contenir de chemin : {raw!r}. "
            f"Le sous-chemin se passe par --base-path."
        )
    return f"{parts.scheme}://{parts.netloc}"


def main() -> int:
    here = Path(__file__).resolve().parent
    ap = argparse.ArgumentParser(
        description="Rend le realm Annumica pour un hôte et un sous-chemin donnés."
    )
    ap.add_argument("--host", required=True, help="Origine publique, ex. https://serveur")
    ap.add_argument(
        "--base-path",
        default="/",
        help="Sous-chemin d'instance, ex. /vauban (défaut : /)",
    )
    ap.add_argument("--realm", help="Renomme le realm (défaut : inchangé)")
    ap.add_argument(
        "--source",
        type=Path,
        default=here / "realm-export.json",
        help="Export de référence à rendre",
    )
    ap.add_argument("-o", "--output", type=Path, help="Fichier de sortie (défaut : stdout)")
    args = ap.parse_args()

    origin = normalise_host(args.host)
    base = normalise_base_path(args.base_path)
    prefix = f"{origin}{base}"  # ex. https://serveur/vauban/

    realm = json.loads(args.source.read_text(encoding="utf-8"))
    if args.realm:
        realm["realm"] = args.realm

    for client in realm.get("clients", []):
        if client.get("clientId") != FRONTEND_CLIENT:
            continue

        # `*` couvre la route de callback comme les routes profondes.
        client["redirectUris"] = [f"{prefix}*"]
        # Origine SANS le sous-chemin : CORS raisonne en origines, pas en chemins.
        client["webOrigins"] = [origin]
        client["rootUrl"] = prefix.rstrip("/")
        client["baseUrl"] = "/"

        attrs = client.setdefault("attributes", {})
        attrs["post.logout.redirect.uris"] = f"{prefix}*"
        # PKCE : jamais dérivé de l'hôte, mais on refuse de rendre un realm
        # qui l'aurait perdu — la SPA l'exige.
        attrs.setdefault("pkce.code.challenge.method", "S256")
        break
    else:
        raise SystemExit(f"Client {FRONTEND_CLIENT} introuvable dans {args.source}")

    rendered = json.dumps(realm, indent=2, ensure_ascii=False) + "\n"
    if args.output:
        args.output.write_text(rendered, encoding="utf-8")
        print(f"[ok] {args.output}", file=sys.stderr)
        print(f"     realm            : {realm.get('realm')}", file=sys.stderr)
        print(f"     redirectUris     : {prefix}*", file=sys.stderr)
        print(f"     webOrigins       : {origin}", file=sys.stderr)
        print(f"     post logout      : {prefix}*", file=sys.stderr)
    else:
        sys.stdout.write(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
