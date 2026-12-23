# production - highly available.
# NO SECRETS IN THIS FILE. Secret values go into Secrets Manager (revops/production/app) out of band.
#   terraform plan -var-file=environments/production.tfvars

environment = "production"
region      = "us-east-1"

# Network: one NAT gateway per AZ (an AZ outage can't cut egress for the others).
vpc_cidr           = "10.41.0.0/16"
single_nat_gateway = false

# EKS
kubernetes_version         = "1.36"
system_node_instance_types = ["m7i.large", "m6i.large"]
system_node_min_size       = 3
system_node_max_size       = 6
system_node_desired_size   = 3
karpenter_capacity_types   = ["spot", "on-demand"]
karpenter_cpu_limit        = 256
karpenter_memory_limit     = "1024Gi"
karpenter_ami_alias        = "al2023@latest" # REPLACE with a pinned alias, e.g. "al2023@v20261201"
prometheus_retention       = "30d"
prometheus_storage_size    = "200Gi"
enable_cloudnative_pg      = false
# cluster_admin_arns = ["arn:aws:iam::<account-id>:role/<your-admin-role>"]  # REPLACE: your SSO/admin role

# Aurora: writer + 2..15 autoscaled readers, deletion protection, RDS Proxy.
aurora_engine_major_version        = "17"
aurora_instance_class              = "db.r7g.large"
aurora_min_readers                 = 2
aurora_max_readers                 = 15
aurora_target_cpu                  = 60
aurora_target_connections          = 500
aurora_backup_retention_days       = 14
aurora_connections_alarm_threshold = 1200
deletion_protection                = true
enable_rds_proxy                   = true

# Redis: primary + 1 replica in another AZ, Multi-AZ automatic failover.
redis_node_type    = "cache.r7g.large"
redis_num_replicas = 1

# Edge
alb_dns_name           = ""
domain_name            = "" # e.g. "revops.example.com"  (REPLACE: required for HTTPS to the origin)
hosted_zone_id         = "" # Route53 zone id of that domain
cloudfront_price_class = "PriceClass_All"
waf_rate_limit         = 3000

alert_emails       = [] # e.g. ["oncall@example.com"]
log_retention_days = 90
