variable "name" {
  description = "Short environment prefix for all resources, e.g. rfp-prod."
  type        = string
}

variable "environment" {
  description = "staging or production."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "region" {
  type = string
}

# ---------------------------------------------------------------- Network
variable "vpc_cidr" {
  type    = string
  default = "10.0.0.0/16"
}

variable "single_nat_gateway" {
  description = "One NAT gateway for all AZs (cheaper, not AZ-redundant). Use false in production."
  type        = bool
  default     = false
}

# ---------------------------------------------------------------- DNS / edge
variable "domain_name" {
  description = "Public hostname of the app, e.g. rfp.example.com."
  type        = string
}

variable "hosted_zone_id" {
  description = "Route 53 hosted zone that contains domain_name."
  type        = string
}

variable "waf_rate_limit" {
  description = "Max requests per client IP per 5 minutes before WAF blocks it. Corporate users can share one NAT IP, so keep this generous."
  type        = number
  default     = 6000
}

variable "cloudfront_price_class" {
  type    = string
  default = "PriceClass_100"
}

# ---------------------------------------------------------------- EKS
variable "kubernetes_version" {
  type    = string
  default = "1.35"
}

variable "node_instance_types" {
  description = "Several similar types improve the odds of capacity during scale-out."
  type        = list(string)
  default     = ["m7i.xlarge", "m6i.xlarge", "m7a.xlarge"]
}

variable "node_min_size" {
  type    = number
  default = 3
}

variable "node_max_size" {
  type    = number
  default = 15
}

variable "node_desired_size" {
  type    = number
  default = 3
}

variable "cluster_endpoint_public_access_cidrs" {
  description = "CIDRs allowed to reach the EKS API (CI runners, admins). Tighten when you use self-hosted runners or a VPN."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "deploy_role_arn" {
  description = "GitHub Actions deploy role (from bootstrap). Gets full access to the app namespace only."
  type        = string
}

variable "cluster_admin_arns" {
  description = "IAM role/user ARNs with cluster-admin: the CI Terraform role and your own admin role. Include whoever runs terraform apply."
  type        = list(string)
}

variable "app_namespace" {
  type    = string
  default = "rfp-engine"
}

variable "app_service_account" {
  type    = string
  default = "rfp-engine"
}

# ---------------------------------------------------------------- Data
variable "db_instance_class" {
  type    = string
  default = "db.r7g.large"
}

variable "db_allocated_storage" {
  type    = number
  default = 100
}

variable "db_max_allocated_storage" {
  description = "Storage autoscaling ceiling (GiB)."
  type        = number
  default     = 1000
}

variable "db_multi_az" {
  type    = bool
  default = true
}

variable "db_backup_retention_days" {
  type    = number
  default = 14
}

variable "deletion_protection" {
  description = "Protect the database (and keep a final snapshot) from accidental deletion."
  type        = bool
  default     = true
}

variable "redis_node_type" {
  type    = string
  default = "cache.r7g.large"
}

variable "redis_replicas" {
  description = "Read replicas per shard. At least 1 for automatic failover."
  type        = number
  default     = 1
}

# ---------------------------------------------------------------- Observability
variable "alertmanager_slack_webhook_url" {
  description = "Optional Slack incoming-webhook URL for alerts. Empty = alerts are visible in Alertmanager/Grafana only."
  type        = string
  default     = ""
  sensitive   = true
}

variable "prometheus_retention" {
  type    = string
  default = "15d"
}

variable "tags" {
  type    = map(string)
  default = {}
}
