# ===================================================================================================
# NETWORK - VPC across 3 AZs
#   public   /24 x3 : ALB (created by the AWS Load Balancer Controller) and NAT gateways
#   private  /19 x3 : EKS nodes and pods (VPC CNI gives every pod a VPC IP, hence the large ranges)
#   database /24 x3 : Aurora and ElastiCache (no route to the internet)
# NAT: one shared gateway in staging (cheap), one per AZ in production (an AZ outage can't cut egress).
# VPC endpoints keep S3 / ECR / STS / Secrets Manager traffic on the AWS network (and off NAT charges).
# ===================================================================================================

terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

data "aws_availability_zones" "available" {
  state = "available"
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

locals {
  azs = slice(data.aws_availability_zones.available.names, 0, 3)
}

module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 6.9"

  name = var.name
  cidr = var.vpc_cidr
  azs  = local.azs

  private_subnets  = [for i in range(3) : cidrsubnet(var.vpc_cidr, 3, i)]       # 10.x.0.0/19, .32/19, .64/19
  public_subnets   = [for i in range(3) : cidrsubnet(var.vpc_cidr, 8, 96 + i)]  # 10.x.96.0/24 ...
  database_subnets = [for i in range(3) : cidrsubnet(var.vpc_cidr, 8, 100 + i)] # 10.x.100.0/24 ...

  create_database_subnet_group       = true
  create_database_subnet_route_table = true # isolated: no NAT / IGW route

  enable_nat_gateway     = true
  single_nat_gateway     = var.single_nat_gateway
  one_nat_gateway_per_az = !var.single_nat_gateway

  enable_dns_hostnames = true
  enable_dns_support   = true

  # Subnet discovery tags:
  #  - kubernetes.io/role/elb           : the AWS Load Balancer Controller puts internet-facing ALBs here
  #  - kubernetes.io/role/internal-elb  : internal load balancers
  #  - karpenter.sh/discovery           : EC2NodeClass subnetSelectorTerms (Karpenter launches nodes here)
  public_subnet_tags = { "kubernetes.io/role/elb" = 1 }
  private_subnet_tags = {
    "kubernetes.io/role/internal-elb" = 1
    "karpenter.sh/discovery"          = var.cluster_name
  }

  # VPC flow logs (network audit trail) to CloudWatch Logs.
  enable_flow_log                                 = true
  create_flow_log_cloudwatch_log_group            = true
  create_flow_log_cloudwatch_iam_role             = true
  flow_log_max_aggregation_interval               = 60
  flow_log_cloudwatch_log_group_retention_in_days = var.flow_log_retention_days

  tags = var.tags
}

# ---------------------------------------------------------------------------------------------------
# VPC endpoints. S3 is a free Gateway endpoint (ECR image layers are served from S3); the others are
# Interface endpoints with private DNS, reachable from inside the VPC on 443 only.
# ---------------------------------------------------------------------------------------------------
resource "aws_security_group" "endpoints" {
  name_prefix = "${var.name}-vpce-"
  description = "Interface VPC endpoints: HTTPS from inside the VPC"
  vpc_id      = module.vpc.vpc_id
  tags        = merge(var.tags, { Name = "${var.name}-vpce" })
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "endpoints_https" {
  security_group_id = aws_security_group.endpoints.id
  cidr_ipv4         = var.vpc_cidr
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  description       = "HTTPS from the VPC"
}

module "vpc_endpoints" {
  source  = "terraform-aws-modules/vpc/aws//modules/vpc-endpoints"
  version = "~> 6.9"

  vpc_id             = module.vpc.vpc_id
  security_group_ids = [aws_security_group.endpoints.id]
  subnet_ids         = module.vpc.private_subnets

  endpoints = {
    s3 = {
      service         = "s3"
      service_type    = "Gateway"
      route_table_ids = concat(module.vpc.private_route_table_ids, module.vpc.database_route_table_ids)
      tags            = { Name = "${var.name}-s3" }
    }
    ecr_api = {
      service             = "ecr.api"
      private_dns_enabled = true
      tags                = { Name = "${var.name}-ecr-api" }
    }
    ecr_dkr = {
      service             = "ecr.dkr"
      private_dns_enabled = true
      tags                = { Name = "${var.name}-ecr-dkr" }
    }
    sts = {
      service             = "sts"
      private_dns_enabled = true
      tags                = { Name = "${var.name}-sts" }
    }
    secretsmanager = {
      service             = "secretsmanager"
      private_dns_enabled = true
      tags                = { Name = "${var.name}-secretsmanager" }
    }
  }

  tags = var.tags
}
