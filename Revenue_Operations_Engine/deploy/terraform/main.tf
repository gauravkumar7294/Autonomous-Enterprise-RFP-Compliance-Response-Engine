# ===================================================================================================
# Revenue Operations Engine on AWS - root module (one instance per environment)
#
#                    Route53 (optional custom domain)
#                              |
#   users / webhooks --> CloudFront CDN + WAF  (modules/edge)
#                              |  HTTPS + X-Origin-Verify
#                      ALB (created by AWS Load Balancer Controller from the Ingress)
#                              |
#   EKS (modules/eks): web (Next.js :3000) | api (Fastify :8000) | n8n main + workers (:5678)
#     HPA (metrics-server, prometheus-adapter) + KEDA scale pods; Karpenter scales nodes
#     Prometheus / Grafana / Alertmanager, External Secrets, CloudNativePG (optional)
#                              |
#   Aurora PostgreSQL writer + autoscaled readers (modules/database)   ElastiCache Redis (modules/cache)
#   Secrets Manager revops/<env>/*  -- External Secrets --> Kubernetes Secrets
#   CloudWatch alarms + SNS (modules/observability)
#
# Prerequisite: the bootstrap stack (deploy/terraform/bootstrap) has been applied once per account:
# it owns the state bucket, lock table, ECR repositories and GitHub OIDC roles looked up below.
# ===================================================================================================

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  name          = "revops-${var.environment}" # name prefix, also the EKS cluster name
  account_id    = data.aws_caller_identity.current.account_id
  partition     = data.aws_partition.current.partition
  secret_prefix = "revops/${var.environment}"
  tags          = local.default_tags
}

# ---------------------------------------------------------------------------------------------------
# Shared resources created by the bootstrap stack (looked up, not managed here)
# ---------------------------------------------------------------------------------------------------
data "aws_ecr_repository" "api" {
  name = "revops-engine-api"
}

data "aws_ecr_repository" "web" {
  name = "revops-engine-web"
}

data "aws_iam_role" "github_deploy" {
  name = "revops-github-deploy-${var.environment}"
}

data "aws_iam_role" "github_terraform" {
  name = "revops-github-terraform"
}

# ---------------------------------------------------------------------------------------------------
# Secrets: one CMK per environment for everything under revops/<env>/*
# ---------------------------------------------------------------------------------------------------
resource "aws_kms_key" "secrets" {
  description             = "${local.name} Secrets Manager secrets (revops/${var.environment}/*)"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  tags                    = local.tags
}

resource "aws_kms_alias" "secrets" {
  name          = "alias/${local.name}-secrets"
  target_key_id = aws_kms_key.secrets.key_id
}

# Application secret: Terraform creates the CONTAINER ONLY. Values are set out of band and never
# appear in code, tfvars or Terraform state:
#
#   aws secretsmanager put-secret-value --secret-id revops/<env>/app --secret-string file://app.json
#
#   app.json keys (JSON object, all strings):
#     DATABASE_URL, DATABASE_READ_URL      (see modules/database comments for building them)
#     INTERNAL_API_KEY                     (API <-> console/n8n shared key; also ENGINE_API_KEY / REVOPS_API_KEY)
#     ANTHROPIC_API_KEY                    (LLM provider)
#     N8N_ENCRYPTION_KEY                   (keep stable forever - n8n credentials are encrypted with it)
#     DB_POSTGRESDB_PASSWORD               (n8n database user)
#     TWILIO_AUTH_TOKEN, CALCOM_WEBHOOK_SECRET, SLACK_SIGNING_SECRET, ... (integrations in use)
#
# External Secrets Operator (ClusterSecretStore "aws-secrets-manager") syncs it into the cluster.
resource "aws_secretsmanager_secret" "app" {
  name                    = "${local.secret_prefix}/app"
  description             = "Revenue Operations Engine ${var.environment} app secrets (values managed out of band)"
  kms_key_id              = aws_kms_key.secrets.arn
  recovery_window_in_days = 7
  tags                    = local.tags
}

# ---------------------------------------------------------------------------------------------------
# Modules
# ---------------------------------------------------------------------------------------------------
module "network" {
  source = "./modules/network"

  name                    = local.name
  cluster_name            = local.name
  vpc_cidr                = var.vpc_cidr
  single_nat_gateway      = var.single_nat_gateway
  flow_log_retention_days = var.log_retention_days
  tags                    = local.tags
}

module "observability" {
  source = "./modules/observability"

  name                               = local.name
  environment                        = var.environment
  alert_emails                       = var.alert_emails
  log_retention_days                 = var.log_retention_days
  aurora_cluster_id                  = module.database.cluster_id
  aurora_connections_alarm_threshold = var.aurora_connections_alarm_threshold
  redis_replication_group_id         = module.cache.replication_group_id
  tags                               = local.tags
}

module "eks" {
  source = "./modules/eks"

  cluster_name                 = local.name
  environment                  = var.environment
  region                       = var.region
  kubernetes_version           = var.kubernetes_version
  vpc_id                       = module.network.vpc_id
  private_subnet_ids           = module.network.private_subnet_ids
  endpoint_public_access_cidrs = var.cluster_endpoint_public_access_cidrs
  cluster_admin_arns           = var.cluster_admin_arns
  terraform_role_arn           = data.aws_iam_role.github_terraform.arn
  deploy_role_arn              = data.aws_iam_role.github_deploy.arn
  app_namespace                = var.app_namespace

  system_node_instance_types = var.system_node_instance_types
  system_node_min_size       = var.system_node_min_size
  system_node_max_size       = var.system_node_max_size
  system_node_desired_size   = var.system_node_desired_size

  karpenter_ami_alias           = var.karpenter_ami_alias
  karpenter_capacity_types      = var.karpenter_capacity_types
  karpenter_instance_categories = var.karpenter_instance_categories
  karpenter_cpu_limit           = var.karpenter_cpu_limit
  karpenter_memory_limit        = var.karpenter_memory_limit

  enable_cloudnative_pg   = var.enable_cloudnative_pg
  prometheus_retention    = var.prometheus_retention
  prometheus_storage_size = var.prometheus_storage_size
  chart_versions          = var.chart_versions

  # External Secrets may read revops/<env>/* and the Aurora-managed master secret, nothing else.
  external_secrets_secret_arns = [
    "arn:${local.partition}:secretsmanager:${var.region}:${local.account_id}:secret:${local.secret_prefix}/*",
    module.database.master_secret_arn,
  ]
  external_secrets_kms_key_arns = [aws_kms_key.secrets.arn, module.database.kms_key_arn]

  secret_prefix        = local.secret_prefix
  secrets_kms_key_arn  = aws_kms_key.secrets.arn
  alerts_sns_topic_arn = module.observability.alerts_topic_arn
  alerts_kms_key_arn   = module.observability.alerts_kms_key_arn
  log_retention_days   = var.log_retention_days
  tags                 = local.tags
}

module "database" {
  source = "./modules/database"

  name                      = local.name
  region                    = var.region
  vpc_id                    = module.network.vpc_id
  db_subnet_group_name      = module.network.database_subnet_group_name
  database_subnet_ids       = module.network.database_subnet_ids
  allowed_security_group_id = module.eks.node_security_group_id

  engine_major_version   = var.aurora_engine_major_version
  instance_class         = var.aurora_instance_class
  serverless_min_acu     = var.aurora_serverless_min_acu
  serverless_max_acu     = var.aurora_serverless_max_acu
  min_readers            = var.aurora_min_readers
  max_readers            = var.aurora_max_readers
  target_cpu             = var.aurora_target_cpu
  target_connections     = var.aurora_target_connections
  backup_retention_days  = var.aurora_backup_retention_days
  deletion_protection    = var.deletion_protection
  rotate_master_password = var.aurora_rotate_master_password
  enable_rds_proxy       = var.enable_rds_proxy
  log_retention_days     = var.log_retention_days
  tags                   = local.tags
}

module "cache" {
  source = "./modules/cache"

  name                      = local.name
  vpc_id                    = module.network.vpc_id
  subnet_ids                = module.network.database_subnet_ids
  azs                       = module.network.azs
  allowed_security_group_id = module.eks.node_security_group_id
  node_type                 = var.redis_node_type
  num_replicas              = var.redis_num_replicas
  secret_prefix             = local.secret_prefix
  secrets_kms_key_arn       = aws_kms_key.secrets.arn
  log_retention_days        = var.log_retention_days
  tags                      = local.tags
}

module "edge" {
  source = "./modules/edge"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  name                = local.name
  environment         = var.environment
  vpc_id              = module.network.vpc_id
  vpc_cidr            = module.network.vpc_cidr
  alb_dns_name        = var.alb_dns_name
  domain_name         = var.domain_name
  hosted_zone_id      = var.hosted_zone_id
  price_class         = var.cloudfront_price_class
  waf_rate_limit      = var.waf_rate_limit
  secret_prefix       = local.secret_prefix
  secrets_kms_key_arn = aws_kms_key.secrets.arn
  tags                = local.tags
}

# ---------------------------------------------------------------------------------------------------
# Hand-off to CD: non-secret infra facts in SSM, so the deploy job (revops-github-deploy-<env>, which
# may read /revops/<env>/*) needs no Terraform state access.
#   aws ssm get-parameter --name /revops/<env>/infra --query Parameter.Value --output text
# ---------------------------------------------------------------------------------------------------
resource "aws_ssm_parameter" "infra" {
  name        = "/revops/${var.environment}/infra"
  description = "Revenue Operations Engine ${var.environment} infrastructure facts for the CD pipeline / Helm values"
  type        = "String"
  tier        = "Standard"
  value = jsonencode({
    clusterName                = module.eks.cluster_name
    region                     = var.region
    namespace                  = module.eks.app_namespace
    ecrApiRepositoryUrl        = data.aws_ecr_repository.api.repository_url
    ecrWebRepositoryUrl        = data.aws_ecr_repository.web.repository_url
    ingressGroup               = "revops"
    albSecurityGroupId         = module.edge.alb_security_group_id
    originCertificateArn       = module.edge.origin_certificate_arn
    originHost                 = module.edge.origin_host
    originHeaderSecretArn      = module.edge.origin_header_secret_arn
    cloudfrontDistributionId   = module.edge.cloudfront_distribution_id
    cloudfrontDomain           = module.edge.cloudfront_domain
    publicUrl                  = module.edge.public_url
    appSecretName              = aws_secretsmanager_secret.app.name
    redisSecretName            = "${local.secret_prefix}/redis"
    clusterSecretStore         = "aws-secrets-manager"
    auroraWriterEndpoint       = module.database.writer_endpoint
    auroraReaderEndpoint       = module.database.reader_endpoint
    rdsProxyEndpoint           = module.database.rds_proxy_endpoint
    redisEndpoint              = module.cache.primary_endpoint
    applicationLogGroup        = module.observability.application_log_group
    karpenterNodePool          = "workers"
    prometheusAdapterNamespace = "monitoring"
  })
  tags = local.tags
}
