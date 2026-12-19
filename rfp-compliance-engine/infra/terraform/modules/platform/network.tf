data "aws_availability_zones" "available" {
  state = "available"
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

data "aws_caller_identity" "current" {}

locals {
  azs        = slice(data.aws_availability_zones.available.names, 0, 3)
  account_id = data.aws_caller_identity.current.account_id
  tags       = merge(var.tags, { Project = "rfp-engine", Environment = var.environment, ManagedBy = "terraform" })
}

# 3 AZs. Private /19s are large because the VPC CNI gives every pod a VPC IP.
module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 6.0"

  name = var.name
  cidr = var.vpc_cidr
  azs  = local.azs

  private_subnets     = [for i in range(3) : cidrsubnet(var.vpc_cidr, 3, i)]       # 10.0.0.0/19 ...
  public_subnets      = [for i in range(3) : cidrsubnet(var.vpc_cidr, 8, 96 + i)]  # 10.0.96.0/24 ...
  database_subnets    = [for i in range(3) : cidrsubnet(var.vpc_cidr, 8, 100 + i)] # 10.0.100.0/24 ...
  elasticache_subnets = [for i in range(3) : cidrsubnet(var.vpc_cidr, 8, 104 + i)] # 10.0.104.0/24 ...

  create_database_subnet_group    = true
  create_elasticache_subnet_group = true

  enable_nat_gateway     = true
  single_nat_gateway     = var.single_nat_gateway
  one_nat_gateway_per_az = !var.single_nat_gateway
  enable_dns_hostnames   = true
  enable_dns_support     = true

  public_subnet_tags  = { "kubernetes.io/role/elb" = 1 }
  private_subnet_tags = { "kubernetes.io/role/internal-elb" = 1 }

  # Network audit trail.
  enable_flow_log                                 = true
  create_flow_log_cloudwatch_log_group            = true
  create_flow_log_cloudwatch_iam_role             = true
  flow_log_cloudwatch_log_group_retention_in_days = 30

  tags = local.tags
}

# S3 traffic from pods stays on the AWS network (and skips NAT data charges).
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = module.vpc.vpc_id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = module.vpc.private_route_table_ids
  tags              = merge(local.tags, { Name = "${var.name}-s3" })
}
