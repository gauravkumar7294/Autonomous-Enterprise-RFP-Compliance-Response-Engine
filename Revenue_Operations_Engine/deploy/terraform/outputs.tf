# Output names are a contract with the GitHub Actions workflows and the Helm chart. Don't rename.

output "ecr_api_repository_url" {
  description = "ECR repository for the API image (shared, created by bootstrap)."
  value       = data.aws_ecr_repository.api.repository_url
}

output "ecr_web_repository_url" {
  description = "ECR repository for the web console image (shared, created by bootstrap)."
  value       = data.aws_ecr_repository.web.repository_url
}

output "eks_cluster_name" {
  description = "EKS cluster name (aws eks update-kubeconfig --name <this>)."
  value       = module.eks.cluster_name
}

output "github_actions_role_arn" {
  description = "Deploy role for this environment (revops-github-deploy-<env>)."
  value       = data.aws_iam_role.github_deploy.arn
}

output "cloudfront_domain" {
  description = "CloudFront domain name. Empty until alb_dns_name is set (second apply)."
  value       = module.edge.cloudfront_domain
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution id. Empty until alb_dns_name is set (second apply)."
  value       = module.edge.cloudfront_distribution_id
}

output "alb_origin_header_secret_arn" {
  description = "Secrets Manager secret whose SecretString is the X-Origin-Verify header value."
  value       = module.edge.origin_header_secret_arn
}

output "aurora_writer_endpoint" {
  description = "Aurora cluster (writer) endpoint - DATABASE_URL host."
  value       = module.database.writer_endpoint
}

output "aurora_reader_endpoint" {
  description = "Aurora reader endpoint - DATABASE_READ_URL host."
  value       = module.database.reader_endpoint
}

output "app_secret_arn" {
  description = "Secrets Manager secret revops/<env>/app (values set out of band)."
  value       = aws_secretsmanager_secret.app.arn
}

output "redis_endpoint" {
  description = "ElastiCache Redis primary endpoint (TLS, port 6379)."
  value       = module.cache.primary_endpoint
}

# ------------------------------------------------------------------ extra (non-contract) outputs
output "alb_security_group_id" {
  description = "Security group for alb.ingress.kubernetes.io/security-groups (CloudFront ranges only)."
  value       = module.edge.alb_security_group_id
}

output "origin_certificate_arn" {
  description = "ACM certificate for alb.ingress.kubernetes.io/certificate-arn (empty without domain_name)."
  value       = module.edge.origin_certificate_arn
}

output "public_url" {
  description = "Public URL of the application."
  value       = module.edge.public_url
}

output "app_namespace" {
  description = "Namespace prepared for the application release."
  value       = module.eks.app_namespace
}

output "aurora_master_secret_arn" {
  description = "RDS-managed secret with the Aurora master credentials (bootstrap the app/n8n DB users with it)."
  value       = module.database.master_secret_arn
}

output "rds_proxy_endpoint" {
  description = "RDS Proxy endpoint (empty when enable_rds_proxy = false)."
  value       = module.database.rds_proxy_endpoint
}

output "redis_auth_secret_arn" {
  description = "Secrets Manager secret revops/<env>/redis with the Redis AUTH token / URL."
  value       = module.cache.auth_secret_arn
}

output "grafana_admin_secret_arn" {
  description = "Secrets Manager secret with the Grafana admin login."
  value       = module.eks.grafana_admin_secret_arn
}

output "alerts_topic_arn" {
  description = "SNS topic for CloudWatch + Alertmanager alerts."
  value       = module.observability.alerts_topic_arn
}

output "infra_parameter_name" {
  description = "SSM parameter with all non-secret infra facts for the CD pipeline."
  value       = aws_ssm_parameter.infra.name
}

output "kubeconfig_command" {
  description = "Command to configure kubectl."
  value       = "aws eks update-kubeconfig --name ${module.eks.cluster_name} --region ${var.region}"
}
