# Platform Architecture Overview v3.1

## Hosting
The Northwind Analytics platform is hosted on Amazon Web Services (AWS). Production runs in the us-east-1 and eu-west-1 regions. EU customers' data is stored and processed exclusively in eu-west-1 (Ireland). Northwind does not operate its own data centers.

## Tenancy and Isolation
The platform is multi-tenant. Each customer's data is logically isolated using tenant-scoped encryption keys and row-level security enforced in the database layer. Enterprise customers may request a single-tenant dedicated deployment.

## Network Security
Production workloads run in private subnets within dedicated VPCs. Inbound traffic passes through AWS WAF and an application load balancer. Administrative access is only possible through an identity-aware proxy; there is no direct SSH access to production hosts.

## High Availability
Services run across at least three availability zones per region with automatic failover. The platform's contractual uptime SLA is 99.9% monthly for Standard plans and 99.95% for Enterprise plans.

## Data Retention and Deletion
Customer data is retained for the duration of the contract. Upon termination, customer data is deleted from production systems within 30 days and from backups within 35 days thereafter.
