# 🎵 Encore phase 6 AWS delivery and Terraform infrastructure plan

Created: 2026-12-18 16:05 Australia/Sydney
Completed: Not completed
Approved by: Jason Williams
Approved date: 2026-12-19 Australia/Sydney
Mirrors: None

This document breaks Phase 6 of [`encore.md`](encore.md) into bounded merge units,
acceptance criteria and required validation. Where this document and the parent plan differ, the parent plan
is authoritative until the deviation process reconciles them.

## 🟡 Phase status

🟡 In Progress

Phase 6 was approved by Jason Williams on 19 December 2026 Australia/Sydney.
Region: `ap-southeast-2` (Sydney).
State management: S3 bucket with server-side encryption (AES256) and versioning, with DynamoDB state locking.
Execution begins with MU1 (VPC, networking & security groups).

## 🎯 Outcome

A production-ready, secure AWS infrastructure-as-code footprint managed via Terraform, hosting Encore's
unified UI and API container in Amazon ECS Fargate:

- **Simplified ECS Hosting Architecture**: Both the Next.js static UI and the Node API are served by the
  unified application container on port 3000 in ECS Fargate, eliminating multi-service routing complexity.
- **Persistent PostgreSQL on ECS Fargate**: PostgreSQL runs in a dedicated container in ECS backed by
  an Amazon EFS persistent volume with backup and recovery definitions (per ADR 0001).
- **Network & Edge Security**: Multi-AZ VPC with public and private subnets, Application Load Balancer (ALB),
  AWS Certificate Manager (ACM) TLS termination, and restricted security groups.
- **Secrets & Least Privilege**: Secrets stored in AWS Secrets Manager (`SPOTIFY_*`, `METABRAINZ_*`, `OPENROUTER_*`,
  `POSTGRES_*`), injected into ECS task definitions via least-privilege IAM execution roles.
- **Terraform Build-out**: Reusable, modular Terraform definitions in `infra/` with validation, formatting,
  and clean plan/apply targets.

## 📦 Scope and non-goals

**In scope (Phase 6):**

- Terraform modules in `infra/`:
  - `vpc`: Multi-AZ VPC, private/public subnets, NAT gateway, route tables.
  - `ecs`: ECS cluster, Fargate task definitions, service definitions for app and postgres.
  - `alb`: Application Load Balancer, HTTPS listener, target groups, healthchecks.
  - `efs`: Amazon EFS file system, mount targets, and access points for PostgreSQL persistent volume.
  - `ecr`: Private ECR repository for application container images with lifecycle policies.
  - `iam`: Least-privilege ECS task execution role and task role.
  - `secrets`: AWS Secrets Manager definitions for application credentials.
- Container image build and push script to ECR (`scripts/deploy-ecr.sh`).
- Terraform documentation and deployment guide in `infra/README.md`.

**Out of scope:**

- Multi-region DR or cross-region replication.
- Amazon RDS managed instances (PostgreSQL runs as container on ECS with EFS per ADR 0001).
- DNS domain registration (uses custom domain or default ALB DNS).

## 📜 Preserved contracts and invariants

- App container runs as non-root (`USER node`) with read-only rootfs and tmpfs `/tmp`.
- All credentials and secrets must be provisioned via AWS Secrets Manager; zero plaintext secrets in Terraform code or state.
- PostgreSQL port is not exposed to the public internet; accessible only within private subnet security groups.

## 🧩 Merge units

Execution order: **MU1 → MU2 → MU3 → MU4**.

### 🟡 🏗️ MU1 · VPC, networking & security groups

- **Status:** ⏳ In Progress
- **Scope:** Terraform module defining VPC in `ap-southeast-2`, 2 public subnets, 2 private subnets across AZs `ap-southeast-2a` and `ap-southeast-2b`, Internet Gateway, single NAT Gateway,
  route tables, and least-privilege security groups for ALB, ECS Fargate, and EFS.
- **Acceptance criteria:** `terraform validate` succeeds; security groups restrict inbound traffic to ALB on 443/80
  and app/db on private subnet ports only.
- **Required validation:** `terraform validate`, `tflint`, `terraform fmt -check`.

### 📝 💾 MU2 · EFS persistent storage & PostgreSQL task definition

- **Status:** 📝 Pending Approval
- **Scope:** Terraform definitions for EFS file system, POSIX access point, and ECS task definition mounting
  EFS volume to `/var/lib/postgresql/data` for the PostgreSQL service.
- **Acceptance criteria:** Task definition mounts EFS volume persistently; data survives task restarts.
- **Required validation:** `terraform plan` check, volume mount review.

### 📝 🚀 MU3 · ECR, ECS Fargate app service & ALB

- **Status:** 📝 Pending Approval
- **Scope:** ECR repository definition; ECS Fargate task definition for the unified UI/API container;
  ALB target group, healthcheck (`/api/health`), and HTTPS listener configuration.
- **Acceptance criteria:** Fargate tasks register with ALB target group; traffic routes cleanly to port 3000.
- **Required validation:** `terraform validate`, plan inspection.

### 📝 🔐 MU4 · IAM least privilege & Secrets Manager

- **Status:** 📝 Pending Approval
- **Scope:** IAM task execution role with KMS and Secrets Manager decryption grants; task role scoped to runtime needs;
  Secrets Manager secret definitions and task environment injection.
- **Acceptance criteria:** IAM policies follow least privilege without wildcards (`*`); secrets cleanly wire into container definitions.
- **Required validation:** `terraform validate`, IAM policy review.

## 📊 Verification matrix

| Evidence required                                | Merge unit | Current state       |
| ------------------------------------------------ | ---------- | ------------------- |
| Terraform syntax and validation clean            | MU1–MU4    | 📝 Pending Approval |
| Network and security group isolation verified    | MU1        | 📝 Pending Approval |
| EFS persistent volume definition for Postgres    | MU2        | 📝 Pending Approval |
| ECS Fargate unified UI/API task & ALB definition | MU3        | 📝 Pending Approval |
| Least-privilege IAM and Secrets Manager wiring   | MU4        | 📝 Pending Approval |

## ⚠️ Risks and unresolved decisions

- **EFS IOPS performance for PostgreSQL:** EFS General Purpose mode is suitable for development/demo scale.
  Provisioned throughput can be configured if database write load increases.

## 📝 Deviations

None recorded.
