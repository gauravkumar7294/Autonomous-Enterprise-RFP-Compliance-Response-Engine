variable "name" {
  description = "Name prefix (revops-<env>)."
  type        = string
}

variable "cluster_name" {
  description = "EKS cluster name, used for the karpenter.sh/discovery subnet tag."
  type        = string
}

variable "vpc_cidr" {
  description = "VPC CIDR block (a /16 is expected by the subnet math)."
  type        = string
}

variable "single_nat_gateway" {
  description = "true = one shared NAT gateway (staging); false = one NAT gateway per AZ (production)."
  type        = bool
}

variable "flow_log_retention_days" {
  description = "Retention of the VPC flow log group."
  type        = number
  default     = 30
}

variable "tags" {
  description = "Tags for every resource."
  type        = map(string)
  default     = {}
}
