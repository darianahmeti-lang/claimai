# --- Container registry ---------------------------------------------------------
#
# Two repositories, mirroring the two build targets in the repo's Dockerfile:
# `runner` (the Next.js standalone web server) and `worker` (the BullMQ
# background processor, which also carries the Prisma CLI and is therefore
# reused for the one-off migration task — see ecs.tf).

locals {
  ecr_lifecycle_policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the 20 most recent images; deployments always reference an immutable commit-SHA tag."
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 20
      }
      action = { type = "expire" }
    }]
  })
}

resource "aws_ecr_repository" "web" {
  name = "${local.name}/web"

  # Tags stay mutable so a re-run of a failed workflow can re-push the same
  # commit SHA. Deployments never reference a moving tag like `latest` —
  # the CI/CD pipeline always passes an explicit commit SHA.
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = aws_kms_key.main.arn
  }
}

resource "aws_ecr_repository" "worker" {
  name                 = "${local.name}/worker"
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = aws_kms_key.main.arn
  }
}

resource "aws_ecr_lifecycle_policy" "web" {
  repository = aws_ecr_repository.web.name
  policy     = local.ecr_lifecycle_policy
}

resource "aws_ecr_lifecycle_policy" "worker" {
  repository = aws_ecr_repository.worker.name
  policy     = local.ecr_lifecycle_policy
}
