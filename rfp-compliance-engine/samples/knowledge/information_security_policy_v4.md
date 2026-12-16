# Information Security Policy v4.0

## Purpose and Governance
This policy defines the security requirements for Northwind Analytics. The Chief Information Security Officer (CISO) owns this policy, which is reviewed and approved by executive leadership at least annually. Northwind maintains ISO/IEC 27001:2022 certification, most recently renewed in April 2025.

## Encryption
All customer data is encrypted at rest using AES-256 via cloud-provider managed keys in AWS KMS. Customers on the Enterprise plan may supply their own customer-managed keys (BYOK). Data in transit over public networks is encrypted with TLS 1.2 or higher; TLS 1.0 and 1.1 are disabled on all endpoints. Encryption keys are rotated automatically every 365 days.

## Password and Authentication Requirements
Employee accounts authenticate through SSO with mandatory multi-factor authentication. Where passwords are used, they must be at least 14 characters. The customer-facing application supports SAML 2.0 and OIDC single sign-on, and enforces MFA optionally per customer tenant.

## Security Awareness Training
All employees and contractors complete security awareness training during onboarding and annually thereafter. Engineers complete additional secure-coding training annually. Phishing simulations are conducted quarterly.

## Background Checks
All employees undergo background checks prior to employment, where permitted by local law.

## Logging and Monitoring
Security-relevant logs from production systems are centralized in a SIEM and retained for 1 year. Alerts are triaged 24x7 by an on-call security team.

## Vendor Management
Third-party vendors that process customer data undergo a security review before onboarding and annually thereafter. A current list of subprocessors is published on the Northwind trust center.
