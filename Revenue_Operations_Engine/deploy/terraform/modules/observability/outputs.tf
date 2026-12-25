output "alerts_topic_arn" {
  description = "SNS alert topic."
  value       = aws_sns_topic.alerts.arn
}

output "alerts_kms_key_arn" {
  description = "KMS key of the alert topic (publishers need GenerateDataKey/Decrypt)."
  value       = aws_kms_key.alerts.arn
}

output "application_log_group" {
  description = "CloudWatch log group for application logs."
  value       = aws_cloudwatch_log_group.application.name
}
