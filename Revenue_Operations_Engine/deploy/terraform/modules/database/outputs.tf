output "cluster_id" {
  description = "Aurora cluster identifier."
  value       = module.aurora.cluster_id
}

output "writer_endpoint" {
  description = "Cluster (writer) endpoint."
  value       = module.aurora.cluster_endpoint
}

output "reader_endpoint" {
  description = "Reader endpoint, load-balanced over every replica (incl. autoscaled ones)."
  value       = module.aurora.cluster_reader_endpoint
}

output "port" {
  description = "PostgreSQL port."
  value       = module.aurora.cluster_port
}

output "database_name" {
  description = "Application database name."
  value       = module.aurora.cluster_database_name
}

output "master_secret_arn" {
  description = "Secrets Manager secret (managed by RDS) with the master username/password."
  value       = module.aurora.cluster_master_user_secret[0].secret_arn
}

output "kms_key_arn" {
  description = "KMS key used by Aurora and its master secret."
  value       = aws_kms_key.db.arn
}

output "security_group_id" {
  description = "Aurora security group."
  value       = module.aurora.security_group_id
}

output "rds_proxy_endpoint" {
  description = "RDS Proxy endpoint (empty when disabled)."
  value       = try(aws_db_proxy.this[0].endpoint, "")
}
