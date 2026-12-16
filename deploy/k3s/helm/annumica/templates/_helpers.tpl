{{/*
Helpers communs Annumica.
*/}}

{{/* Nom de release (tronqué à 63 car. pour respecter la limite DNS K8s). */}}
{{- define "annumica.fullname" -}}
{{- default .Chart.Name .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/* Labels communs apposés sur toutes les ressources. */}}
{{- define "annumica.labels" -}}
app.kubernetes.io/part-of: annumica
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end -}}

{{/*
Résolution de la référence d'image complète.
Usage : {{ include "annumica.image" (dict "root" . "svc" .Values.backend) }}
Ordre du tag : svc.image.tag → image.tag → Chart.appVersion
Préfixe registre : image.registry si défini, sinon rien (image locale).
*/}}
{{- define "annumica.image" -}}
{{- $reg := .root.Values.image.registry -}}
{{- $repo := .svc.image.repository -}}
{{- $tag := .svc.image.tag | default .root.Values.image.tag | default .root.Chart.AppVersion -}}
{{- if $reg -}}
{{ printf "%s/%s:%s" $reg $repo $tag }}
{{- else -}}
{{ printf "%s:%s" $repo $tag }}
{{- end -}}
{{- end -}}

{{/*
Chemin de base de l'instance, NORMALISÉ : slash de tête et de queue.
  ""  ou  "/"        -> "/"
  "client-a"         -> "/client-a/"
  "/client-a/"       -> "/client-a/"

Une seule source de vérité pour l'ingress, la variable ANNUMICA_BASE_PATH du
conteneur nginx et les sondes. Les faire diverger produirait un déploiement
qui démarre sans erreur mais renvoie 404 — d'où la normalisation centralisée.
*/}}
{{- define "annumica.basePath" -}}
{{- $p := .Values.instance.basePath | default "/" | trimAll "/" -}}
{{- if eq $p "" -}}
{{ "/" }}
{{- else -}}
{{ printf "/%s/" $p }}
{{- end -}}
{{- end -}}

{{/*
Le même, sans slash de queue — et donc CHAÎNE VIDE à la racine.
Utilisé là où un chemin « nu » est attendu (règle d'ingress Traefik).
*/}}
{{- define "annumica.basePathBare" -}}
{{- $p := include "annumica.basePath" . -}}
{{- if eq $p "/" -}}
{{ "" }}
{{- else -}}
{{ trimSuffix "/" $p }}
{{- end -}}
{{- end -}}

{{/* Nom du Secret backend (existant ou émis par le chart). */}}
{{- define "annumica.backendSecretName" -}}
{{- if .Values.existingSecret -}}
{{ .Values.existingSecret }}
{{- else -}}
annumica-backend-secrets
{{- end -}}
{{- end -}}
