variable "environment" {
  description = "Deployment environment name (staging|production)"
  type        = string

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be either \"staging\" or \"production\"."
  }
}

variable "region" {
  description = "AWS region. This stack is pinned to eu-central-1 (Frankfurt) for EU data residency — see docs/DEPLOYMENT.md."
  type        = string
  default     = "eu-central-1"

  validation {
    condition     = var.region == "eu-central-1"
    error_message = "This stack is deliberately restricted to eu-central-1 (Frankfurt). Deploying claim data outside the EU requires a documented decision and an updated subprocessor list (docs/privacy/subprocessors.md)."
  }
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

# --- Data tier ------------------------------------------------------------------

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "db_password" {
  description = "Master password for RDS — pass via -var, never commit"
  type        = string
  sensitive   = true
}

variable "db_multi_az" {
  description = "Run RDS across two AZs. Required for production; costs roughly double."
  type        = bool
  default     = true
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}

variable "acm_certificate_arn" {
  description = "ACM certificate ARN for the ALB HTTPS listener"
  type        = string
}

# --- Application runtime --------------------------------------------------------

variable "app_url" {
  description = "Public HTTPS base URL of the deployment, e.g. https://app.example.com. Used for links in outgoing email — must match the DNS name pointed at the ALB."
  type        = string
}

variable "app_name" {
  type    = string
  default = "ClaimAI"
}

variable "mail_from" {
  description = "RFC 5322 From header for outgoing mail. The domain must be SES-verified with SPF/DKIM/DMARC configured."
  type        = string
}

variable "support_email" {
  type = string
}

# --- Provider identity (Impressum, privacy policy, terms) -----------------------
# The application refuses to start in production without name, address and
# contact email, so these have no default.

variable "legal_company_name" {
  description = "Legal name of the company operating ClaimAI, as registered."
  type        = string
}

variable "legal_company_address" {
  description = "Postal address of the operating company."
  type        = string
}

variable "legal_contact_email" {
  description = "Contact email shown in the Impressum and named in the privacy policy."
  type        = string
}

variable "legal_phone" {
  type    = string
  default = ""
}

variable "legal_representatives" {
  description = "Persons authorised to represent the company."
  type        = string
  default     = ""
}

variable "legal_register_entry" {
  description = "Commercial register entry and UID, e.g. CHE-123.456.789."
  type        = string
  default     = ""
}

variable "legal_vat_id" {
  type    = string
  default = ""
}

variable "smtp_host" {
  description = "SMTP endpoint. For SES in this region: email-smtp.eu-central-1.amazonaws.com"
  type        = string
  default     = "email-smtp.eu-central-1.amazonaws.com"
}

variable "smtp_port" {
  type    = number
  default = 587
}

variable "trusted_proxy_hops" {
  description = "Proxies in front of the app that append to X-Forwarded-For. Set 2 (Cloudflare + ALB) ONLY once the ALB accepts traffic from Cloudflare's IP ranges alone (alb ingress in main.tf); while the ALB is reachable directly, 2 would let a client choose its IP for rate limits. 1 is safe meanwhile: users behind one Cloudflare node then share an IP for rate limits."
  type        = number
  default     = 1
  validation {
    condition     = var.trusted_proxy_hops >= 1 && var.trusted_proxy_hops <= 5
    error_message = "trusted_proxy_hops must be between 1 and 5."
  }
}

variable "deleted_file_version_days" {
  description = "Days a deleted or overwritten file stays recoverable as an old version in the versioned documents bucket. After that S3 removes it for good, so a deletion by the app becomes final. Align with the backup period and the deletion concept (docs/privacy/DATENSCHUTZ.md)."
  type        = number
  default     = 30
  validation {
    condition     = var.deleted_file_version_days >= 1 && var.deleted_file_version_days <= 365
    error_message = "deleted_file_version_days must be between 1 and 365."
  }
}

variable "cors_allowed_origins" {
  description = "Comma-separated list of origins allowed to call the API. Normally just app_url."
  type        = string
  default     = ""
}

variable "ai_provider" {
  description = "mock | openai | anthropic"
  type        = string
  default     = "anthropic"

  validation {
    condition     = contains(["mock", "openai", "anthropic"], var.ai_provider)
    error_message = "ai_provider must be one of: mock, openai, anthropic."
  }
}

variable "ai_model" {
  description = "Model id passed to the AI provider. Must belong to ai_provider's own family — the application refuses to start on a mismatch (src/lib/config.ts)."
  type        = string
  default     = "claude-sonnet-5-5"
}

variable "ai_provider_region" {
  description = "Where the AI provider processes requests, as stated in its contract or documentation (not the AWS region of this stack). The Anthropic API processes globally; set e.g. \"eu-central-1 (Bedrock)\" only when the provider actually runs there."
  type        = string
  default     = "global"
}

variable "turnstile_site_key" {
  description = "Cloudflare Turnstile site key (public half) for the public claim form. The secret half lives in Secrets Manager."
  type        = string
}

variable "feature_sso" {
  description = "Offer login through a tenant's own identity provider (OpenID Connect). Connections are configured per tenant by a super admin; see docs/SSO.md."
  type        = bool
  default     = false
}

variable "production_data_allowed" {
  description = "Gate on storing real (non-synthetic) customer data. Keep false until docs/SECURITY_CHECKLIST.md is signed off."
  type        = bool
  default     = false
}

variable "log_level" {
  type    = string
  default = "info"
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for application/worker logs."
  type        = number
  default     = 30
}

# --- Service sizing (cost estimates: docs/infrastructure/AWS_INFRASTRUKTUR.md) ----

variable "web_cpu" {
  type    = number
  default = 1024
}

variable "web_memory" {
  type    = number
  default = 2048
}

variable "web_desired_count" {
  type    = number
  default = 2
}

variable "worker_cpu" {
  type    = number
  default = 512
}

variable "worker_memory" {
  type    = number
  default = 1024
}

variable "worker_desired_count" {
  type    = number
  default = 1
}

# clamd loads the full signature database into memory; below ~3 GB it is
# killed by the OOM reaper shortly after startup.
variable "clamav_cpu" {
  type    = number
  default = 512
}

variable "clamav_memory" {
  type    = number
  default = 3072
}

variable "image_tag" {
  description = "Container image tag to run. CI/CD overrides this per deployment with the commit SHA; the ECS service is the source of truth between applies."
  type        = string
  default     = "bootstrap"
}

# --- CI/CD (GitHub Actions via OIDC — no long-lived AWS keys) -------------------

variable "github_repository" {
  description = "owner/repo allowed to assume the deploy role, e.g. darianahmeti-lang/claimai"
  type        = string
}

variable "github_deploy_ref" {
  description = "Git ref allowed to deploy. Only this ref can assume the deploy role."
  type        = string
  default     = "refs/heads/main"
}

variable "github_oidc_provider_arn" {
  description = "ARN of an existing GitHub Actions OIDC provider in this account. Leave empty to have this stack create one (an AWS account can only have a single provider per issuer URL)."
  type        = string
  default     = ""
}

# --- Alerting -------------------------------------------------------------------

variable "alarm_email" {
  description = "Address subscribed to the CloudWatch alarm topic. Leave empty to create the topic without a subscription and wire it up manually."
  type        = string
  default     = ""
}

variable "clamav_image" {
  description = "ClamAV container image. Pin to a specific version for production and consider mirroring it into ECR — Fargate pulls from Docker Hub anonymously and is subject to that registry's rate limits."
  type        = string
  default     = "clamav/clamav:stable"
}
