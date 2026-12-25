variable "region" {
  type    = string
  default = "us-east-1"
}
variable "name" { type = string }
variable "domain_name" { type = string }
variable "hosted_zone_id" { type = string }
variable "console_allowed_cidrs" { type = list(string) }
variable "deploy_role_arn" { type = string }
variable "cluster_admin_arns" { type = list(string) }

variable "single_nat_gateway" { type = bool }
variable "node_instance_types" { type = list(string) }
variable "node_min_size" { type = number }
variable "node_max_size" { type = number }
variable "node_desired_size" { type = number }

variable "db_instance_class" { type = string }
variable "db_reader_count" { type = number }
variable "db_reader_max" { type = number }
variable "deletion_protection" { type = bool }

variable "redis_node_type" { type = string }
variable "redis_replicas" { type = number }

variable "alertmanager_slack_webhook_url" {
  description = "Optional; pass via TF_VAR_alertmanager_slack_webhook_url, never commit it."
  type        = string
  default     = ""
  sensitive   = true
}
