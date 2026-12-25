# ------------------------------------------------------------------ Aurora PostgreSQL 17 (horizontally scaled reads)
# One writer + N readers across AZs on shared, auto-growing storage (up to 128 TiB, 6 copies over 3 AZs).
#  - Writes go to the cluster (writer) endpoint: DATABASE_URL.
#  - Reads (dashboard metrics, agent stats, incident clustering, audit history) go to the reader endpoint: DATABASE_READ_URL. It
#    load-balances across every replica, including the ones Aurora Auto Scaling adds under load.
#  - A reader in another AZ is promoted automatically if the writer fails (~30 s failover).

resource "random_password" "db" {
  length  = 32
  special = false # URL-safe: it is embedded in DATABASE_URL
}

resource "aws_security_group" "db" {
  name_prefix = "${var.name}-db-"
  description = "Aurora PostgreSQL: reachable from EKS nodes/pods only"
  vpc_id      = module.vpc.vpc_id
  tags        = merge(local.tags, { Name = "${var.name}-db" })
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "db_from_nodes" {
  security_group_id            = aws_security_group.db.id
  referenced_security_group_id = module.eks.node_security_group_id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "EKS pods"
}

data "aws_rds_engine_version" "postgres" {
  engine  = "aurora-postgresql"
  version = var.db_engine_major_version
  latest  = true
}

resource "aws_rds_cluster_parameter_group" "this" {
  name_prefix = "${var.name}-apg-"
  family      = data.aws_rds_engine_version.postgres.parameter_group_family

  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "1000" # log queries slower than 1s
  }
  parameter {
    name  = "idle_in_transaction_session_timeout"
    value = "60000" # a crashed pod can't hold locks for long
  }

  tags = local.tags
  lifecycle { create_before_destroy = true }
}

data "aws_iam_policy_document" "rds_monitoring_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["monitoring.rds.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "rds_monitoring" {
  name               = "${var.name}-rds-monitoring"
  assume_role_policy = data.aws_iam_policy_document.rds_monitoring_trust.json
  tags               = local.tags
}

resource "aws_iam_role_policy_attachment" "rds_monitoring" {
  role       = aws_iam_role.rds_monitoring.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonRDSEnhancedMonitoringRole"
}

resource "aws_kms_key" "db" {
  description         = "${var.name} Aurora storage and Performance Insights"
  enable_key_rotation = true
  tags                = local.tags
}

resource "aws_rds_cluster" "this" {
  cluster_identifier = var.name
  engine             = "aurora-postgresql"
  engine_version     = data.aws_rds_engine_version.postgres.version_actual

  database_name   = "support"
  master_username = "support"
  master_password = random_password.db.result
  port            = 5432

  db_subnet_group_name            = module.vpc.database_subnet_group_name
  vpc_security_group_ids          = [aws_security_group.db.id]
  db_cluster_parameter_group_name = aws_rds_cluster_parameter_group.this.name
  storage_encrypted               = true
  kms_key_id                      = aws_kms_key.db.arn

  # Serverless v2 capacity range: used by instances whose class is "db.serverless", which then
  # also scale vertically (in 0.5 ACU steps) on top of the horizontal reader autoscaling below.
  dynamic "serverlessv2_scaling_configuration" {
    for_each = var.db_instance_class == "db.serverless" ? [1] : []
    content {
      min_capacity = var.db_serverless_min_acu
      max_capacity = var.db_serverless_max_acu
    }
  }

  backup_retention_period         = var.db_backup_retention_days
  preferred_backup_window         = "03:00-04:00"
  preferred_maintenance_window    = "sun:04:30-sun:05:30"
  copy_tags_to_snapshot           = true
  deletion_protection             = var.deletion_protection
  skip_final_snapshot             = !var.deletion_protection
  final_snapshot_identifier       = "${var.name}-final"
  enabled_cloudwatch_logs_exports = ["postgresql"]
  apply_immediately               = false

  tags = local.tags

  # Minor versions are upgraded by AWS in the maintenance window; don't fight it on every plan.
  lifecycle { ignore_changes = [engine_version] }
}

# Writer (promotion tier 0) + baseline readers spread over the AZs. Readers are the failover targets.
resource "aws_rds_cluster_instance" "this" {
  count = 1 + var.db_reader_count

  identifier         = "${var.name}-${count.index}"
  cluster_identifier = aws_rds_cluster.this.id
  engine             = aws_rds_cluster.this.engine
  engine_version     = aws_rds_cluster.this.engine_version
  instance_class     = var.db_instance_class
  availability_zone  = local.azs[count.index % length(local.azs)]
  promotion_tier     = count.index == 0 ? 0 : 1

  db_subnet_group_name                  = module.vpc.database_subnet_group_name
  publicly_accessible                   = false
  ca_cert_identifier                    = "rds-ca-rsa2048-g1"
  auto_minor_version_upgrade            = true
  performance_insights_enabled          = true
  performance_insights_kms_key_id       = aws_kms_key.db.arn
  performance_insights_retention_period = 7
  monitoring_interval                   = 60
  monitoring_role_arn                   = aws_iam_role.rds_monitoring.arn

  tags = local.tags
  lifecycle { ignore_changes = [engine_version] }
}

# ------------------------------------------------------------------ Read-replica autoscaling (horizontal)
# Aurora Auto Scaling adds replicas when average reader CPU or connections cross the target, and
# removes them (only the ones it added) after traffic falls. New replicas join the reader endpoint
# automatically, so the app needs no change to use them.
resource "aws_appautoscaling_target" "db_readers" {
  service_namespace  = "rds"
  resource_id        = "cluster:${aws_rds_cluster.this.id}"
  scalable_dimension = "rds:cluster:ReadReplicaCount"
  min_capacity       = var.db_reader_count
  max_capacity       = var.db_reader_max

  depends_on = [aws_rds_cluster_instance.this]
}

resource "aws_appautoscaling_policy" "db_readers_cpu" {
  name               = "${var.name}-readers-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.db_readers.service_namespace
  resource_id        = aws_appautoscaling_target.db_readers.resource_id
  scalable_dimension = aws_appautoscaling_target.db_readers.scalable_dimension

  target_tracking_scaling_policy_configuration {
    predefined_metric_specification {
      predefined_metric_type = "RDSReaderAverageCPUUtilization"
    }
    target_value       = var.db_reader_target_cpu
    scale_out_cooldown = 300
    scale_in_cooldown  = 900 # a new replica takes ~10 min to create; don't flap
  }
}

resource "aws_appautoscaling_policy" "db_readers_connections" {
  name               = "${var.name}-readers-connections"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.db_readers.service_namespace
  resource_id        = aws_appautoscaling_target.db_readers.resource_id
  scalable_dimension = aws_appautoscaling_target.db_readers.scalable_dimension

  target_tracking_scaling_policy_configuration {
    predefined_metric_specification {
      predefined_metric_type = "RDSReaderAverageDatabaseConnections"
    }
    target_value       = var.db_reader_target_connections
    scale_out_cooldown = 300
    scale_in_cooldown  = 900
  }
}
