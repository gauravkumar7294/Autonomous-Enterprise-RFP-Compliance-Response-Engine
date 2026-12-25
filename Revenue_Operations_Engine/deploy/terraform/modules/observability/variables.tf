variable "name" {
  description = "Name prefix (revops-<env>)."
  type        = string
}

variable "environment" {
  description = "staging | production."
  type        = string
}

variable "alert_emails" {
  description = "E-mail addresses subscribed to the alert topic."
  type        = list(string)
  default     = []
}

variable "log_retention_days" {
  description = "Application log retention."
  type        = number
}

variable "aurora_cluster_id" {
  description = "Aurora cluster identifier."
  type        = string
}

variable "aurora_cpu_alarm_threshold" {
  description = "CPU % that raises the Aurora CPU alarms."
  type        = number
  default     = 80
}

variable "aurora_replica_lag_ms_threshold" {
  description = "Replica lag (ms) that raises the lag alarm."
  type        = number
  default     = 1000
}

variable "aurora_connections_alarm_threshold" {
  description = "Writer connection count that raises the connections alarm."
  type        = number
  default     = 800
}

variable "redis_replication_group_id" {
  description = "ElastiCache replication group id."
  type        = string
}

variable "tags" {
  description = "Tags for every resource."
  type        = map(string)
  default     = {}
}
