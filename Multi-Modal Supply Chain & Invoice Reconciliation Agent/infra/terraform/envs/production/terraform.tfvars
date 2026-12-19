# Production. Replace the placeholders marked <...>.
name           = "recon-prod"
domain_name    = "recon.example.com"    # <your production hostname>
hosted_zone_id = "Z0000000000000000000" # <Route 53 zone id for example.com>
cluster_admin_arns = [
  "arn:aws:iam::123456789012:role/recon-github-terraform-production", # <bootstrap output>
  "arn:aws:iam::123456789012:role/Admin",                             # <your own admin role/user>
]
deploy_role_arn = "arn:aws:iam::123456789012:role/recon-github-deploy-production" # <bootstrap output>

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

# Temporal Cloud namespace (API key goes in the integrations secret, never here).
temporal_address   = "recon-prod.abc12.tmprl.cloud:7233" # <your namespace endpoint>
temporal_namespace = "recon-prod.abc12"                  # <your namespace>
