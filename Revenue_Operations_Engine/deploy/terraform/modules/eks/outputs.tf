output "cluster_name" {
  description = "EKS cluster name."
  value       = module.eks.cluster_name
}

output "cluster_endpoint" {
  description = "Kubernetes API endpoint."
  value       = module.eks.cluster_endpoint
}

output "cluster_certificate_authority_data" {
  description = "Base64 cluster CA."
  value       = module.eks.cluster_certificate_authority_data
}

output "node_security_group_id" {
  description = "Security group of every node (system and Karpenter); pods share it."
  value       = module.eks.node_security_group_id
}

output "cluster_security_group_id" {
  description = "EKS-managed cluster security group."
  value       = module.eks.cluster_primary_security_group_id
}

output "oidc_provider_arn" {
  description = "Cluster IRSA OIDC provider (for anything still using IRSA instead of Pod Identity)."
  value       = module.eks.oidc_provider_arn
}

output "karpenter_node_role_name" {
  description = "IAM role of Karpenter-launched nodes."
  value       = module.karpenter.node_iam_role_name
}

output "karpenter_interruption_queue" {
  description = "SQS queue receiving spot interruption / rebalance events."
  value       = module.karpenter.queue_name
}

output "app_namespace" {
  description = "Namespace created for the application release."
  value       = kubernetes_namespace_v1.app.metadata[0].name
}

output "grafana_admin_secret_arn" {
  description = "Secrets Manager secret holding the Grafana admin login."
  value       = aws_secretsmanager_secret.grafana_admin.arn
}
