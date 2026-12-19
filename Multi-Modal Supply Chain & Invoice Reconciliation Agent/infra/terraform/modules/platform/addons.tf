# Cluster add-ons, pinned to exact chart versions. Upgrade deliberately (staging first).

resource "helm_release" "aws_load_balancer_controller" {
  name       = "aws-load-balancer-controller"
  namespace  = "kube-system"
  repository = "https://aws.github.io/eks-charts"
  chart      = "aws-load-balancer-controller"
  version    = "3.8.0"

  values = [yamlencode({
    clusterName    = module.eks.cluster_name
    region         = var.region
    vpcId          = module.vpc.vpc_id
    replicaCount   = 2
    serviceAccount = { create = true, name = "aws-load-balancer-controller" }
    # We only use TargetGroupBindings (the ALB is Terraform-managed); don't mutate other Services.
    enableServiceMutatorWebhook = false
  })]

  depends_on = [module.eks, module.lb_controller_pod_identity]
}

resource "helm_release" "metrics_server" {
  name       = "metrics-server"
  namespace  = "kube-system"
  repository = "https://kubernetes-sigs.github.io/metrics-server/"
  chart      = "metrics-server"
  version    = "3.14.0"
  values     = [yamlencode({ replicas = 2, podDisruptionBudget = { enabled = true, minAvailable = 1 } })]
  depends_on = [module.eks]
}

# Adds/removes EC2 nodes when pods can't be scheduled / nodes sit idle.
resource "helm_release" "cluster_autoscaler" {
  name       = "cluster-autoscaler"
  namespace  = "kube-system"
  repository = "https://kubernetes.github.io/autoscaler"
  chart      = "cluster-autoscaler"
  version    = "9.59.0" # app 1.35: keep the autoscaler minor equal to the Kubernetes minor

  values = [yamlencode({
    cloudProvider = "aws"
    awsRegion     = var.region
    autoDiscovery = { clusterName = module.eks.cluster_name }
    rbac          = { serviceAccount = { create = true, name = "cluster-autoscaler" } }
    extraArgs = {
      "balance-similar-node-groups"      = true
      "skip-nodes-with-system-pods"      = false
      "scale-down-unneeded-time"         = "10m"
      "scale-down-utilization-threshold" = "0.5"
      "expander"                         = "least-waste"
    }
  })]

  depends_on = [module.eks, module.cluster_autoscaler_pod_identity]
}

# Event-driven autoscaling (workers scale on queue depth).
resource "helm_release" "keda" {
  name             = "keda"
  namespace        = "keda"
  create_namespace = true
  repository       = "https://kedacore.github.io/charts"
  chart            = "keda"
  version          = "2.21.2"
  depends_on       = [module.eks]
}

# Syncs AWS Secrets Manager -> Kubernetes Secrets.
resource "helm_release" "external_secrets" {
  name             = "external-secrets"
  namespace        = "external-secrets"
  create_namespace = true
  repository       = "https://charts.external-secrets.io"
  chart            = "external-secrets"
  version          = "2.15.0"
  values = [yamlencode({
    installCRDs    = true
    serviceAccount = { create = true, name = "external-secrets" }
  })]
  depends_on = [module.eks, module.external_secrets_pod_identity]
}

# ------------------------------------------------------------------ Prometheus + Grafana + Alertmanager
resource "random_password" "grafana_admin" {
  length  = 24
  special = false
}

resource "aws_secretsmanager_secret" "grafana_admin" {
  name                    = "${var.name}/grafana-admin"
  recovery_window_in_days = 7
  tags                    = local.tags
}

resource "aws_secretsmanager_secret_version" "grafana_admin" {
  secret_id     = aws_secretsmanager_secret.grafana_admin.id
  secret_string = jsonencode({ username = "admin", password = random_password.grafana_admin.result })
}

locals {
  slack_alerts = var.alertmanager_slack_webhook_url != ""
  alertmanager_config = {
    route = {
      receiver        = local.slack_alerts ? "slack" : "null"
      group_by        = ["alertname", "namespace"]
      group_wait      = "30s"
      group_interval  = "5m"
      repeat_interval = "4h"
      routes          = [{ receiver = "null", matchers = ["alertname = \"Watchdog\""] }]
    }
    receivers = concat(
      [{ name = "null" }],
      local.slack_alerts ? [{
        name = "slack"
        slack_configs = [{
          api_url       = var.alertmanager_slack_webhook_url
          send_resolved = true
          title         = "[{{ .Status | toUpper }}] {{ .CommonLabels.alertname }} (${var.environment})"
          text          = "{{ range .Alerts }}*{{ .Annotations.summary }}*\n{{ .Annotations.description }}\n{{ end }}"
        }]
      }] : []
    )
  }
}

resource "helm_release" "kube_prometheus_stack" {
  name             = "kube-prometheus-stack"
  namespace        = "monitoring"
  create_namespace = true
  repository       = "https://prometheus-community.github.io/helm-charts"
  chart            = "kube-prometheus-stack"
  version          = "96.3.0"
  timeout          = 900

  values = [yamlencode({
    prometheus = {
      prometheusSpec = {
        retention = var.prometheus_retention
        # Pick up ServiceMonitors / PrometheusRules from every namespace (incl. the app chart's).
        serviceMonitorSelectorNilUsesHelmValues = false
        podMonitorSelectorNilUsesHelmValues     = false
        ruleSelectorNilUsesHelmValues           = false
        resources                               = { requests = { cpu = "500m", memory = "2Gi" }, limits = { memory = "4Gi" } }
        storageSpec = {
          volumeClaimTemplate = {
            spec = {
              storageClassName = "gp3"
              accessModes      = ["ReadWriteOnce"]
              resources        = { requests = { storage = "100Gi" } }
            }
          }
        }
      }
    }
    alertmanager = {
      config = local.alertmanager_config
      alertmanagerSpec = {
        storage = {
          volumeClaimTemplate = {
            spec = {
              storageClassName = "gp3"
              accessModes      = ["ReadWriteOnce"]
              resources        = { requests = { storage = "10Gi" } }
            }
          }
        }
      }
    }
    grafana = {
      adminPassword = random_password.grafana_admin.result
      persistence   = { enabled = true, storageClassName = "gp3", size = "10Gi" }
      sidecar = {
        dashboards = { enabled = true, label = "grafana_dashboard", labelValue = "1", searchNamespace = "ALL" }
      }
    }
  })]

  depends_on = [module.eks, kubernetes_storage_class_v1.gp3]
}
