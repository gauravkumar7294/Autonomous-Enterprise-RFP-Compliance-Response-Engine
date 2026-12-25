output "state_bucket" {
  description = "Put this in envs/*/backend.tf."
  value       = aws_s3_bucket.tfstate.bucket
}

output "ecr_registry" {
  description = "Registry host for the image.registry Helm value."
  value       = "${local.account_id}.dkr.ecr.${var.region}.amazonaws.com"
}

output "deploy_role_arns" {
  description = "Set as the AWS_DEPLOY_ROLE_ARN secret of each GitHub environment."
  value       = { for k, r in aws_iam_role.deploy : k => r.arn }
}

output "terraform_role_arns" {
  description = "Set as the AWS_TERRAFORM_ROLE_ARN secret of each GitHub environment."
  value       = { for k, r in aws_iam_role.terraform : k => r.arn }
}
