# ===================================================================================================
# DATABASE - Aurora PostgreSQL, scaled HORIZONTALLY for reads
#
#   writer   (1)          : all writes                         -> DATABASE_URL      (cluster endpoint)
#   readers  (min..max)   : dashboards, reports, agent lookups  -> DATABASE_READ_URL (reader endpoint)
#
#   - Application Auto Scaling adds Aurora Replicas when average reader CPU or connections exceed the
#     targets and removes them (only the ones it added) when load falls. New replicas join the reader
#     endpoint automatically: the app needs no change.
#   - Storage is shared and auto-grows (6 copies across 3 AZs); a reader is promoted automatically if
#     the writer fails (~30 s).
#   - Optional RDS Proxy pools connections in front of the writer (many short-lived pods / n8n workers).
#
# Master credentials: Aurora generates and stores them in Secrets Manager itself
# (manage_master_user_password), encrypted with this module's KMS key. Terraform never sees them.
#
# ---------------------------------------------------------------------------------------------------
# n8n DATABASE (same cluster, separate database) - one-time bootstrap after the first apply.
# Run from a pod in the cluster (e.g. `kubectl run psql --rm -it --image=postgres:17 -- bash`), with
# the master credentials from the secret in the `aurora_master_secret_arn` output:
#
#   CREATE ROLE revops_app LOGIN PASSWORD '<generate>';
#   GRANT ALL ON DATABASE revops TO revops_app;
#   CREATE ROLE n8n LOGIN PASSWORD '<generate>';
#   CREATE DATABASE n8n OWNER n8n;
#
# Then put the resulting URLs into the app secret (revops/<env>/app), never into code or tfvars:
#   DATABASE_URL      = postgres://revops_app:<pw>@<aurora_writer_endpoint>:5432/revops?sslmode=require
#   DATABASE_READ_URL = postgres://revops_app:<pw>@<aurora_reader_endpoint>:5432/revops?sslmode=require
#   DB_POSTGRESDB_*   = n8n / <pw> / <aurora_writer_endpoint> / n8n
# deploy/postgres-init.sql holds the application schema bootstrap used locally; run it the same way.
# ===================================================================================================

terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

resource "aws_kms_key" "db" {
  description             = "${var.name} Aurora storage, Performance Insights and master secret"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  tags                    = var.tags
}

resource "aws_kms_alias" "db" {
  name          = "alias/${var.name}-aurora"
  target_key_id = aws_kms_key.db.key_id
}

# Latest minor of the requested major (e.g. 17 -> 17.x), resolved at plan time.
data "aws_rds_engine_version" "postgres" {
  engine  = "aurora-postgresql"
  version = var.engine_major_version
  latest  = true
}

locals {
  # Performance Insights + Enhanced Monitoring are set per instance (the cluster-level arguments
  # only apply to Multi-AZ DB clusters, not to Aurora).
  instance_defaults = {
    performance_insights_enabled          = true
    performance_insights_kms_key_id       = aws_kms_key.db.arn
    performance_insights_retention_period = 7
    monitoring_interval                   = 60
  }

  # Writer + the baseline readers (= autoscaling minimum). Replicas beyond the minimum are created
  # by Application Auto Scaling and are not in Terraform state.
  instances = merge(
    { writer = merge(local.instance_defaults, { promotion_tier = 0 }) },
    { for i in range(var.min_readers) : "reader-${i + 1}" => merge(local.instance_defaults, { promotion_tier = 1 }) },
  )
}

module "aurora" {
  source  = "terraform-aws-modules/rds-aurora/aws"
  version = "~> 10.4"

  name           = var.name
  engine         = "aurora-postgresql"
  engine_version = data.aws_rds_engine_version.postgres.version_actual
  database_name  = var.database_name
  port           = 5432

  master_username                                        = var.master_username
  manage_master_user_password                            = true
  master_user_secret_kms_key_id                          = aws_kms_key.db.arn
  manage_master_user_password_rotation                   = var.rotate_master_password
  master_user_password_rotate_immediately                = false
  master_user_password_rotation_automatically_after_days = var.rotate_master_password ? 30 : null

  cluster_instance_class = var.instance_class
  instances              = local.instances
  instance_timeouts      = { create = "90m", update = "90m", delete = "90m" }

  # Serverless v2 range, used only when instance_class = "db.serverless" (vertical scaling on top of
  # the horizontal reader scaling).
  serverlessv2_scaling_configuration = var.instance_class == "db.serverless" ? {
    min_capacity = var.serverless_min_acu
    max_capacity = var.serverless_max_acu
  } : null

  vpc_id                 = var.vpc_id
  create_db_subnet_group = false
  db_subnet_group_name   = var.db_subnet_group_name

  # Security group: PostgreSQL only from the EKS node security group (pods share it).
  create_security_group = true
  security_group_ingress_rules = {
    eks_nodes = {
      referenced_security_group_id = var.allowed_security_group_id
      from_port                    = 5432
      to_port                      = 5432
      description                  = "PostgreSQL from EKS nodes/pods"
    }
  }

  storage_encrypted         = true
  kms_key_id                = aws_kms_key.db.arn
  network_type              = "IPV4"
  deletion_protection       = var.deletion_protection
  skip_final_snapshot       = !var.deletion_protection
  final_snapshot_identifier = "${var.name}-final"
  copy_tags_to_snapshot     = true

  backup_retention_period      = var.backup_retention_days
  preferred_backup_window      = "03:00-04:00"
  preferred_maintenance_window = "sun:04:30-sun:05:30"
  apply_immediately            = false
  auto_minor_version_upgrade   = true

  # Enhanced Monitoring role (instances use monitoring_interval = 60, see local.instance_defaults).
  create_monitoring_role = true
  iam_role_name          = "${var.name}-rds-monitoring"

  # PostgreSQL logs (incl. slow queries) to CloudWatch Logs.
  enabled_cloudwatch_logs_exports        = ["postgresql"]
  create_cloudwatch_log_group            = true
  cloudwatch_log_group_retention_in_days = var.log_retention_days

  cluster_parameter_group = {
    name        = "${var.name}-apg"
    description = "${var.name} cluster parameters"
    family      = data.aws_rds_engine_version.postgres.parameter_group_family
    parameters = [
      { name = "rds.force_ssl", value = "1" },                                      # TLS only
      { name = "log_min_duration_statement", value = tostring(var.slow_query_ms) }, # slow-query log
      { name = "log_lock_waits", value = "1" },                                     # lock contention
      { name = "idle_in_transaction_session_timeout", value = "60000" },            # crashed pods can't hold locks
      { name = "shared_preload_libraries", value = "pg_stat_statements", apply_method = "pending-reboot" },
    ]
  }

  # ------------------------------------------------------------------ horizontal read scaling (CPU)
  autoscaling_enabled            = true
  autoscaling_min_capacity       = var.min_readers
  autoscaling_max_capacity       = var.max_readers
  autoscaling_policy_name        = "${var.name}-readers-cpu"
  predefined_metric_type         = "RDSReaderAverageCPUUtilization"
  autoscaling_target_cpu         = var.target_cpu
  autoscaling_scale_out_cooldown = 300
  autoscaling_scale_in_cooldown  = 900 # a new replica takes ~10 min to create; don't flap

  tags = var.tags
}

# ------------------------------------------------------------------ horizontal read scaling (connections)
# Second target-tracking policy on the same scalable target the module created. Application Auto
# Scaling scales out if EITHER policy asks for it and only scales in when BOTH allow it.
resource "aws_appautoscaling_policy" "readers_connections" {
  name               = "${var.name}-readers-connections"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = "rds"
  scalable_dimension = "rds:cluster:ReadReplicaCount"
  resource_id        = "cluster:${module.aurora.cluster_id}"

  target_tracking_scaling_policy_configuration {
    predefined_metric_specification {
      predefined_metric_type = "RDSReaderAverageDatabaseConnections"
    }
    target_value       = var.target_connections
    scale_out_cooldown = 300
    scale_in_cooldown  = 900
  }

  depends_on = [module.aurora]
}

# ===================================================================================================
# Optional RDS Proxy (var.enable_rds_proxy): connection pooling + faster failover for the writer.
# Uses the Aurora-managed master secret. Point DATABASE_URL at the `rds_proxy_endpoint` output.
# ===================================================================================================
data "aws_iam_policy_document" "proxy_trust" {
  count = var.enable_rds_proxy ? 1 : 0
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["rds.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "proxy" {
  count = var.enable_rds_proxy ? 1 : 0
  statement {
    actions   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
    resources = [module.aurora.cluster_master_user_secret[0].secret_arn]
  }
  statement {
    actions   = ["kms:Decrypt"]
    resources = [aws_kms_key.db.arn]
    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["secretsmanager.${var.region}.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "proxy" {
  count              = var.enable_rds_proxy ? 1 : 0
  name               = "${var.name}-rds-proxy"
  assume_role_policy = data.aws_iam_policy_document.proxy_trust[0].json
  tags               = var.tags
}

resource "aws_iam_role_policy" "proxy" {
  count  = var.enable_rds_proxy ? 1 : 0
  name   = "read-master-secret"
  role   = aws_iam_role.proxy[0].id
  policy = data.aws_iam_policy_document.proxy[0].json
}

resource "aws_security_group" "proxy" {
  count       = var.enable_rds_proxy ? 1 : 0
  name_prefix = "${var.name}-rds-proxy-"
  description = "RDS Proxy: PostgreSQL from EKS nodes/pods"
  vpc_id      = var.vpc_id
  tags        = merge(var.tags, { Name = "${var.name}-rds-proxy" })
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "proxy_from_nodes" {
  count                        = var.enable_rds_proxy ? 1 : 0
  security_group_id            = aws_security_group.proxy[0].id
  referenced_security_group_id = var.allowed_security_group_id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "PostgreSQL from EKS nodes/pods"
}

resource "aws_vpc_security_group_egress_rule" "proxy_to_db" {
  count                        = var.enable_rds_proxy ? 1 : 0
  security_group_id            = aws_security_group.proxy[0].id
  referenced_security_group_id = module.aurora.security_group_id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "To Aurora"
}

resource "aws_vpc_security_group_ingress_rule" "db_from_proxy" {
  count                        = var.enable_rds_proxy ? 1 : 0
  security_group_id            = module.aurora.security_group_id
  referenced_security_group_id = aws_security_group.proxy[0].id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "PostgreSQL from RDS Proxy"
}

resource "aws_db_proxy" "this" {
  count                  = var.enable_rds_proxy ? 1 : 0
  name                   = var.name
  engine_family          = "POSTGRESQL"
  role_arn               = aws_iam_role.proxy[0].arn
  vpc_subnet_ids         = var.database_subnet_ids
  vpc_security_group_ids = [aws_security_group.proxy[0].id]
  require_tls            = true
  idle_client_timeout    = 1800

  auth {
    auth_scheme = "SECRETS"
    iam_auth    = "DISABLED"
    secret_arn  = module.aurora.cluster_master_user_secret[0].secret_arn
  }

  tags = var.tags
}

resource "aws_db_proxy_default_target_group" "this" {
  count         = var.enable_rds_proxy ? 1 : 0
  db_proxy_name = aws_db_proxy.this[0].name
  connection_pool_config {
    max_connections_percent      = 90
    max_idle_connections_percent = 50
    connection_borrow_timeout    = 120
  }
}

resource "aws_db_proxy_target" "this" {
  count                 = var.enable_rds_proxy ? 1 : 0
  db_proxy_name         = aws_db_proxy.this[0].name
  target_group_name     = aws_db_proxy_default_target_group.this[0].name
  db_cluster_identifier = module.aurora.cluster_id
}
