# Dummy data pack: what to upload, and what to expect

Everything here is fictional. **Northwind Analytics** is the vendor (you). **Initech Financial** is a client that sent you a security questionnaire.

> Use either this pack **or** `npm run seed`, not both. Both contain the same Northwind facts, and loading both gives you duplicate sources.

## 1. Knowledge base: upload on the **Knowledge** page

These are your approved compliance documents. Answers are drafted only from these files. Enter the details below in the upload form, or tick the AI auto-tag option to have them filled in automatically.

| File | Type | Domain | Version | Effective | Expires |
|---|---|---|---|---|---|
| 01_SOC2_Type_II_Report_2026.pdf | SOC2 | Security | 2026 | 2026-03-01 | 2027-02-28 |
| 02_Information_Security_Policy_v4.pdf | POLICY | Security | 4.0 | 2025-06-01 | 2027-06-01 |
| 03_Encryption_Standard_v1.2_2023_EXPIRED.pdf | POLICY | Encryption | 1.2 | 2023-01-01 | **2023-12-31** |
| 04_Platform_Architecture_Overview_v3.1.pdf | ARCHITECTURE | Architecture | 3.1 | 2026-01-15 | *(blank)* |
| 05_Data_Processing_Addendum_v2.pdf | DPA | Privacy | 2.0 | 2025-09-01 | *(blank)* |
| 06_Business_Continuity_and_DR_Plan_2026.pdf | POLICY | Availability | 2026 | 2026-02-01 | 2027-01-31 |
| 07_ISO27001_Certificate_Summary.pdf | ISO27001 | Security | 2022 | 2025-04-15 | 2028-04-14 |
| 08_HR_Security_Procedures_v2.1.txt | POLICY | HR | 2.1 | 2026-03-01 | 2027-02-28 |
| 09_Approved_RFP_Response_Globex_2026.md | PAST_RFP | General | 1.0 | 2026-05-10 | 2027-05-10 |

Accepted formats: **PDF, TXT, Markdown**. DOCX and scanned PDFs need `LLAMA_CLOUD_API_KEY`.

File 03 is a **trap on purpose**. It is expired and says "AES-128, TLS 1.0". The engine must never cite it. If an answer says AES-128, the expiry filter is broken.

## 2. Questionnaires: upload on the **Projects** (home) page

| File | Use it for |
|---|---|
| `A_Quick_Test_10_Questions.xlsx` | A fast, cheap first run: one clean sheet, 10 questions. |
| `B_Initech_Financial_Vendor_Risk_Questionnaire.xlsx` | A realistic, messy file: a banner title, section-header rows, a note row, Yes/No dropdowns, a `COUNTA` formula, a second sheet with a different layout, and a hidden sheet. |

## 3. Answer library (optional): **Library** page → *Import from CSV*

`answer_library.csv` has the columns `question, answer, category, tags`, with tags separated by `;`. It holds reusable pre-approved answers.

## 4. Expected answers (use this to check the output)

### Should be auto-approved, with citations

| Question | Correct answer | Source |
|---|---|---|
| Encryption at rest | AES-256, AWS KMS (**not** AES-128) | Infosec Policy §2 |
| TLS versions | TLS 1.2+; 1.0/1.1 disabled | Infosec Policy §2 |
| BYOK | Yes, Enterprise plan | Infosec Policy §2 |
| Key rotation | Every 365 days | Infosec Policy §2 |
| Data deletion | 30 days from production, plus 35 days from backups | Architecture §5 |
| Admin MFA | Yes, FIDO2 hardware keys | SOC 2 §2 (page 1) |
| Access reviews | Quarterly | SOC 2 §2 |
| Leaver access revoked | Within 24 hours | SOC 2 §2 / HR txt |
| SSO | SAML 2.0 and OIDC | Infosec Policy §3 |
| Vulnerability SLAs | Critical 7 days, high 30 days | SOC 2 §4 (page 3) |
| Last pentest | January 2026, no open critical/high findings | SOC 2 §4 |
| Incident notification | Within 48 hours | SOC 2 §5 / DPA §5 |
| RTO / RPO, DR test | 4 hours / 15 minutes; tested October 2026 | BCP/DR §1–2 |
| Log retention | 1 year | Infosec Policy §5 |
| Own data centers | No, AWS | Architecture §1 |
| ISO 27001 | Yes, valid until 14 April 2028 | ISO certificate |
| SOC 2 | Yes, Mar 2025–Feb 2026, no exceptions | SOC 2 §1 |
| GDPR transfers | SCCs (2021) + UK Addendum | DPA §2 |
| EU data region | eu-west-1 (Ireland) | Architecture §1 |
| Subprocessor notice | 30 days | DPA §4 |
| Enterprise SLA | 99.95% monthly | Architecture §4 |
| DSR assistance | 10 business days | DPA §3 |

### Should be sent to **Needs review** (low confidence, no source)

| Question | Why |
|---|---|
| FedRAMP High authorized? (quick test) | Not mentioned in any document |
| Post-quantum cryptography (OP-07) | Not mentioned in any document |
| PCI DSS Level 1 (OP-08) | Not mentioned in any document |
| Cyber insurance **coverage limit** | Documents only say "under NDA" |
| Unlimited liability for breaches | A legal decision, not a documented fact |

The "A. Governance" section rows and the "Note: Initech may validate…" row must be **skipped**. They are not questions.
