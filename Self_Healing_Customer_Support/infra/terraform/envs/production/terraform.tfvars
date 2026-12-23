# Production. Replace the placeholders marked <...>.
name           = "support-prod"
domain_name    = "support.example.com"  # <your production hostname>
hosted_zone_id = "Z0000000000000000000" # <Route 53 zone id for example.com>
cluster_admin_arns = [
  "arn:aws:iam::123456789012:role/support-github-terraform-production", # <bootstrap output>
  "arn:aws:iam::123456789012:role/Admin",                               # <your own admin role/user>
]
deploy_role_arn = "arn:aws:iam::123456789012:role/support-github-deploy-production" # <bootstrap output>

# Who may open the operator console (it has no login of its own). Webhooks are always reachable.
console_allowed_cidrs = ["203.0.113.0/24"] # <your office / VPN egress ranges>

single_nat_gateway  = false # one NAT per AZ: an AZ outage can't cut off the others
node_instance_types = ["m7i.xlarge", "m6i.xlarge", "m7a.xlarge"]
node_min_size       = 3
node_max_size       = 20
node_desired_size   = 3

# Aurora: 1 writer + 2 baseline readers (one per other AZ); Aurora Auto Scaling adds up to 8 readers.
db_instance_class   = "db.r7g.xlarge"
db_reader_count     = 2
db_reader_max       = 8
deletion_protection = true

# ElastiCache (Valkey): primary + 2 replica(s) in other AZs, automatic failover.
redis_node_type = "cache.r7g.large"
redis_replicas  = 2
