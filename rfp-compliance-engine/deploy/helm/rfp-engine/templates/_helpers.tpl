{{- define "rfp.fullname" -}}
{{- .Release.Name | trunc 40 | trimSuffix "-" -}}
{{- end -}}

{{- define "rfp.labels" -}}
app.kubernetes.io/name: rfp-engine
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: rfp-engine
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end -}}

{{/* Usage: include "rfp.selectorLabels" (dict "ctx" $ "component" "api") */}}
{{- define "rfp.selectorLabels" -}}
app.kubernetes.io/name: rfp-engine
app.kubernetes.io/instance: {{ .ctx.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "rfp.backendImage" -}}
{{- required "image.registry is required" .Values.image.registry }}/{{ .Values.image.backendRepository }}:{{ required "image.tag is required" .Values.image.tag }}
{{- end -}}

{{- define "rfp.frontendImage" -}}
{{- required "image.registry is required" .Values.image.registry }}/{{ .Values.image.frontendRepository }}:{{ required "image.tag is required" .Values.image.tag }}
{{- end -}}

{{- define "rfp.secretName" -}}
{{ include "rfp.fullname" . }}-secrets
{{- end -}}

{{- define "rfp.podSecurityContext" -}}
runAsNonRoot: true
runAsUser: 1000
runAsGroup: 1000
fsGroup: 1000
seccompProfile:
  type: RuntimeDefault
{{- end -}}

{{- define "rfp.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: ["ALL"]
{{- end -}}

{{/* Config + secrets for every backend process. */}}
{{- define "rfp.backendEnvFrom" -}}
- configMapRef:
    name: {{ include "rfp.fullname" . }}-config
- secretRef:
    name: {{ include "rfp.secretName" . }}
{{- end -}}

{{/* Spread pods across availability zones and nodes so one AZ/node failure never takes a component down. */}}
{{- define "rfp.spread" -}}
topologySpreadConstraints:
  - maxSkew: 1
    topologyKey: topology.kubernetes.io/zone
    whenUnsatisfiable: ScheduleAnyway
    labelSelector:
      matchLabels:
        {{- include "rfp.selectorLabels" . | nindent 8 }}
  - maxSkew: 1
    topologyKey: kubernetes.io/hostname
    whenUnsatisfiable: ScheduleAnyway
    labelSelector:
      matchLabels:
        {{- include "rfp.selectorLabels" . | nindent 8 }}
{{- end -}}

{{- define "rfp.migrateInit" -}}
{{- if .Values.migrations.enabled }}
initContainers:
  - name: migrate
    image: {{ include "rfp.backendImage" . }}
    imagePullPolicy: {{ .Values.image.pullPolicy }}
    command: ["node", "--import", "tsx", "src/db/migrate.ts"]
    envFrom:
      {{- include "rfp.backendEnvFrom" . | nindent 6 }}
    securityContext:
      {{- include "rfp.containerSecurityContext" . | nindent 6 }}
    resources:
      requests: { cpu: 50m, memory: 128Mi }
      limits: { memory: 256Mi }
    volumeMounts:
      - { name: tmp, mountPath: /tmp }
{{- end }}
{{- end -}}
