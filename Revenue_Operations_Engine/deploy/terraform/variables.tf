# ---------------------------------------------------------------------------------------------------
# General
# ---------------------------------------------------------------------------------------------------
variable "environment" {
  description = "Environment name; drives the name prefix revops-<env>."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "region" {
  description = "AWS region."
  type        = string
  default     = "us-east-1"
}

variable "tags" {
  description = "Extra tags merged into every resource."
  type        = map(string)
  default     = {}
}

variable "log_retention_days" {
  description = "CloudWatch log retention (flow logs, EKS control plane, PostgreSQL, Redis, app)."
  type        = number
  default     = 30
}

# ---------------------------------------------------------------------------------------------------
# Network
# ---------------------------------------------------------------------------------------------------
variable "vpc_cidr" {
  description = "VPC CIDR (/16)."
  type        = string
  default     = "10.40.0.0/16"
}

variable "single_nat_gateway" {
  description = "true = one NAT gateway (staging), false = one per AZ (production)."
  type        = bool
  default     = true
}

# ---------------------------------------------------------------------------------------------------
# EKS
# ---------------------------------------------------------------------------------------------------
variable "kubernetes_version" {
  description = "EKS Kubernetes version (supported minor)."
  type        = string
  default     = "1.36"
}

variable "cluster_endpoint_public_access_cidrs" {
  description = "CIDRs allowed to the public Kubernetes API endpoint. GitHub-hosted runners have no fixed IPs; restrict with self-hosted runners/VPN if possible."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "cluster_admin_arns" {
  description = "IAM role/user ARNs granted cluster-admin (in addition to revops-github-terraform)."
  type        = list(string)
  default     = []
}

variable "app_namespace" {
  description = "Namespace of the application Helm release."
  type        = string
  default     = "revops"
}

variable "system_node_instance_types" {
  description = "Instance types for the managed system node group (add-ons, Karpenter, Prometheus)."
  type        = list(string)
  default     = ["m7i.large"]
}

variable "system_node_min_size" {
  description = "System node group min size."
  type        = number
  default     = 2
}

variable "system_node_max_size" {
  description = "System node group max size."
  type        = number
  default     = 4
}

variable "system_node_desired_size" {
  description = "System node group desired size at creation."
  type        = number
  default     = 2
}

variable "karpenter_ami_alias" {
  description = "AMI alias for Karpenter nodes (pin e.g. al2023@v20261201 in production)."
  type        = string
  default     = "al2023@latest"
}

variable "karpenter_capacity_types" {
  description = "Capacity types for the worker NodePool."
  type        = list(string)
  default     = ["spot", "on-demand"]
  validation {
    condition     = alltrue([for c in var.karpenter_capacity_types : contains(["spot", "on-demand"], c)])
    error_message = "Allowed values: spot, on-demand."
  }
}

variable "karpenter_instance_categories" {
  description = "EC2 instance categories Karpenter may choose from."
  type        = list(string)
  default     = ["c", "m", "r"]
}

variable "karpenter_cpu_limit" {
  description = "Max total vCPUs of Karpenter worker nodes (cost guard rail)."
  type        = number
  default     = 64
}

variable "karpenter_memory_limit" {
  description = "Max total memory of Karpenter worker nodes."
  type        = string
  default     = "256Gi"
}

variable "enable_cloudnative_pg" {
  description = "Install the CloudNativePG operator."
  type        = bool
  default     = false
}

variable "prometheus_retention" {
  description = "Prometheus retention."
  type        = string
  default     = "15d"
}

variable "prometheus_storage_size" {
  description = "Prometheus PVC size."
  type        = string
  default     = "50Gi"
}

variable "chart_versions" {
  description = "Pinned Helm chart versions for the cluster add-ons."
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
  default = {
    aws_load_balancer_controller = "3.8.0"
    metrics_server               = "3.14.0"
    kube_prometheus_stack        = "96.9.2"
    prometheus_adapter           = "5.5.0"
    keda                         = "2.21.2"
    external_secrets             = "2.15.0"
    cloudnative_pg               = "0.30.0"
    karpenter                    = "1.15.5"
  }
}

# ---------------------------------------------------------------------------------------------------
# Aurora PostgreSQL ("horizontal DB")
# ---------------------------------------------------------------------------------------------------
variable "aurora_engine_major_version" {
  description = "Aurora PostgreSQL major version (16 or 17)."
  type        = string
  default     = "17"
}

variable "aurora_instance_class" {
  description = "Writer/reader instance class (db.r7g.large, db.t4g.medium, or db.serverless)."
  type        = string
  default     = "db.r7g.large"
}

variable "aurora_serverless_min_acu" {
  description = "Serverless v2 min ACUs (only with db.serverless)."
  type        = number
  default     = 0.5
}

variable "aurora_serverless_max_acu" {
  description = "Serverless v2 max ACUs (only with db.serverless)."
  type        = number
  default     = 16
}

variable "aurora_min_readers" {
  description = "Minimum Aurora Replicas (baseline, autoscaling floor)."
  type        = number
  default     = 1
}

variable "aurora_max_readers" {
  description = "Maximum Aurora Replicas (autoscaling ceiling, AWS limit 15)."
  type        = number
  default     = 5
  validation {
    condition     = var.aurora_max_readers <= 15
    error_message = "Aurora supports at most 15 replicas."
  }
}

variable "aurora_target_cpu" {
  description = "Target average reader CPU % for replica autoscaling."
  type        = number
  default     = 60
}

variable "aurora_target_connections" {
  description = "Target average connections per reader for replica autoscaling."
  type        = number
  default     = 500
}

variable "aurora_backup_retention_days" {
  description = "Automated backup retention."
  type        = number
  default     = 7
}

variable "aurora_rotate_master_password" {
  description = "Rotate the Aurora master password every 30 days (Secrets Manager managed rotation)."
  type        = bool
  default     = false
}

variable "aurora_connections_alarm_threshold" {
  description = "Writer connection count that raises the CloudWatch alarm."
  type        = number
  default     = 800
}

variable "enable_rds_proxy" {
  description = "Create an RDS Proxy (connection pooling) in front of Aurora."
  type        = bool
  default     = false
}

variable "deletion_protection" {
  description = "Deletion protection on Aurora (true in production) and final snapshot on destroy."
  type        = bool
  default     = false
}

# ---------------------------------------------------------------------------------------------------
# Redis (n8n queue mode)
# ---------------------------------------------------------------------------------------------------
variable "redis_node_type" {
  description = "ElastiCache node type."
  type        = string
  default     = "cache.t4g.small"
}

variable "redis_num_replicas" {
  description = "Replicas besides the primary (> 0 = Multi-AZ automatic failover)."
  type        = number
  default     = 0
}

# ---------------------------------------------------------------------------------------------------
# Edge (CloudFront + WAF)
# ---------------------------------------------------------------------------------------------------
variable "alb_dns_name" {
  description = "DNS name of the ALB the AWS Load Balancer Controller created for ingress group 'revops'. Leave empty on the first apply; CloudFront/WAF are created once it is set. See modules/edge/main.tf."
  type        = string
  default     = ""
}

variable "domain_name" {
  description = "Public host name (e.g. revops.example.com). Empty = use the *.cloudfront.net name."
  type        = string
  default     = ""
}

variable "hosted_zone_id" {
  description = "Route53 hosted zone id for domain_name (required with domain_name)."
  type        = string
  default     = ""
}

variable "cloudfront_price_class" {
  description = "CloudFront price class (PriceClass_100 | PriceClass_200 | PriceClass_All)."
  type        = string
  default     = "PriceClass_100"
}

variable "waf_rate_limit" {
  description = "Requests per IP per 5 minutes before WAF blocks."
  type        = number
  default     = 2000
}

# ---------------------------------------------------------------------------------------------------
# Alerts
# ---------------------------------------------------------------------------------------------------
variable "alert_emails" {
  description = "E-mail addresses subscribed to the SNS alert topic."
  type        = list(string)
  default     = []
}
