# ===================================================================================================
# EKS - control plane, managed SYSTEM node group, EKS add-ons, access entries, pod identities.
#
# Capacity model:
#   - "system" managed node group (on-demand, small, fixed-ish): cluster add-ons, Karpenter itself,
#     Prometheus. Labelled karpenter.sh/controller=true so Karpenter never runs on nodes it manages.
#   - Karpenter (karpenter.tf) launches WORKER nodes on demand (spot + on-demand) for the app pods
#     that the HPAs / KEDA scale out, and consolidates them away when load drops.
#
# No static AWS keys anywhere: every controller that calls AWS uses EKS Pod Identity.
# ===================================================================================================

module "eks" {
  source  = "terraform-aws-modules/eks/aws"
  version = "~> 21.30"

  name               = var.cluster_name
  kubernetes_version = var.kubernetes_version

  endpoint_public_access       = true
  endpoint_public_access_cidrs = var.endpoint_public_access_cidrs
  endpoint_private_access      = true

  # Admins are listed explicitly (incl. the CI Terraform role) so access doesn't depend on who ran
  # the first apply.
  enable_cluster_creator_admin_permissions = false
  enabled_log_types                        = ["api", "audit", "authenticator"]
  cloudwatch_log_group_retention_in_days   = var.log_retention_days

  vpc_id     = var.vpc_id
  subnet_ids = var.private_subnet_ids

  addons = {
    coredns    = {}
    kube-proxy = {}
    vpc-cni = {
      before_compute = true
      # Enforce Kubernetes NetworkPolicies (the Helm chart ships them).
      configuration_values = jsonencode({ enableNetworkPolicy = "true" })
    }
    eks-pod-identity-agent = { before_compute = true }
    aws-ebs-csi-driver = {
      pod_identity_association = [{
        role_arn        = module.ebs_csi_pod_identity.iam_role_arn
        service_account = "ebs-csi-controller-sa"
      }]
    }
  }

  eks_managed_node_groups = {
    system = {
      ami_type       = "AL2023_x86_64_STANDARD"
      instance_types = var.system_node_instance_types
      capacity_type  = "ON_DEMAND"
      min_size       = var.system_node_min_size
      max_size       = var.system_node_max_size
      desired_size   = var.system_node_desired_size

      block_device_mappings = {
        xvda = {
          device_name = "/dev/xvda"
          ebs = {
            volume_size           = 50
            volume_type           = "gp3"
            encrypted             = true
            delete_on_termination = true
          }
        }
      }

      labels = {
        "node-role"               = "system"
        "karpenter.sh/controller" = "true"
      }
    }
  }

  # Karpenter-launched nodes reuse the node security group, found by this tag.
  node_security_group_tags = {
    "karpenter.sh/discovery" = var.cluster_name
  }

  access_entries = merge(
    # Human / break-glass administrators.
    { for i, arn in var.cluster_admin_arns : "admin-${i}" => {
      principal_arn = arn
      policy_associations = {
        admin = {
          policy_arn   = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy"
          access_scope = { type = "cluster" }
        }
      }
    } },
    # revops-github-terraform: installs the Helm add-ons below, so it must be cluster admin.
    var.terraform_role_arn == "" ? {} : {
      github_terraform = {
        principal_arn = var.terraform_role_arn
        policy_associations = {
          admin = {
            policy_arn   = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy"
            access_scope = { type = "cluster" }
          }
        }
      }
    },
    # revops-github-deploy-<env>: Kubernetes group "revops-deployers", bound (charts/platform-config)
    # to a Role with full rights INSIDE the app namespace only. Read-only view elsewhere so that
    # `helm`/`kubectl rollout status` can discover API resources.
    var.deploy_role_arn == "" ? {} : {
      github_deploy = {
        principal_arn     = var.deploy_role_arn
        kubernetes_groups = ["revops-deployers"]
        policy_associations = {
          view = {
            policy_arn = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSViewPolicy"
            access_scope = {
              type       = "namespace"
              namespaces = [var.app_namespace]
            }
          }
        }
      }
    },
  )

  tags = var.tags
}

# ===================================================================================================
# Pod identities
# ===================================================================================================
module "ebs_csi_pod_identity" {
  source  = "terraform-aws-modules/eks-pod-identity/aws"
  version = "~> 2.12"

  name                      = "${var.cluster_name}-ebs-csi"
  attach_aws_ebs_csi_policy = true
  tags                      = var.tags
}

module "lb_controller_pod_identity" {
  source  = "terraform-aws-modules/eks-pod-identity/aws"
  version = "~> 2.12"

  name                            = "${var.cluster_name}-aws-lbc"
  attach_aws_lb_controller_policy = true
  associations = {
    this = {
      cluster_name    = module.eks.cluster_name
      namespace       = "kube-system"
      service_account = "aws-load-balancer-controller"
    }
  }
  tags = var.tags
}

# External Secrets Operator may READ (never create/update) the env's secrets:
#   revops/<env>/*  (app secret, redis auth, origin header) + the RDS-managed master secret.
module "external_secrets_pod_identity" {
  source  = "terraform-aws-modules/eks-pod-identity/aws"
  version = "~> 2.12"

  name                                  = "${var.cluster_name}-external-secrets"
  attach_external_secrets_policy        = true
  external_secrets_secrets_manager_arns = var.external_secrets_secret_arns
  external_secrets_kms_key_arns         = var.external_secrets_kms_key_arns
  external_secrets_create_permission    = false
  associations = {
    this = {
      cluster_name    = module.eks.cluster_name
      namespace       = "external-secrets"
      service_account = "external-secrets"
    }
  }
  tags = var.tags
}

# Alertmanager publishes to the SNS alert topic (sns_configs + sigv4), no webhook secrets needed.
module "alertmanager_pod_identity" {
  source  = "terraform-aws-modules/eks-pod-identity/aws"
  version = "~> 2.12"

  name                 = "${var.cluster_name}-alertmanager"
  attach_custom_policy = true
  policy_statements = [
    {
      sid       = "PublishAlerts"
      actions   = ["sns:Publish"]
      resources = [var.alerts_sns_topic_arn]
    },
    {
      sid       = "EncryptForTopic"
      actions   = ["kms:GenerateDataKey", "kms:Decrypt"]
      resources = [var.alerts_kms_key_arn]
    },
  ]
  associations = {
    this = {
      cluster_name    = module.eks.cluster_name
      namespace       = "monitoring"
      service_account = "kube-prometheus-stack-alertmanager"
    }
  }
  tags = var.tags
}

# ===================================================================================================
# Kubernetes baseline objects that do not depend on CRDs
# (CRD-based objects - NodePool, EC2NodeClass, ClusterSecretStore - live in charts/platform-config,
#  installed with helm_release so the first plan works before the CRDs exist.)
# ===================================================================================================
resource "kubernetes_namespace_v1" "app" {
  metadata {
    name = var.app_namespace
    labels = {
      # ALB pod readiness gates: rolling updates wait for the ALB to report new pods healthy.
      "elbv2.k8s.aws/pod-readiness-gate-inject" = "enabled"
      # Pod Security Admission: app pods must meet the "restricted" profile.
      "pod-security.kubernetes.io/enforce" = "restricted"
    }
  }
  depends_on = [module.eks]
}

# Default storage class (Prometheus / Grafana / Alertmanager PVCs, n8n if it needs a volume).
resource "kubernetes_storage_class_v1" "gp3" {
  metadata {
    name        = "gp3"
    annotations = { "storageclass.kubernetes.io/is-default-class" = "true" }
  }
  storage_provisioner    = "ebs.csi.aws.com"
  reclaim_policy         = "Delete"
  volume_binding_mode    = "WaitForFirstConsumer"
  allow_volume_expansion = true
  parameters = {
    type      = "gp3"
    encrypted = "true"
  }
  depends_on = [module.eks]
}
