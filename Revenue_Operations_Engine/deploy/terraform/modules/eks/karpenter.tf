# ===================================================================================================
# KARPENTER - node autoscaling
#   HPA / KEDA add pods  ->  pods are Pending  ->  Karpenter launches right-sized EC2 nodes in seconds
#   load drops           ->  Karpenter consolidates (bin-packs, removes empty/under-used nodes)
# Spot interruption notices arrive through an SQS queue (EventBridge rules created by the module), so
# Karpenter drains a spot node before AWS reclaims it.
# ===================================================================================================

module "karpenter" {
  source  = "terraform-aws-modules/eks/aws//modules/karpenter"
  version = "~> 21.30"

  cluster_name = module.eks.cluster_name

  # Controller permissions via Pod Identity on kube-system/karpenter.
  create_pod_identity_association = true
  namespace                       = "kube-system"
  service_account                 = "karpenter"

  # Node role name is referenced by the EC2NodeClass (charts/platform-config), so no random prefix.
  node_iam_role_use_name_prefix = false
  node_iam_role_name            = "${var.cluster_name}-karpenter-node"
  node_iam_role_additional_policies = {
    AmazonSSMManagedInstanceCore = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
  }

  tags = var.tags
}

# The chart is public on ECR Public; anonymous OCI pulls work, so no registry credentials are needed.
resource "helm_release" "karpenter" {
  name       = "karpenter"
  namespace  = "kube-system"
  repository = "oci://public.ecr.aws/karpenter"
  chart      = "karpenter"
  version    = var.chart_versions.karpenter

  values = [yamlencode({
    replicas = 2
    # Run only on the managed "system" nodes, never on nodes Karpenter itself manages.
    nodeSelector = { "karpenter.sh/controller" = "true" }
    dnsPolicy    = "Default"
    serviceAccount = {
      create = true
      name   = module.karpenter.service_account
    }
    settings = {
      clusterName       = module.eks.cluster_name
      clusterEndpoint   = module.eks.cluster_endpoint
      interruptionQueue = module.karpenter.queue_name
    }
    # Karpenter metrics (nodes launched, pending pods, interruptions) scraped by Prometheus.
    serviceMonitor = { enabled = true }
  })]

  # kube-prometheus-stack first: it installs the ServiceMonitor CRD.
  depends_on = [module.eks, module.karpenter, helm_release.kube_prometheus_stack]
}
