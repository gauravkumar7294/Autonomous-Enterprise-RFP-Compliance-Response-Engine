# production environment. Init with the state bucket from the bootstrap stack:
#   terraform init -backend-config="bucket=<state_bucket output>"
terraform {
  required_version = ">= 1.10"
  backend "s3" {
    key          = "production/terraform.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true # S3-native state locking
  }
  required_providers {
    aws        = { source = "hashicorp/aws", version = "~> 6.0" }
    helm       = { source = "hashicorp/helm", version = "~> 3.0" }
    kubernetes = { source = "hashicorp/kubernetes", version = "~> 2.38" }
    random     = { source = "hashicorp/random", version = "~> 3.6" }
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "support-copilot", Environment = "production", ManagedBy = "terraform" } }
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags { tags = { Project = "support-copilot", Environment = "production", ManagedBy = "terraform" } }
}

# Kubernetes/Helm authenticate with short-lived EKS tokens from the AWS CLI.
provider "kubernetes" {
  host                   = module.platform.cluster_endpoint
  cluster_ca_certificate = base64decode(module.platform.cluster_certificate_authority_data)
  exec {
    api_version = "client.authentication.k8s.io/v1beta1"
    command     = "aws"
    args        = ["eks", "get-token", "--cluster-name", module.platform.cluster_name, "--region", var.region]
  }
}

provider "helm" {
  kubernetes = {
    host                   = module.platform.cluster_endpoint
    cluster_ca_certificate = base64decode(module.platform.cluster_certificate_authority_data)
    exec = {
      api_version = "client.authentication.k8s.io/v1beta1"
      command     = "aws"
      args        = ["eks", "get-token", "--cluster-name", module.platform.cluster_name, "--region", var.region]
    }
  }
}

module "platform" {
  source = "../../modules/platform"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  name                  = var.name
  environment           = "production"
  region                = var.region
  domain_name           = var.domain_name
  hosted_zone_id        = var.hosted_zone_id
  console_allowed_cidrs = var.console_allowed_cidrs
  deploy_role_arn       = var.deploy_role_arn
  cluster_admin_arns    = var.cluster_admin_arns

  single_nat_gateway  = var.single_nat_gateway
  node_instance_types = var.node_instance_types
  node_min_size       = var.node_min_size
  node_max_size       = var.node_max_size
  node_desired_size   = var.node_desired_size

  db_instance_class   = var.db_instance_class
  db_reader_count     = var.db_reader_count
  db_reader_max       = var.db_reader_max
  deletion_protection = var.deletion_protection

  redis_node_type = var.redis_node_type
  redis_replicas  = var.redis_replicas

  alertmanager_slack_webhook_url = var.alertmanager_slack_webhook_url
}

output "summary" {
  value = {
    app_url                  = module.platform.app_url
    cluster_name             = module.platform.cluster_name
    kubeconfig_command       = module.platform.kubeconfig_command
    integrations_secret_name = module.platform.integrations_secret_name
    grafana_admin_secret     = module.platform.grafana_admin_secret_name
    helm_values_parameter    = module.platform.helm_values_parameter
  }
}
