variable "name" {
  description = "Cluster identifier / name prefix (revops-<env>)."
  type        = string
}

variable "region" {
  description = "AWS region."
  type        = string
}

variable "vpc_id" {
  description = "VPC id."
  type        = string
}

variable "db_subnet_group_name" {
  description = "Existing DB subnet group (database subnets)."
  type        = string
}

variable "database_subnet_ids" {
  description = "Database subnets (RDS Proxy ENIs)."
  type        = list(string)
}

variable "allowed_security_group_id" {
  description = "Security group allowed to connect on 5432 (EKS node SG)."
  type        = string
}

variable "engine_major_version" {
  description = "Aurora PostgreSQL major version (16 or 17); the latest minor is used."
  type        = string
  validation {
    condition     = contains(["16", "17"], var.engine_major_version)
    error_message = "Use 16 or 17."
  }
}

variable "database_name" {
  description = "Initial application database."
  type        = string
  default     = "revops"
}

variable "master_username" {
  description = "Master user name (password is generated and stored by RDS in Secrets Manager)."
  type        = string
  default     = "revops_admin"
}

variable "rotate_master_password" {
  description = "Let Secrets Manager rotate the master password every 30 days."
  type        = bool
  default     = false
}

variable "instance_class" {
  description = "Instance class for writer and readers (e.g. db.r7g.large, or db.serverless)."
  type        = string
}

variable "serverless_min_acu" {
  description = "Serverless v2 minimum ACUs (only with db.serverless)."
  type        = number
  default     = 0.5
}

variable "serverless_max_acu" {
  description = "Serverless v2 maximum ACUs (only with db.serverless)."
  type        = number
  default     = 16
}

variable "min_readers" {
  description = "Baseline (and autoscaling minimum) number of Aurora Replicas."
  type        = number
}

variable "max_readers" {
  description = "Autoscaling maximum number of Aurora Replicas."
  type        = number
}

variable "target_cpu" {
  description = "Target average reader CPU % for replica autoscaling."
  type        = number
  default     = 60
}

variable "target_connections" {
  description = "Target average connections per reader for replica autoscaling."
  type        = number
}

variable "backup_retention_days" {
  description = "Automated backup retention (days)."
  type        = number
}

variable "deletion_protection" {
  description = "Deletion protection (and a final snapshot on destroy)."
  type        = bool
}

variable "slow_query_ms" {
  description = "log_min_duration_statement in milliseconds."
  type        = number
  default     = 500
}

variable "log_retention_days" {
  description = "Retention of the PostgreSQL log group."
  type        = number
}

variable "enable_rds_proxy" {
  description = "Create an RDS Proxy in front of the cluster."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Tags for every resource."
  type        = map(string)
  default     = {}
}
