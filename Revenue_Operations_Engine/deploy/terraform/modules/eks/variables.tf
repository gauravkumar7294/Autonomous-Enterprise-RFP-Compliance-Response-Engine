variable "cluster_name" {
  description = "EKS cluster name (revops-<env>)."
  type        = string
}

variable "environment" {
  description = "staging | production."
  type        = string
}

variable "region" {
  description = "AWS region."
  type        = string
}

variable "kubernetes_version" {
  description = "EKS Kubernetes minor version."
  type        = string
}

variable "vpc_id" {
  description = "VPC id."
  type        = string
}

variable "private_subnet_ids" {
  description = "Private subnets for the control plane ENIs and nodes."
  type        = list(string)
}

variable "endpoint_public_access_cidrs" {
  description = "CIDRs allowed to reach the public Kubernetes API endpoint."
  type        = list(string)
}

variable "cluster_admin_arns" {
  description = "IAM principals granted cluster-admin through EKS access entries."
  type        = list(string)
  default     = []
}

variable "terraform_role_arn" {
  description = "ARN of revops-github-terraform (cluster admin). Empty = no access entry."
  type        = string
  default     = ""
}

variable "deploy_role_arn" {
  description = "ARN of revops-github-deploy-<env> (namespace-scoped deployer). Empty = no access entry."
  type        = string
  default     = ""
}

variable "app_namespace" {
  description = "Kubernetes namespace of the application release."
  type        = string
}

variable "system_node_instance_types" {
  description = "Instance types of the managed system node group."
  type        = list(string)
}

variable "system_node_min_size" {
  description = "System node group minimum size."
  type        = number
}

variable "system_node_max_size" {
  description = "System node group maximum size."
  type        = number
}

variable "system_node_desired_size" {
  description = "System node group desired size (initial)."
  type        = number
}

variable "karpenter_ami_alias" {
  description = "EC2NodeClass AMI alias (al2023@latest or a pinned al2023@vYYYYMMDD)."
  type        = string
}

variable "karpenter_capacity_types" {
  description = "Capacity types the worker NodePool may launch."
  type        = list(string)
}

variable "karpenter_instance_categories" {
  description = "EC2 instance categories for workers (c, m, r, ...)."
  type        = list(string)
}

variable "karpenter_cpu_limit" {
  description = "Total vCPU ceiling of the worker NodePool."
  type        = number
}

variable "karpenter_memory_limit" {
  description = "Total memory ceiling of the worker NodePool (Kubernetes quantity)."
  type        = string
}

variable "enable_cloudnative_pg" {
  description = "Install the CloudNativePG operator."
  type        = bool
  default     = false
}

variable "prometheus_retention" {
  description = "Prometheus TSDB retention."
  type        = string
}

variable "prometheus_storage_size" {
  description = "Prometheus PVC size."
  type        = string
}

variable "chart_versions" {
  description = "Pinned Helm chart versions."
  type = object({
    aws_load_balancer_controller = string
    metrics_server               = string
    kube_prometheus_stack        = string
    prometheus_adapter           = string
    keda                         = string
    external_secrets             = string
    cloudnative_pg               = string
    karpenter                    = string
  })
}

variable "external_secrets_secret_arns" {
  description = "Secrets Manager ARNs (wildcards allowed) External Secrets may read."
  type        = list(string)
}

variable "external_secrets_kms_key_arns" {
  description = "KMS keys External Secrets may decrypt with."
  type        = list(string)
}

variable "secret_prefix" {
  description = "Secrets Manager name prefix (revops/<env>)."
  type        = string
}

variable "secrets_kms_key_arn" {
  description = "KMS key for secrets created by this module."
  type        = string
}

variable "alerts_sns_topic_arn" {
  description = "SNS topic Alertmanager publishes to."
  type        = string
}

variable "alerts_kms_key_arn" {
  description = "KMS key encrypting the SNS alert topic."
  type        = string
}

variable "log_retention_days" {
  description = "Retention of the EKS control-plane log group."
  type        = number
}

variable "tags" {
  description = "Tags for every resource."
  type        = map(string)
  default     = {}
}
