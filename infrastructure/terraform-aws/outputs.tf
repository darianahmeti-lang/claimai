output "load_balancer_dns_name" {
  description = "Point the production DNS record (Cloudflare) at this name."
  value       = aws_lb.app.dns_name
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
  description = "Populate the JSON keys listed in the README before the first deployment."
  value       = aws_secretsmanager_secret.app_secrets.arn
}

output "secrets_manager_name" {
  value = aws_secretsmanager_secret.app_secrets.name
}

# --- Values the CI/CD workflow needs (set them as GitHub Actions variables) -----

output "ecs_cluster_name" {
  value = aws_ecs_cluster.main.name
}

output "ecs_web_service_name" {
  value = aws_ecs_service.web.name
}

output "ecs_worker_service_name" {
  value = aws_ecs_service.worker.name
}

output "ecs_migrate_task_family" {
  value = aws_ecs_task_definition.migrate.family
}

output "ecs_web_task_family" {
  value = aws_ecs_task_definition.web.family
}

output "ecs_worker_task_family" {
  value = aws_ecs_task_definition.worker.family
}

output "ecr_web_repository_url" {
  value = aws_ecr_repository.web.repository_url
}

output "ecr_worker_repository_url" {
  value = aws_ecr_repository.worker.repository_url
}

output "github_deploy_role_arn" {
  description = "Set as the AWS_DEPLOY_ROLE_ARN GitHub Actions variable. This is a role ARN, not a credential — there are no long-lived AWS keys in this setup."
  value       = aws_iam_role.github_deploy.arn
}

output "migrate_task_network_configuration" {
  description = "awsvpc configuration for `aws ecs run-task` — the migration task runs in the private app subnets."
  value = {
    subnets         = local.app_subnet_ids
    security_groups = [aws_security_group.app.id]
  }
}

output "alarm_topic_arn" {
  value = aws_sns_topic.alarms.arn
}
