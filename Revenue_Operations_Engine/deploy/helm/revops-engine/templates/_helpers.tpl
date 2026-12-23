{{- define "revops.fullname" -}}
{{- .Release.Name | trunc 40 | trimSuffix "-" -}}
{{- end -}}

{{- define "revops.labels" -}}
app.kubernetes.io/name: revops-engine
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: revops-engine
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version | replace "+" "_" }}
{{- end -}}

{{/* Usage: include "revops.selectorLabels" (dict "ctx" $ "component" "api") */}}
{{- define "revops.selectorLabels" -}}
app.kubernetes.io/name: revops-engine
app.kubernetes.io/instance: {{ .ctx.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{/* Pod template labels: common labels + component. */}}
{{- define "revops.podLabels" -}}
{{ include "revops.labels" .ctx }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "revops.tag" -}}
{{- .Values.image.tag | default .Chart.AppVersion -}}
{{- end -}}

{{/* <registry>/revops-engine-api:<tag>  (no registry = local image, e.g. kind) */}}
{{- define "revops.apiImage" -}}
{{- if .Values.image.registry -}}{{ .Values.image.registry | trimSuffix "/" }}/{{- end -}}
{{ .Values.image.apiRepository }}:{{ include "revops.tag" . }}
{{- end -}}

{{- define "revops.webImage" -}}
{{- if .Values.image.registry -}}{{ .Values.image.registry | trimSuffix "/" }}/{{- end -}}
{{ .Values.image.webRepository }}:{{ include "revops.tag" . }}
{{- end -}}

{{- define "revops.n8nImage" -}}
{{ .Values.n8n.image.repository }}:{{ .Values.n8n.image.tag }}
{{- end -}}

{{- define "revops.secretName" -}}
{{- required "secrets.existingSecret is required" .Values.secrets.existingSecret -}}
{{- end -}}

{{- define "revops.cnpg" -}}
{{- eq .Values.database.mode "cloudnative-pg" -}}
{{- end -}}

{{- define "revops.pgCluster" -}}
{{ include "revops.fullname" . }}-pg
{{- end -}}

{{- define "revops.redisHost" -}}
{{- if .Values.redis.enabled -}}{{ include "revops.fullname" . }}-redis{{- else -}}{{ required "redis.external.host is required when redis.enabled=false" .Values.redis.external.host }}{{- end -}}
{{- end -}}

{{- define "revops.redisPort" -}}
{{- if .Values.redis.enabled -}}6379{{- else -}}{{ .Values.redis.external.port }}{{- end -}}
{{- end -}}

{{- define "revops.podSecurityContext" -}}
runAsNonRoot: true
runAsUser: 1000
runAsGroup: 1000
fsGroup: 1000
seccompProfile:
  type: RuntimeDefault
{{- end -}}

{{- define "revops.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: ["ALL"]
{{- end -}}

{{/* Spread pods across zones and nodes. Usage: include "revops.spread" (dict "ctx" $ "component" "api") */}}
{{- define "revops.spread" -}}
{{- if .ctx.Values.topologySpread.enabled }}
topologySpreadConstraints:
  - maxSkew: 1
    topologyKey: topology.kubernetes.io/zone
    whenUnsatisfiable: {{ .ctx.Values.topologySpread.whenUnsatisfiable }}
    labelSelector:
      matchLabels:
        {{- include "revops.selectorLabels" . | nindent 8 }}
  - maxSkew: 1
    topologyKey: kubernetes.io/hostname
    whenUnsatisfiable: ScheduleAnyway
    labelSelector:
      matchLabels:
        {{- include "revops.selectorLabels" . | nindent 8 }}
{{- end }}
{{- end -}}

{{/* nodeSelector / tolerations / pull secrets shared by every pod. */}}
{{- define "revops.scheduling" -}}
{{- with .Values.nodeSelector }}
nodeSelector: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.image.pullSecrets }}
imagePullSecrets: {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{/*
Database env for the API + migration Job.
external      : DATABASE_URL / DATABASE_READ_URL come from the secret (envFrom).
cloudnative-pg: built from the CNPG app secret. DATABASE_URL -> rw pooler, DATABASE_READ_URL -> ro pooler.
Pass (dict "ctx" $ "direct" true) to bypass the pooler (migration Job talks to <cluster>-rw).
*/}}
{{- define "revops.databaseEnv" -}}
{{- $ctx := .ctx }}
{{- if eq (include "revops.cnpg" $ctx) "true" }}
{{- $cluster := include "revops.pgCluster" $ctx }}
- name: PGUSER
  valueFrom: { secretKeyRef: { name: {{ $cluster }}-app, key: username } }
- name: PGPASSWORD
  valueFrom: { secretKeyRef: { name: {{ $cluster }}-app, key: password } }
{{- if .direct }}
- name: DATABASE_URL
  value: "postgres://$(PGUSER):$(PGPASSWORD)@{{ $cluster }}-rw:5432/{{ $ctx.Values.database.name }}"
{{- else }}
- name: DATABASE_URL
  value: "postgres://$(PGUSER):$(PGPASSWORD)@{{ $cluster }}-pooler-rw:5432/{{ $ctx.Values.database.name }}"
- name: DATABASE_READ_URL
  value: "postgres://$(PGUSER):$(PGPASSWORD)@{{ $cluster }}-pooler-ro:5432/{{ $ctx.Values.database.name }}"
{{- end }}
{{- end }}
{{- end -}}

{{/* Env shared by every n8n process (main, webhook, worker, import Job). */}}
{{- define "revops.n8nEnv" -}}
{{- $fullname := include "revops.fullname" . }}
{{- $secret := include "revops.secretName" . }}
- { name: DB_TYPE, value: postgresdb }
- { name: DB_POSTGRESDB_DATABASE, value: {{ .Values.database.n8nDatabase | quote }} }
- { name: DB_POSTGRESDB_PORT, value: "5432" }
{{- if eq (include "revops.cnpg" .) "true" }}
{{- $cluster := include "revops.pgCluster" . }}
# n8n connects straight to the primary (few connections; it relies on session features).
- { name: DB_POSTGRESDB_HOST, value: {{ $cluster }}-rw }
- name: DB_POSTGRESDB_USER
  valueFrom: { secretKeyRef: { name: {{ $cluster }}-app, key: username } }
- name: DB_POSTGRESDB_PASSWORD
  valueFrom: { secretKeyRef: { name: {{ $cluster }}-app, key: password } }
{{- else }}
- name: DB_POSTGRESDB_HOST
  valueFrom: { secretKeyRef: { name: {{ $secret }}, key: N8N_DB_HOST } }
- name: DB_POSTGRESDB_USER
  valueFrom: { secretKeyRef: { name: {{ $secret }}, key: N8N_DB_USER } }
- name: DB_POSTGRESDB_PASSWORD
  valueFrom: { secretKeyRef: { name: {{ $secret }}, key: N8N_DB_PASSWORD } }
{{- if .Values.database.external.n8nSsl }}
- { name: DB_POSTGRESDB_SSL_ENABLED, value: "true" }
# RDS CA is not in n8n's trust store; traffic is still encrypted inside the VPC.
- { name: DB_POSTGRESDB_SSL_REJECT_UNAUTHORIZED, value: "false" }
{{- end }}
{{- end }}
- name: N8N_ENCRYPTION_KEY
  valueFrom: { secretKeyRef: { name: {{ $secret }}, key: N8N_ENCRYPTION_KEY } }
- { name: EXECUTIONS_MODE, value: queue }
- { name: QUEUE_BULL_REDIS_HOST, value: {{ include "revops.redisHost" . | quote }} }
- { name: QUEUE_BULL_REDIS_PORT, value: {{ include "revops.redisPort" . | quote }} }
{{- if and (not .Values.redis.enabled) .Values.redis.external.tls }}
- { name: QUEUE_BULL_REDIS_TLS, value: "true" }
{{- end }}
{{- if and (not .Values.redis.enabled) .Values.redis.external.passwordKey }}
- name: QUEUE_BULL_REDIS_PASSWORD
  valueFrom: { secretKeyRef: { name: {{ $secret }}, key: {{ .Values.redis.external.passwordKey }} } }
{{- end }}
- { name: QUEUE_HEALTH_CHECK_ACTIVE, value: "true" }
- { name: OFFLOAD_MANUAL_EXECUTIONS_TO_WORKERS, value: "true" }
- { name: N8N_METRICS, value: "true" }
- { name: N8N_METRICS_INCLUDE_QUEUE_METRICS, value: "true" }
- { name: N8N_DIAGNOSTICS_ENABLED, value: "false" }
- { name: N8N_PROXY_HOPS, value: "1" }
- { name: GENERIC_TIMEZONE, value: {{ .Values.n8n.timezone | quote }} }
- { name: WEBHOOK_URL, value: {{ .Values.n8nPublicUrl | quote }} }
- { name: N8N_INTERNAL_URL, value: "http://{{ $fullname }}-n8n:{{ .Values.n8n.port }}" }
# The workflows read these with $env.
- { name: N8N_BLOCK_ENV_ACCESS_IN_NODE, value: "false" }
- { name: REVOPS_API_URL, value: "http://{{ $fullname }}-api:{{ .Values.api.port }}" }
- name: REVOPS_API_KEY
  valueFrom: { secretKeyRef: { name: {{ $secret }}, key: INTERNAL_API_KEY } }
{{- range $k, $v := .Values.n8n.extraEnv }}
- { name: {{ $k }}, value: {{ $v | toString | quote }} }
{{- end }}
{{- end -}}

{{- define "revops.n8nVolumeMounts" -}}
- { name: n8n-home, mountPath: /home/node/.n8n }
- { name: tmp, mountPath: /tmp }
{{- end -}}

{{- define "revops.n8nVolumes" -}}
- { name: n8n-home, emptyDir: { sizeLimit: 1Gi } }
- { name: tmp, emptyDir: { sizeLimit: 1Gi } }
{{- end -}}
