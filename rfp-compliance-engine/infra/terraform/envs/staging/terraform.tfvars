# Staging: production-shaped but small. Replace the placeholders marked <...>.
name           = "rfp-stg"
domain_name    = "rfp-staging.example.com" # <your staging hostname>
hosted_zone_id = "Z0000000000000000000"    # <Route 53 zone id for example.com>
cluster_admin_arns = [
  "arn:aws:iam::123456789012:role/rfp-engine-github-terraform-staging", # <bootstrap output>
  "arn:aws:iam::123456789012:role/Admin",                               # <your own admin role/user>
]
deploy_role_arn = "arn:aws:iam::123456789012:role/rfp-engine-github-deploy-staging" # <bootstrap output>

single_nat_gateway  = true
node_instance_types = ["t3.xlarge", "t3a.xlarge"]
node_min_size       = 2
node_max_size       = 5
node_desired_size   = 2

db_instance_class   = "db.t4g.medium"
db_multi_az         = false
deletion_protection = false
redis_node_type     = "cache.t4g.small"
redis_replicas      = 0
