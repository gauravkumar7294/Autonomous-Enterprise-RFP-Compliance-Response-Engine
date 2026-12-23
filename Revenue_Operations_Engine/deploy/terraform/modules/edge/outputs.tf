output "cloudfront_domain" {
  description = "CloudFront domain (xxxx.cloudfront.net). Empty until alb_dns_name is set."
  value       = try(aws_cloudfront_distribution.this[0].domain_name, "")
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution id (for invalidations). Empty until alb_dns_name is set."
  value       = try(aws_cloudfront_distribution.this[0].id, "")
}

output "public_url" {
  description = "Public URL of the app."
  value       = var.domain_name != "" && var.hosted_zone_id != "" ? "https://${var.domain_name}" : try("https://${aws_cloudfront_distribution.this[0].domain_name}", "")
}

output "origin_header_secret_arn" {
  description = "Secrets Manager secret holding the X-Origin-Verify header value."
  value       = aws_secretsmanager_secret.origin_verify.arn
}

output "alb_security_group_id" {
  description = "ALB frontend SG (CloudFront ranges only) for alb.ingress.kubernetes.io/security-groups."
  value       = aws_security_group.alb.id
}

output "origin_certificate_arn" {
  description = "Regional ACM cert for origin.<domain> for alb.ingress.kubernetes.io/certificate-arn (empty without a domain)."
  value       = try(aws_acm_certificate_validation.origin[0].certificate_arn, "")
}

output "origin_host" {
  description = "Host name CloudFront uses to reach the ALB (also the Host header the ALB sees)."
  value       = local.origin_host
}

output "waf_web_acl_arn" {
  description = "WAF web ACL attached to CloudFront (empty until alb_dns_name is set)."
  value       = try(aws_wafv2_web_acl.this[0].arn, "")
}
