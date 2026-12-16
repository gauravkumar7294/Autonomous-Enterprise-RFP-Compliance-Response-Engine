# SOC 2 Type II Report — Northwind Analytics, Inc.

## Report Scope
This report covers the Northwind Analytics SaaS platform for the period March 1, 2025 to February 28, 2026. The examination was performed by an independent CPA firm against the AICPA Trust Services Criteria for Security, Availability, and Confidentiality. The auditor issued an unqualified opinion with no exceptions noted.

## Access Control (CC6.1 – CC6.3)
Access to production systems requires single sign-on through the corporate identity provider with phishing-resistant multi-factor authentication (FIDO2 hardware keys). Production access is granted on a just-in-time basis for a maximum of 4 hours and requires approval from a second engineer. User access reviews are performed quarterly by system owners. Terminated employees are deprovisioned within 24 hours of separation.

## Change Management (CC8.1)
All code changes require peer review and passing automated tests before merge. Production deployments are performed through a CI/CD pipeline; direct changes to production are prohibited. Emergency changes are reviewed retrospectively within 2 business days.

## Vulnerability Management (CC7.1)
Automated vulnerability scanning runs daily against all internet-facing assets and container images. Critical vulnerabilities are remediated within 7 days and high vulnerabilities within 30 days. An independent third party performs a penetration test at least annually; the most recent test was completed in January 2026 with no critical or high findings outstanding.

## Incident Response (CC7.3 – CC7.5)
Northwind maintains a documented incident response plan that is tested through tabletop exercises twice per year. Customers are notified of a confirmed security incident affecting their data within 48 hours of confirmation.

## Availability (A1.2)
Backups of production databases are taken continuously with point-in-time recovery for 35 days and are encrypted. Restore tests are performed quarterly. The disaster recovery plan targets a Recovery Time Objective (RTO) of 4 hours and a Recovery Point Objective (RPO) of 15 minutes.
