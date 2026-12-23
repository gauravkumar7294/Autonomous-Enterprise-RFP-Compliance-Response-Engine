# ===================================================================================================
# OBSERVABILITY extras (outside the cluster)
#   - SNS topic "revops-<env>-alerts": CloudWatch alarms AND Prometheus Alertmanager publish here.
#     Subscribe e-mail (var.alert_emails) or chat/PagerDuty endpoints to it.
#   - CloudWatch alarms for the managed data stores (Aurora writer/reader CPU, replica lag,
#     connections; Redis CPU/memory) - things Prometheus inside the cluster can't see directly.
#   - CloudWatch log group for application logs (e.g. a Fluent Bit / CloudWatch agent DaemonSet).
# In-cluster metrics, dashboards and app alerts are Prometheus/Grafana (modules/eks).
# ===================================================================================================

terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

data "aws_caller_identity" "current" {}

# SNS needs a customer-managed key so CloudWatch alarms are allowed to publish to an encrypted topic.
data "aws_iam_policy_document" "alerts_kms" {
  statement {
    sid       = "AccountAdmin"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
  }
  statement {
    sid       = "CloudWatchAlarmsPublish"
    actions   = ["kms:GenerateDataKey*", "kms:Decrypt"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
  }
}

resource "aws_kms_key" "alerts" {
  description             = "${var.name} SNS alert topic"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  policy                  = data.aws_iam_policy_document.alerts_kms.json
  tags                    = var.tags
}

resource "aws_kms_alias" "alerts" {
  name          = "alias/${var.name}-alerts"
  target_key_id = aws_kms_key.alerts.key_id
}

resource "aws_sns_topic" "alerts" {
  name              = "${var.name}-alerts"
  kms_master_key_id = aws_kms_key.alerts.arn
  tags              = var.tags
}

resource "aws_sns_topic_subscription" "email" {
  for_each  = toset(var.alert_emails)
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email" # each address must confirm the subscription e-mail
  endpoint  = each.value
}

resource "aws_cloudwatch_log_group" "application" {
  name              = "/revops/${var.environment}/application"
  retention_in_days = var.log_retention_days
  tags              = var.tags
}

# ---------------------------------------------------------------------------------------------------
# Aurora alarms
# ---------------------------------------------------------------------------------------------------
locals {
  alarm_actions = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "aurora_writer_cpu" {
  alarm_name          = "${var.name}-aurora-writer-cpu-high"
  alarm_description   = "Aurora writer CPU > ${var.aurora_cpu_alarm_threshold}% for 15 min. Writes can't scale out: consider a bigger instance class or moving reads to DATABASE_READ_URL."
  namespace           = "AWS/RDS"
  metric_name         = "CPUUtilization"
  dimensions          = { DBClusterIdentifier = var.aurora_cluster_id, Role = "WRITER" }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  threshold           = var.aurora_cpu_alarm_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "missing"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags
}

resource "aws_cloudwatch_metric_alarm" "aurora_reader_cpu" {
  alarm_name          = "${var.name}-aurora-reader-cpu-high"
  alarm_description   = "Average Aurora reader CPU > ${var.aurora_cpu_alarm_threshold}% for 15 min although replica autoscaling is on: autoscaling may be at its maximum."
  namespace           = "AWS/RDS"
  metric_name         = "CPUUtilization"
  dimensions          = { DBClusterIdentifier = var.aurora_cluster_id, Role = "READER" }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  threshold           = var.aurora_cpu_alarm_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "missing"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags
}

resource "aws_cloudwatch_metric_alarm" "aurora_replica_lag" {
  alarm_name          = "${var.name}-aurora-replica-lag-high"
  alarm_description   = "Max Aurora replica lag > ${var.aurora_replica_lag_ms_threshold} ms for 10 min: reads from DATABASE_READ_URL are stale."
  namespace           = "AWS/RDS"
  metric_name         = "AuroraReplicaLagMaximum"
  dimensions          = { DBClusterIdentifier = var.aurora_cluster_id }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 10
  datapoints_to_alarm = 8
  threshold           = var.aurora_replica_lag_ms_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags
}

resource "aws_cloudwatch_metric_alarm" "aurora_writer_connections" {
  alarm_name          = "${var.name}-aurora-writer-connections-high"
  alarm_description   = "Aurora writer connections > ${var.aurora_connections_alarm_threshold}: check pod counts / pool sizes, or enable RDS Proxy."
  namespace           = "AWS/RDS"
  metric_name         = "DatabaseConnections"
  dimensions          = { DBClusterIdentifier = var.aurora_cluster_id, Role = "WRITER" }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 2
  threshold           = var.aurora_connections_alarm_threshold
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "missing"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags
}

# ---------------------------------------------------------------------------------------------------
# Redis alarms (primary node = <replication group id>-001)
# ---------------------------------------------------------------------------------------------------
resource "aws_cloudwatch_metric_alarm" "redis_cpu" {
  alarm_name          = "${var.name}-redis-engine-cpu-high"
  alarm_description   = "Redis engine CPU > 80% for 15 min on the primary."
  namespace           = "AWS/ElastiCache"
  metric_name         = "EngineCPUUtilization"
  dimensions          = { CacheClusterId = "${var.redis_replication_group_id}-001" }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  threshold           = 80
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "missing"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags
}

resource "aws_cloudwatch_metric_alarm" "redis_memory" {
  alarm_name          = "${var.name}-redis-memory-high"
  alarm_description   = "Redis memory > 80% (noeviction policy: writes fail when full, n8n jobs would be rejected)."
  namespace           = "AWS/ElastiCache"
  metric_name         = "DatabaseMemoryUsagePercentage"
  dimensions          = { CacheClusterId = "${var.redis_replication_group_id}-001" }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 2
  threshold           = 80
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "missing"
  alarm_actions       = local.alarm_actions
  ok_actions          = local.alarm_actions
  tags                = var.tags
}
