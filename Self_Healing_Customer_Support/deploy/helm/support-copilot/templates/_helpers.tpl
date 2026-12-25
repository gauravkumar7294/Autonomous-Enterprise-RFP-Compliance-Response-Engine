{{- define "sc.fullname" -}}
{{- .Release.Name | trunc 40 | trimSuffix "-" -}}
{{- end -}}

{{- define "sc.labels" -}}
app.kubernetes.io/name: support-copilot
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: support-copilot
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end -}}

{{/* Usage: include "sc.selectorLabels" (dict "ctx" $ "component" "api") */}}
{{- define "sc.selectorLabels" -}}
app.kubernetes.io/name: support-copilot
app.kubernetes.io/instance: {{ .ctx.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "sc.backendImage" -}}
{{- required "image.registry is required" .Values.image.registry }}/{{ .Values.image.backendRepository }}:{{ required "image.tag is required" .Values.image.tag }}
{{- end -}}

{{- define "sc.frontendImage" -}}
{{- required "image.registry is required" .Values.image.registry }}/{{ .Values.image.frontendRepository }}:{{ required "image.tag is required" .Values.image.tag }}
{{- end -}}

{{- define "sc.secretName" -}}
{{ include "sc.fullname" . }}-secrets
{{- end -}}

{{- define "sc.apiUrl" -}}
http://{{ include "sc.fullname" . }}-api:{{ .Values.api.port }}
{{- end -}}

{{- define "sc.mockUrl" -}}
http://{{ include "sc.fullname" . }}-mock:{{ .Values.api.port }}
{{- end -}}

{{- define "sc.podSecurityContext" -}}
runAsNonRoot: true
runAsUser: 1000
runAsGroup: 1000
fsGroup: 1000
seccompProfile:
  type: RuntimeDefault
{{- end -}}

{{- define "sc.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: ["ALL"]
{{- end -}}

{{/* Config + secrets for every backend process. */}}
{{- define "sc.backendEnvFrom" -}}
- configMapRef:
    name: {{ include "sc.fullname" . }}-config
- secretRef:
    name: {{ include "sc.secretName" . }}
{{- end -}}

{{/* Spread pods across availability zones and nodes so one AZ/node failure never takes a component down. */}}
{{- define "sc.spread" -}}
topologySpreadConstraints:
  - maxSkew: 1
    topologyKey: topology.kubernetes.io/zone
    whenUnsatisfiable: ScheduleAnyway
    labelSelector:
      matchLabels:
        {{- include "sc.selectorLabels" . | nindent 8 }}
  - maxSkew: 1
    topologyKey: kubernetes.io/hostname
    whenUnsatisfiable: ScheduleAnyway
    labelSelector:
      matchLabels:
        {{- include "sc.selectorLabels" . | nindent 8 }}
{{- end -}}

{{- define "sc.migrateInit" -}}
{{- if .Values.migrations.enabled }}
initContainers:
  - name: migrate
    image: {{ include "sc.backendImage" . }}
    imagePullPolicy: {{ .Values.image.pullPolicy }}
    command: ["node", "--import", "tsx", "src/db/migrate.ts"]
    envFrom:
      {{- include "sc.backendEnvFrom" . | nindent 6 }}
    securityContext:
      {{- include "sc.containerSecurityContext" . | nindent 6 }}
    resources:
      requests: { cpu: 50m, memory: 128Mi }
      limits: { memory: 256Mi }
    volumeMounts:
      - { name: tmp, mountPath: /tmp }
{{- end }}
{{- end -}}

{{- define "sc.scheduling" -}}
{{- with .Values.nodeSelector }}
nodeSelector: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations: {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}
