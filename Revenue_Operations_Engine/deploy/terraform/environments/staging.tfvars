# staging - cost-optimised, same architecture as production.
# NO SECRETS IN THIS FILE. Secret values go into Secrets Manager (revops/staging/app) out of band.
#   terraform plan -var-file=environments/staging.tfvars

environment = "staging"
region      = "us-east-1"

# Network: one shared NAT gateway.
vpc_cidr           = "10.40.0.0/16"
single_nat_gateway = true

# EKS
kubernetes_version         = "1.36"
system_node_instance_types = ["m7i.large"]
system_node_min_size       = 2
system_node_max_size       = 3
system_node_desired_size   = 2
karpenter_capacity_types   = ["spot", "on-demand"]
karpenter_cpu_limit        = 32
karpenter_memory_limit     = "128Gi"
prometheus_retention       = "7d"
prometheus_storage_size    = "30Gi"
enable_cloudnative_pg      = false
# cluster_admin_arns = ["arn:aws:iam::<account-id>:role/<your-admin-role>"]  # REPLACE: your SSO/admin role

# Aurora: writer + 1..5 autoscaled readers.
aurora_engine_major_version  = "17"
aurora_instance_class        = "db.t4g.medium"
aurora_min_readers           = 1
aurora_max_readers           = 5
aurora_target_cpu            = 60
aurora_target_connections    = 200
aurora_backup_retention_days = 3
deletion_protection          = false
enable_rds_proxy             = false

# Redis: single node (no Multi-AZ).
redis_node_type    = "cache.t4g.small"
redis_num_replicas = 0

# Edge: first apply leaves alb_dns_name empty; set it after the first Helm deploy (see modules/edge).
alb_dns_name           = ""
domain_name            = "" # e.g. "staging.revops.example.com"  (REPLACE when a domain exists)
hosted_zone_id         = "" # Route53 zone id of that domain
cloudfront_price_class = "PriceClass_100"
waf_rate_limit         = 2000

alert_emails       = []
log_retention_days = 14
