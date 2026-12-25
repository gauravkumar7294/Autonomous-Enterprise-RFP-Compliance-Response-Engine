variable "name" {
  description = "Name prefix (revops-<env>)."
  type        = string
}

variable "environment" {
  description = "staging | production."
  type        = string
}

variable "vpc_id" {
  description = "VPC id (for the ALB frontend security group)."
  type        = string
}

variable "vpc_cidr" {
  description = "VPC CIDR (ALB egress to pod IPs)."
  type        = string
}

variable "alb_dns_name" {
  description = "DNS name of the ALB created by the AWS Load Balancer Controller. Empty = CloudFront/WAF not created yet."
  type        = string
  default     = ""
}

variable "domain_name" {
  description = "Public host name served by CloudFront (e.g. revops.example.com). Empty = *.cloudfront.net only."
  type        = string
  default     = ""
}

variable "hosted_zone_id" {
  description = "Route53 hosted zone of domain_name."
  type        = string
  default     = ""
}

variable "price_class" {
  description = "CloudFront price class."
  type        = string
  default     = "PriceClass_100"
}

variable "waf_rate_limit" {
  description = "Max requests per IP per 5-minute window before WAF blocks."
  type        = number
  default     = 2000
}

variable "secret_prefix" {
  description = "Secrets Manager name prefix (revops/<env>)."
  type        = string
}

variable "secrets_kms_key_arn" {
  description = "KMS key for the origin header secret."
  type        = string
}

variable "tags" {
  description = "Tags for every resource."
  type        = map(string)
  default     = {}
}
