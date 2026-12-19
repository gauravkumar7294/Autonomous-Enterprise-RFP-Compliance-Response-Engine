{{- define "recon.fullname" -}}
{{- .Release.Name | trunc 40 | trimSuffix "-" -}}
{{- end -}}

{{- define "recon.labels" -}}
app.kubernetes.io/name: recon
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: recon
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end -}}

{{/* Usage: include "recon.selectorLabels" (dict "ctx" $ "component" "api") */}}
{{- define "recon.selectorLabels" -}}
app.kubernetes.io/name: recon
app.kubernetes.io/instance: {{ .ctx.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "recon.backendImage" -}}
{{- required "image.registry is required" .Values.image.registry }}/{{ .Values.image.backendRepository }}:{{ required "image.tag is required" .Values.image.tag }}
{{- end -}}

{{- define "recon.frontendImage" -}}
{{- required "image.registry is required" .Values.image.registry }}/{{ .Values.image.frontendRepository }}:{{ required "image.tag is required" .Values.image.tag }}
{{- end -}}

{{- define "recon.secretName" -}}
{{ include "recon.fullname" . }}-secrets
{{- end -}}

{{- define "recon.podSecurityContext" -}}
runAsNonRoot: true
runAsUser: 1000
runAsGroup: 1000
fsGroup: 1000
seccompProfile:
  type: RuntimeDefault
{{- end -}}

{{- define "recon.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: ["ALL"]
{{- end -}}

{{/* Config + secrets for every backend process. */}}
{{- define "recon.backendEnvFrom" -}}
- configMapRef:
    name: {{ include "recon.fullname" . }}-config
- secretRef:
    name: {{ include "recon.secretName" . }}
{{- end -}}

{{/* Spread pods across availability zones and nodes so one AZ/node failure never takes a component down. */}}
{{- define "recon.spread" -}}
topologySpreadConstraints:
  - maxSkew: 1
    topologyKey: topology.kubernetes.io/zone
    whenUnsatisfiable: ScheduleAnyway
    labelSelector:
      matchLabels:
        {{- include "recon.selectorLabels" . | nindent 8 }}
  - maxSkew: 1
    topologyKey: kubernetes.io/hostname
    whenUnsatisfiable: ScheduleAnyway
    labelSelector:
      matchLabels:
        {{- include "recon.selectorLabels" . | nindent 8 }}
{{- end -}}

{{- define "recon.migrateInit" -}}
{{- if .Values.migrations.enabled }}
initContainers:
  - name: migrate
    image: {{ include "recon.backendImage" . }}
    imagePullPolicy: {{ .Values.image.pullPolicy }}
    command: ["node", "--import", "tsx", "src/db/migrate.ts"]
    envFrom:
      {{- include "recon.backendEnvFrom" . | nindent 6 }}
    securityContext:
      {{- include "recon.containerSecurityContext" . | nindent 6 }}
    resources:
      requests: { cpu: 50m, memory: 128Mi }
      limits: { memory: 256Mi }
    volumeMounts:
      - { name: tmp, mountPath: /tmp }
{{- end }}
{{- end -}}
