output "state_bucket" {
  description = "Put this in environments/<env>.backend.hcl (bucket = ...) and in the GitHub variable used by the Terraform workflow."
  value       = aws_s3_bucket.tfstate.bucket
}

output "lock_table" {
  description = "DynamoDB lock table (dynamodb_table in environments/<env>.backend.hcl)."
  value       = aws_dynamodb_table.locks.name
}

output "ecr_repository_urls" {
  description = "Shared ECR repositories."
  value       = { for k, r in aws_ecr_repository.this : k => r.repository_url }
}

output "github_deploy_role_arns" {
  description = "Role ARNs for aws-actions/configure-aws-credentials in the deploy jobs."
  value       = { for k, r in aws_iam_role.deploy : k => r.arn }
}

output "github_terraform_role_arn" {
  description = "Role ARN for the Terraform workflow."
  value       = aws_iam_role.terraform.arn
}

output "github_oidc_provider_arn" {
  description = "GitHub Actions OIDC provider in this account."
  value       = local.github_oidc_provider_arn
}
