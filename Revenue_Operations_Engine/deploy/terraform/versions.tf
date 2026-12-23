# ---------------------------------------------------------------------------------------------------
# Revenue Operations Engine - AWS environment stack (one state per environment).
#
#   terraform init -backend-config=environments/<env>.backend.hcl
#   terraform plan  -var-file=environments/<env>.tfvars
#   terraform apply -var-file=environments/<env>.tfvars
#
# required_version: the brief asked for >= 1.6, but terraform-aws-modules/rds-aurora v10 declares
# ephemeral / write-only inputs, which need Terraform >= 1.11. 1.11 is therefore the real floor.
# ---------------------------------------------------------------------------------------------------
terraform {
  required_version = ">= 1.11"

  # Partial configuration: bucket / key / region / dynamodb_table come from
  # environments/<env>.backend.hcl (see the comments in those files).
  backend "s3" {}

  required_providers {
    aws        = { source = "hashicorp/aws", version = "~> 6.0" }
    helm       = { source = "hashicorp/helm", version = "~> 3.0" }
    kubernetes = { source = "hashicorp/kubernetes", version = "~> 2.38" }
    random     = { source = "hashicorp/random", version = "~> 3.6" }
  }
}
