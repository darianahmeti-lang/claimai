# AWS Terraform Example (Illustrative)

This is a **starting-point illustration** of the network shape described in
`../../docs/DEPLOYMENT.md` — a public ALB subnet, private application
subnet, and private database subnet, with the database and object storage
never directly internet-reachable. It is **not** a one-command
production-ready deploy: review sizing, IAM policies, backup settings,
and monitoring before using it for real traffic, and adapt the region/AZ
count/CIDR ranges to your needs.

The architecture is deliberately kept cloud-provider-agnostic at the
application layer (`docs/ARCHITECTURE.md`) — this Terraform is one
possible implementation of the network/infra layer, not a hard
dependency. Equivalent shapes work on GCP, Azure, or a self-hosted
Kubernetes cluster.

## What this provisions

- VPC with public + private app + private data subnets across 2 AZs
- Application Load Balancer in the public subnets (TLS via ACM — bring
  your own certificate ARN)
- RDS PostgreSQL 16 in the private data subnet, not publicly accessible
- ElastiCache Redis in the private data subnet
- S3 bucket for documents — private, versioned, default encryption
- Secrets Manager entries for the app's secrets (populate values
  out-of-band, never via `terraform.tfvars` committed to git)
- KMS key for encrypting the S3 bucket and Secrets Manager secrets
- Security groups implementing least-privilege access between tiers

## What this does NOT provision (bring your own / add before production)

- ECS/EKS/Fargate service definitions for running the actual containers
  (this repo's `Dockerfile` builds the images; wire them into your
  container platform of choice)
- WAF rules (see `../cloudflare/waf-rules.md` if using Cloudflare in
  front of the ALB instead of/in addition to AWS WAF)
- CloudWatch alarms / dashboards
- GuardDuty / Security Hub enablement
- A CI/CD pipeline to build and push images

## Usage

```
cd infrastructure/terraform-aws
terraform init
terraform plan -var="db_password=CHANGE_ME" -var="environment=staging"
```

Never commit real values for `db_password` or any secret variable — pass
them via `-var`, a `.tfvars` file excluded from git, or your CI/CD
secret store.
