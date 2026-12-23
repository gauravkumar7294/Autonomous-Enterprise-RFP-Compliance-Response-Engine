# Remote state for production:
#   terraform init -backend-config=environments/production.backend.hcl
#
# REPLACE the bucket placeholder with the `state_bucket` output of the bootstrap stack
# (revops-tfstate-<account-id>), or override it in CI:
#   terraform init -backend-config=environments/production.backend.hcl -backend-config="bucket=$TF_STATE_BUCKET"
bucket         = "REPLACE-ME-revops-tfstate-ACCOUNT_ID"
key            = "revops/production/terraform.tfstate"
region         = "us-east-1"
encrypt        = true
dynamodb_table = "revops-terraform-locks" # created by bootstrap (DynamoDB state locking)
# Terraform >= 1.11 deprecates dynamodb_table in favour of S3-native locking. Both may be on at the
# same time while migrating; later drop dynamodb_table and keep use_lockfile.
use_lockfile = true
