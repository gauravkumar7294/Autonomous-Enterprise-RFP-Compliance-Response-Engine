# Staging: production-shaped but small. Replace the placeholders marked <...>.
name           = "support-stg"
domain_name    = "support-staging.example.com" # <your staging hostname>
hosted_zone_id = "Z0000000000000000000"        # <Route 53 zone id for example.com>
cluster_admin_arns = [
  "arn:aws:iam::123456789012:role/support-github-terraform-staging", # <bootstrap output>
  "arn:aws:iam::123456789012:role/Admin",                            # <your own admin role/user>
]
deploy_role_arn = "arn:aws:iam::123456789012:role/support-github-deploy-staging" # <bootstrap output>

# Who may open the operator console (it has no login of its own). Webhooks are always reachable.
console_allowed_cidrs = ["203.0.113.0/24"] # <your office / VPN egress ranges>

single_nat_gateway  = true
node_instance_types = ["t3.xlarge", "t3a.xlarge"]
node_min_size       = 2
node_max_size       = 5
node_desired_size   = 2

# Aurora Serverless v2: scales vertically from 0.5 ACU; 1 reader, autoscaling up to 2.
db_instance_class   = "db.serverless"
db_reader_count     = 1
db_reader_max       = 2
deletion_protection = false

# ElastiCache (Valkey): primary + 1 replica(s) in other AZs, automatic failover.
redis_node_type = "cache.t4g.medium"
redis_replicas  = 1
