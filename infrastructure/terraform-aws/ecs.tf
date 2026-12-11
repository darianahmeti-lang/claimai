# --- Compute: ECS on Fargate ----------------------------------------------------
#
# Three long-running services plus one on-demand task:
#
#   web      — the Next.js server, the only thing behind the load balancer
#   worker   — the BullMQ background processor, no inbound traffic at all
#   clamav   — the real malware scanner, reachable only from the app tier
#   migrate  — a one-off `prisma migrate deploy` task, started by CI/CD
#
# Web and worker are separate services from separate Docker build targets;
# they are never two processes in one container, so the worker can be
# restarted, scaled, or rolled back independently of request handling.

# CloudWatch Logs are encrypted at rest with an AWS-managed key by default.
# The application logger already redacts credentials, tokens and claim
# free text before anything is written (src/lib/logger.ts).
resource "aws_cloudwatch_log_group" "web" {
  name              = "/ecs/${local.name}/web"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "worker" {
  name              = "/ecs/${local.name}/worker"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "clamav" {
  name              = "/ecs/${local.name}/clamav"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "migrate" {
  name              = "/ecs/${local.name}/migrate"
  retention_in_days = var.log_retention_days
}

resource "aws_service_discovery_http_namespace" "main" {
  name        = local.name
  description = "Service Connect namespace for ${local.name}"
}

resource "aws_ecs_cluster" "main" {
  name = local.name

  setting {
    name  = "containerInsights"
    value = "enabled"
  }

  service_connect_defaults {
    namespace = aws_service_discovery_http_namespace.main.arn
  }
}

resource "aws_ecs_cluster_capacity_providers" "main" {
  cluster_name       = aws_ecs_cluster.main.name
  capacity_providers = ["FARGATE"]

  default_capacity_provider_strategy {
    capacity_provider = "FARGATE"
    weight            = 1
  }
}

# --- Security group for the scanner tier ----------------------------------------

resource "aws_security_group" "clamav" {
  name_prefix = "${local.name}-clamav-"
  description = "clamd — reachable only from the application tier"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "clamd INSTREAM from web/worker tasks"
    from_port       = 3310
    to_port         = 3310
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }

  # Outbound is required so freshclam can refresh the signature database.
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# --- Shared container configuration ---------------------------------------------

locals {
  web_image      = "${aws_ecr_repository.web.repository_url}:${var.image_tag}"
  worker_image   = "${aws_ecr_repository.worker.repository_url}:${var.image_tag}"
  app_subnet_ids = [for s in aws_subnet.app : s.id]

  # Non-secret configuration. Everything with a credential in it is in
  # `app_secrets` below instead and is injected by the ECS agent, so no
  # secret value ever appears in a task definition, a Terraform state diff,
  # or a `describe-task-definition` output.
  app_environment = concat([
    { name = "NODE_ENV", value = "production" },
    { name = "APP_ENV", value = "production" },
    { name = "APP_URL", value = var.app_url },
    { name = "APP_NAME", value = var.app_name },
    { name = "PRODUCTION_DATA_ALLOWED", value = tostring(var.production_data_allowed) },

    { name = "LEGAL_COMPANY_NAME", value = var.legal_company_name },
    { name = "LEGAL_COMPANY_ADDRESS", value = var.legal_company_address },
    { name = "LEGAL_CONTACT_EMAIL", value = var.legal_contact_email },

    { name = "STORAGE_PROVIDER", value = "s3" },
    { name = "STORAGE_REGION", value = var.region },
    { name = "STORAGE_BUCKET", value = aws_s3_bucket.documents.bucket },
    { name = "STORAGE_FORCE_PATH_STYLE", value = "false" },
    { name = "STORAGE_SIGNED_URL_TTL_SECONDS", value = "120" },

    { name = "MALWARE_SCAN_PROVIDER", value = "clamav" },
    { name = "CLAMAV_HOST", value = "clamav" },
    { name = "CLAMAV_PORT", value = "3310" },

    { name = "EMAIL_PROVIDER", value = "smtp" },
    { name = "MAIL_FROM", value = var.mail_from },
    { name = "SUPPORT_EMAIL", value = var.support_email },
    { name = "SMTP_HOST", value = var.smtp_host },
    { name = "SMTP_PORT", value = tostring(var.smtp_port) },
    # Port 587 is STARTTLS, which nodemailer negotiates with secure=false.
    # Only implicit-TLS port 465 takes secure=true.
    { name = "SMTP_SECURE", value = tostring(var.smtp_port == 465) },

    { name = "AI_PROVIDER", value = var.ai_provider },
    { name = "AI_MODEL", value = var.ai_model },
    { name = "AI_DATA_RETENTION_MODE", value = "no_training" },
    { name = "AI_PROVIDER_REGION", value = var.ai_provider_region },

    { name = "BILLING_PROVIDER", value = "mock" },

    { name = "TURNSTILE_SITE_KEY", value = var.turnstile_site_key },

    { name = "CORS_ALLOWED_ORIGINS", value = var.cors_allowed_origins != "" ? var.cors_allowed_origins : var.app_url },
    # Proxies that append to X-Forwarded-For in front of the app; see variables.tf before raising it to 2.
    { name = "TRUSTED_PROXY_HOPS", value = tostring(var.trusted_proxy_hops) },
    { name = "LOG_LEVEL", value = var.log_level },

    { name = "FEATURE_AI_ANALYSIS", value = tostring(var.ai_provider != "mock") },
    { name = "FEATURE_CUSTOMER_PORTAL", value = "false" },
    { name = "FEATURE_STRIPE", value = "false" },
    { name = "FEATURE_SSO", value = tostring(var.feature_sso) },
    { name = "FEATURE_WEBHOOKS", value = "false" },
  ], local.legal_optional_environment)

  # Optional provider details are passed only when set, so an unset one is
  # absent from the task definition rather than an empty entry.
  legal_optional_environment = [
    for name, value in {
      LEGAL_PHONE           = var.legal_phone
      LEGAL_REPRESENTATIVES = var.legal_representatives
      LEGAL_REGISTER_ENTRY  = var.legal_register_entry
      LEGAL_VAT_ID          = var.legal_vat_id
    } : { name = name, value = value } if value != ""
  ]

  # Pulled from individual JSON keys of the single app secret. These keys
  # must exist before the first deployment or the task will fail to start —
  # by design, so a half-configured environment never boots.
  app_secrets = [
    for key in [
      "DATABASE_URL",
      "REDIS_URL",
      "SESSION_SECRET",
      "CSRF_SECRET",
      "AI_API_KEY",
      "SMTP_USER",
      "SMTP_PASSWORD",
      "TURNSTILE_SECRET_KEY",
    ] : { name = key, valueFrom = "${aws_secretsmanager_secret.app_secrets.arn}:${key}::" }
  ]
}

# --- Web ------------------------------------------------------------------------

resource "aws_ecs_task_definition" "web" {
  family                   = "${local.name}-web"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.web_cpu
  memory                   = var.web_memory
  execution_role_arn       = aws_iam_role.ecs_execution.arn
  task_role_arn            = aws_iam_role.web_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name      = "web"
    image     = local.web_image
    essential = true

    portMappings = [{
      name          = "http"
      containerPort = 3000
      protocol      = "tcp"
      appProtocol   = "http"
    }]

    environment = local.app_environment
    secrets     = local.app_secrets

    readonlyRootFilesystem = false
    linuxParameters        = { initProcessEnabled = true }

    # Container-level liveness. /api/health deliberately touches no
    # dependency, so a database blip never causes a restart storm; the
    # load balancer uses the same endpoint and the dependency-aware
    # /api/ready is what external monitoring watches.
    healthCheck = {
      command     = ["CMD-SHELL", "wget -qO- http://127.0.0.1:3000/api/health || exit 1"]
      interval    = 30
      timeout     = 5
      retries     = 3
      startPeriod = 30
    }

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.web.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "web"
      }
    }
  }])
}

resource "aws_ecs_service" "web" {
  name            = "${local.name}-web"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.web.arn
  desired_count   = var.web_desired_count
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = local.app_subnet_ids
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.app.arn
    container_name   = "web"
    container_port   = 3000
  }

  # Client-side only: lets the web tasks resolve `clamav` through the
  # Service Connect proxy. No `service` block, because nothing connects
  # to the web tasks this way — inbound traffic arrives via the ALB.
  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.main.arn
  }

  # A deployment that never reaches a steady state is rolled back to the
  # previous task definition automatically. See docs/DEPLOYMENT.md for the
  # manual rollback path.
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  deployment_maximum_percent         = 200
  deployment_minimum_healthy_percent = 100
  health_check_grace_period_seconds  = 60
  enable_execute_command             = false
  propagate_tags                     = "SERVICE"

  depends_on = [aws_lb_listener.https]

  lifecycle {
    # CI/CD registers a new task-definition revision on every deploy and
    # points the service at it. Terraform owns the shape of the service,
    # not which image revision is currently running — without this, the
    # next `terraform apply` would roll production back to the image that
    # happened to be current when the plan was made.
    ignore_changes = [task_definition, desired_count]
  }
}

# --- Worker ---------------------------------------------------------------------

resource "aws_ecs_task_definition" "worker" {
  family                   = "${local.name}-worker"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.worker_cpu
  memory                   = var.worker_memory
  execution_role_arn       = aws_iam_role.ecs_execution.arn
  task_role_arn            = aws_iam_role.worker_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name      = "worker"
    image     = local.worker_image
    essential = true

    # No portMappings and no load_balancer block on the service below: the
    # worker is a queue consumer and must never be reachable over HTTP.
    environment = local.app_environment
    secrets     = local.app_secrets

    linuxParameters = { initProcessEnabled = true }

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.worker.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "worker"
      }
    }
  }])
}

resource "aws_ecs_service" "worker" {
  name            = "${local.name}-worker"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.worker.arn
  desired_count   = var.worker_desired_count
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = local.app_subnet_ids
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = false
  }

  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.main.arn
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  # Jobs are idempotent and BullMQ redelivers anything a stopped worker was
  # holding, so the worker can be replaced rather than doubled during a
  # deploy. This also guarantees no task from the previous image survives a
  # rollout — which is what keeps a stale Prisma client from outliving a
  # migration (see the migration task below).
  deployment_maximum_percent         = 100
  deployment_minimum_healthy_percent = 0
  enable_execute_command             = false
  propagate_tags                     = "SERVICE"

  lifecycle {
    ignore_changes = [task_definition, desired_count]
  }
}

# --- ClamAV ---------------------------------------------------------------------

resource "aws_ecs_task_definition" "clamav" {
  family                   = "${local.name}-clamav"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.clamav_cpu
  memory                   = var.clamav_memory
  execution_role_arn       = aws_iam_role.ecs_execution.arn
  # No task_role_arn: clamd scans bytes handed to it over a socket and
  # calls no AWS API, so it gets no AWS identity at all.

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name      = "clamav"
    image     = var.clamav_image
    essential = true

    portMappings = [{
      name          = "clamd"
      containerPort = 3310
      protocol      = "tcp"
    }]

    environment = [
      # Keep signatures current inside the running container.
      { name = "CLAMAV_NO_FRESHCLAMD", value = "false" },
      { name = "FRESHCLAM_CHECKS", value = "2" },
    ]

    healthCheck = {
      command = ["CMD-SHELL", "clamdcheck.sh || exit 1"]
      # The first boot downloads the full signature database before clamd
      # will answer, which takes minutes on a cold container.
      interval    = 30
      timeout     = 10
      retries     = 5
      startPeriod = 300
    }

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.clamav.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "clamav"
      }
    }
  }])
}

resource "aws_ecs_service" "clamav" {
  name            = "${local.name}-clamav"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.clamav.arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = local.app_subnet_ids
    security_groups  = [aws_security_group.clamav.id]
    assign_public_ip = false
  }

  # Server side of Service Connect: publishes clamd in the namespace as
  # `clamav:3310`, which is exactly what CLAMAV_HOST/CLAMAV_PORT above
  # point at. No load balancer and no public address is involved.
  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.main.arn

    service {
      port_name      = "clamd"
      discovery_name = "clamav"

      client_alias {
        port     = 3310
        dns_name = "clamav"
      }
    }

    log_configuration {
      log_driver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.clamav.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "service-connect"
      }
    }
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  deployment_maximum_percent         = 200
  deployment_minimum_healthy_percent = 0
  enable_execute_command             = false
  propagate_tags                     = "SERVICE"
}

# --- Migration (one-off task, started by CI/CD) ---------------------------------
#
# Runs `prisma migrate deploy` and exits. It reuses the worker image
# because that image carries the full source tree and the Prisma CLI,
# so the migrations applied are byte-identical to the ones shipped in the
# image about to be deployed.
#
# `prisma migrate deploy` reads DATABASE_URL from the environment directly
# and never loads src/lib/config.ts, so this task is given that one secret
# and nothing else — it cannot read session secrets, SMTP credentials, or
# the AI key, and it has no task role and therefore no S3 access.

resource "aws_ecs_task_definition" "migrate" {
  family                   = "${local.name}-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.ecs_execution.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name      = "migrate"
    image     = local.worker_image
    essential = true
    command   = ["npx", "prisma", "migrate", "deploy"]

    environment = [
      { name = "NODE_ENV", value = "production" },
    ]

    secrets = [
      { name = "DATABASE_URL", valueFrom = "${aws_secretsmanager_secret.app_secrets.arn}:DATABASE_URL::" },
    ]

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.migrate.name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "migrate"
      }
    }
  }])

  lifecycle {
    # CI/CD registers its own revision of this family with the image tag it
    # just pushed; Terraform must not fight it over the current revision.
    ignore_changes = [container_definitions]
  }
}
