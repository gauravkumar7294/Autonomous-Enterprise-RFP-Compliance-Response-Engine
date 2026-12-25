output "app_url" {
  value = "https://${var.domain_name}"
}

output "cluster_name" {
  value = module.eks.cluster_name
}

output "kubeconfig_command" {
  value = "aws eks update-kubeconfig --region ${var.region} --name ${module.eks.cluster_name}"
}

output "cloudfront_distribution_id" {
  value = aws_cloudfront_distribution.this.id
}

output "cloudfront_domain_name" {
  value = aws_cloudfront_distribution.this.domain_name
}

output "static_assets_bucket" {
  value = aws_s3_bucket.static.bucket
}

output "db_writer_endpoint" {
  value = aws_rds_cluster.this.endpoint
}

output "db_reader_endpoint" {
  description = "Load-balances across every Aurora replica, including autoscaled ones."
  value       = aws_rds_cluster.this.reader_endpoint
}

output "redis_primary_endpoint" {
  value = aws_elasticache_replication_group.this.primary_endpoint_address
}

output "app_secret_name" {
  description = "Generated secrets, incl. ZENDESK_WEBHOOK_SECRET to paste into the Zendesk webhook."
  value       = aws_secretsmanager_secret.app.name
}

output "integrations_secret_name" {
  description = "Put ANTHROPIC_API_KEY, STRIPE_SECRET_KEY, ZENDESK_EMAIL / ZENDESK_API_TOKEN and INTERNAL_API_TOKEN in this secret."
  value       = aws_secretsmanager_secret.integrations.name
}

output "grafana_admin_secret_name" {
  value = aws_secretsmanager_secret.grafana_admin.name
}

output "helm_values_parameter" {
  value = aws_ssm_parameter.helm_values.name
}

output "cluster_endpoint" {
  value = module.eks.cluster_endpoint
}

output "cluster_certificate_authority_data" {
  value = module.eks.cluster_certificate_authority_data
}
