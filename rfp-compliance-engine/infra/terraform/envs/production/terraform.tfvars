# Production, sized for ~10,000 users. Replace the placeholders marked <...>.
name           = "rfp-prod"
domain_name    = "rfp.example.com"      # <your production hostname>
hosted_zone_id = "Z0000000000000000000" # <Route 53 zone id for example.com>
cluster_admin_arns = [
  "arn:aws:iam::123456789012:role/rfp-engine-github-terraform-production", # <bootstrap output>
  "arn:aws:iam::123456789012:role/Admin",                                  # <your own admin role/user>
]
deploy_role_arn = "arn:aws:iam::123456789012:role/rfp-engine-github-deploy-production" # <bootstrap output>

single_nat_gateway  = false # one NAT per AZ: an AZ outage can't cut off the others
node_instance_types = ["m7i.xlarge", "m6i.xlarge", "m7a.xlarge"]
node_min_size       = 3
node_max_size       = 20
node_desired_size   = 3

db_instance_class   = "db.r7g.xlarge"
db_multi_az         = true
deletion_protection = true
redis_node_type     = "cache.r7g.large"
redis_replicas      = 1
