variable "name" {
  description = "Replication group id / name prefix (revops-<env>)."
  type        = string
}

variable "vpc_id" {
  description = "VPC id."
  type        = string
}

variable "subnet_ids" {
  description = "Subnets for the cache nodes (database subnets)."
  type        = list(string)
}

variable "azs" {
  description = "Availability zones to spread nodes over."
  type        = list(string)
}

variable "allowed_security_group_id" {
  description = "Security group allowed to connect on 6379 (EKS node SG)."
  type        = string
}

variable "engine_version" {
  description = "Redis engine version."
  type        = string
  default     = "7.1"
}

variable "node_type" {
  description = "Cache node type."
  type        = string
}

variable "num_replicas" {
  description = "Read replicas besides the primary. > 0 enables Multi-AZ automatic failover."
  type        = number
}

variable "snapshot_retention_days" {
  description = "Daily snapshot retention."
  type        = number
  default     = 7
}

variable "secret_prefix" {
  description = "Secrets Manager name prefix (revops/<env>)."
  type        = string
}

variable "secrets_kms_key_arn" {
  description = "KMS key for the AUTH token secret."
  type        = string
}

variable "log_retention_days" {
  description = "Slow-log retention."
  type        = number
}

variable "tags" {
  description = "Tags for every resource."
  type        = map(string)
  default     = {}
}
