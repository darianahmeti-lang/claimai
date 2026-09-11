output "load_balancer_dns_name" {
  value = aws_lb.app.dns_name
}

output "database_endpoint" {
  value     = aws_db_instance.postgres.endpoint
  sensitive = true
}

output "redis_endpoint" {
  value = aws_elasticache_cluster.redis.cache_nodes[0].address
}

output "documents_bucket" {
  value = aws_s3_bucket.documents.bucket
}

output "secrets_manager_arn" {
  value = aws_secretsmanager_secret.app_secrets.arn
}
