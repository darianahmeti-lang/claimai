variable "environment" {
  description = "Deployment environment name (staging|production)"
  type        = string
}

variable "region" {
  description = "AWS region — prefer an EU/Switzerland-adjacent region for data residency (spec: CH/EU preference)"
  type        = string
  default     = "eu-central-1"
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "db_password" {
  description = "Master password for RDS — pass via -var, never commit"
  type        = string
  sensitive   = true
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}

variable "acm_certificate_arn" {
  description = "ACM certificate ARN for the ALB HTTPS listener"
  type        = string
}
