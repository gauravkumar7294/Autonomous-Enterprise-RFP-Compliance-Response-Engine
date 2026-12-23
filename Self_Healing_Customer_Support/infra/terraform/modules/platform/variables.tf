variable "name" {
  description = "Short environment prefix for all resources, e.g. support-prod."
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
  description = "Public hostname of the app, e.g. support.example.com."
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

variable "console_allowed_cidrs" {
  description = "IPv4 CIDRs (office, VPN egress) allowed to open the operator console. Empty = console open to the internet: only acceptable if SSO sits in front."
  type        = list(string)
  default     = []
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
  default = "support"
}

variable "app_service_account" {
  type    = string
  default = "support-copilot"
}

# ---------------------------------------------------------------- Data (Aurora PostgreSQL)
variable "db_engine_major_version" {
  description = "Aurora PostgreSQL major version; the latest minor of it is used."
  type        = string
  default     = "17"
}

variable "db_instance_class" {
  description = "Instance class of the writer and readers, e.g. db.r7g.large, or db.serverless (Serverless v2: vertical autoscaling too)."
  type        = string
  default     = "db.r7g.large"
}

variable "db_serverless_min_acu" {
  description = "Serverless v2 minimum capacity (only when db_instance_class = db.serverless)."
  type        = number
  default     = 0.5
}

variable "db_serverless_max_acu" {
  type    = number
  default = 16
}

variable "db_reader_count" {
  description = "Baseline read replicas (failover targets, in other AZs). Also the autoscaling minimum. 0 = writer only."
  type        = number
  default     = 1
}

variable "db_reader_max" {
  description = "Ceiling for read replicas added by Aurora Auto Scaling (max 15 per cluster)."
  type        = number
  default     = 5
  validation {
    condition     = var.db_reader_max >= 0 && var.db_reader_max <= 15
    error_message = "Aurora supports at most 15 replicas."
  }
}

variable "db_reader_target_cpu" {
  description = "Average reader CPU % that triggers adding a replica."
  type        = number
  default     = 60
}

variable "db_reader_target_connections" {
  description = "Average connections per reader that triggers adding a replica."
  type        = number
  default     = 400
}

variable "db_backup_retention_days" {
  type    = number
  default = 14
}

variable "deletion_protection" {
  description = "Protect the database and ALB (and keep a final DB snapshot) from accidental deletion."
  type        = bool
  default     = true
}

# ---------------------------------------------------------------- Redis (ElastiCache, Valkey)
variable "redis_node_type" {
  description = "Cache node class. The queue, locks, dedup keys and pub/sub are small; size for connections and throughput."
  type        = string
  default     = "cache.r7g.large"
}

variable "redis_replicas" {
  description = "Replicas per shard in other AZs (failover targets). 1+ enables automatic failover and Multi-AZ."
  type        = number
  default     = 2
  validation {
    condition     = var.redis_replicas >= 1 && var.redis_replicas <= 5
    error_message = "Use 1 to 5 replicas: automatic failover needs at least one."
  }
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
