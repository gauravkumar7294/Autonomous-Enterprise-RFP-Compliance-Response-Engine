# ------------------------------------------------------------------ Redis (ElastiCache for Valkey)
# Holds the debounced ticket queue (ZSET), per-ticket run locks, webhook de-duplication keys and
# the pub/sub channel that fans live events out to every API pod's SSE clients.
#
# Cluster mode is OFF on purpose: the queue's Lua scripts and pub/sub assume a single keyspace.
# One primary handles this workload with a wide margin (it is a coordination store, not a cache);
# replicas in the other AZs are automatic-failover targets (~30 s, same endpoint).
#
# maxmemory-policy is noeviction: evicting a queue entry or a lock would silently drop a ticket.

resource "random_password" "redis" {
  length  = 48
  special = false # URL-safe: embedded in REDIS_URL
}

resource "aws_security_group" "redis" {
  name_prefix = "${var.name}-redis-"
  description = "ElastiCache: reachable from EKS nodes/pods only"
  vpc_id      = module.vpc.vpc_id
  tags        = merge(local.tags, { Name = "${var.name}-redis" })
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "redis_from_nodes" {
  security_group_id            = aws_security_group.redis.id
  referenced_security_group_id = module.eks.node_security_group_id
  ip_protocol                  = "tcp"
  from_port                    = 6379
  to_port                      = 6379
  description                  = "EKS pods"
}

resource "aws_elasticache_subnet_group" "this" {
  name       = "${var.name}-redis"
  subnet_ids = module.vpc.database_subnets
  tags       = local.tags
}

resource "aws_elasticache_parameter_group" "this" {
  name   = "${var.name}-valkey8"
  family = "valkey8"

  parameter {
    name  = "maxmemory-policy"
    value = "noeviction"
  }
  # Unacknowledged pub/sub and idle client connections are cleaned up by the server.
  parameter {
    name  = "timeout"
    value = "300"
  }

  tags = local.tags
}

resource "aws_kms_key" "redis" {
  description         = "${var.name} ElastiCache at-rest encryption"
  enable_key_rotation = true
  tags                = local.tags
}

resource "aws_cloudwatch_log_group" "redis_slow" {
  name              = "/aws/elasticache/${var.name}/slow-log"
  retention_in_days = 30
  tags              = local.tags
}

resource "aws_elasticache_replication_group" "this" {
  replication_group_id = var.name
  description          = "${var.name}: ticket queue, run locks, webhook dedup, live-event pub/sub"

  engine               = "valkey"
  engine_version       = "8.0"
  node_type            = var.redis_node_type
  port                 = 6379
  parameter_group_name = aws_elasticache_parameter_group.this.name

  num_cache_clusters         = 1 + var.redis_replicas
  automatic_failover_enabled = true
  multi_az_enabled           = true
  preferred_cache_cluster_azs = [
    for i in range(1 + var.redis_replicas) : local.azs[i % length(local.azs)]
  ]

  subnet_group_name  = aws_elasticache_subnet_group.this.name
  security_group_ids = [aws_security_group.redis.id]

  # TLS in transit (the app connects with a rediss:// URL) + AUTH token; KMS at rest.
  transit_encryption_enabled = true
  transit_encryption_mode    = "required"
  auth_token                 = random_password.redis.result
  auth_token_update_strategy = "ROTATE"
  at_rest_encryption_enabled = true
  kms_key_id                 = aws_kms_key.redis.arn

  snapshot_retention_limit   = 7
  snapshot_window            = "02:00-03:00"
  maintenance_window         = "sun:05:30-sun:06:30"
  auto_minor_version_upgrade = true
  apply_immediately          = false

  log_delivery_configuration {
    destination      = aws_cloudwatch_log_group.redis_slow.name
    destination_type = "cloudwatch-logs"
    log_format       = "json"
    log_type         = "slow-log"
  }

  tags = local.tags
}
