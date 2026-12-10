# IMPBBMS (ProcureNance) — Local Development Role Logins

> [!WARNING]
> **Local Development Only:** These accounts and the seed password (`Passw0rd!`) come from `municipal_backend/seed.js` and are strictly for local testing. Never deploy or reuse them in production.

## Quick Start Commands (Local Terminals)

- **Backend:** `cd municipal_backend; npm run xian-start` (runs on `http://localhost:3000`)
- **Frontend:** `cd municipal-frontend; npm run dev` (runs on `http://localhost:5173`)
- **Re-seed / Refresh RAG Embeddings:** `cd municipal_backend; npm run seed:policy-rag`

---

## All 17 Seeded Role Accounts

**Shared Dev Password:** `Passw0rd!`

| # | Role | Role Key | Email | Dept | Primary Use / New Functions |
|---|---|---|---|---|---|
| 1 | **System Administrator** | `systemAdministrator` | `systemadministrator@procurenance.com` | `IT` | Administer users, **Departments & Divisions** hierarchy (`/admin/departments`), settings, backups |
| 2 | **HOPE (Municipal Mayor)** | `hope` | `hope@procurenance.com` | `OMAYOR` | Approve executive budget, approve budget controls/allocations, PR approval, **AI Decision Support (`/dss`)** |
| 3 | **BAC Chairperson** | `bacChairperson` | `bacchairperson@procurenance.com` | `BAC` | Verify **Market Scoping** studies (`/market-scoping`), approve evaluations & awards |
| 4 | **BAC Vice-Chairperson** | `bacViceChairperson` | `bacvicechairperson@procurenance.com` | `BAC` | Verify **Market Scoping** studies, BAC evaluation & committee oversight |
| 5 | **BAC Member** | `bacMember` | `bacmember@procurenance.com` | `BAC` | Technical/financial evaluation participation, view Market Scoping |
| 6 | **BAC Secretariat** | `bacSecretariat` | `bacsecretariat@procurenance.com` | `BACSEC` | Verify **Market Scoping** studies, publish RFQs/ITBs, consolidate APP, print GPPB MSF |
| 7 | **TWG Member** | `twgMember` | `twgmember@procurenance.com` | `TWG` | Technical Working Group evaluation & post-qualification |
| 8 | **Head of Office** | `headOfOffice` | `headofoffice@procurenance.com` | `ENGR` | **Allocate ENGR divisions** (`/budget/appropriations`), complete Market Scoping, endorse parent & child division PRs, prepare parent Budget Proposal |
| 9 | **Department Requester** | `departmentRequester` | `departmentrequester@procurenance.com` | `ENGR` | Create/submit **Market Scoping** studies, prepare PPMP/APP lines, draft & submit PRs |
| 10 | **Budget Officer** | `budgetOfficer` | `budgetofficer@procurenance.com` | `BUDGET` | Manage **Appropriations & Division Allocations** (`/budget/appropriations`), Budget Preparation, Certify PRs, **AI Decision Support (`/dss`)** & **Utilisation Monitor (`/budget/unexpended`)** |
| 11 | **MPDC (Planning Officer)** | `planningOfficer` | `planningofficer@procurenance.com` | `MPDO` | Development Plan & AIP (`/planning`), consolidate proposals against AIP |
| 12 | **Secretary to the Sangguniang Bayan** | `sanggunianSecretary` | `sangguniansecretary@procurenance.com` | `SB` | Enact Appropriation Ordinances, record provincial review, view Appropriation Register |
| 13 | **Municipal Accountant** | `municipalAccountant` | `municipalaccountant@procurenance.com` | `ACCTG` | Obligate PRs (issue ORS), certify supplier invoices, view Utilisation Monitor |
| 14 | **Municipal Treasurer** | `municipalTreasurer` | `municipaltreasurer@procurenance.com` | `TREAS` | Certify cash availability on PRs, release vendor payments, view Utilisation Monitor |
| 15 | **Vendor / Supplier** | `vendor` | `vendor@procurenance.com` | `—` | External bidder portal: browse opportunities, submit bids/deliveries/invoices |
| 16 | **Observer / Public Auditor** | `observer` | `observer@procurenance.com` | `—` | Read-only procurement observer console |
| 17 | **Internal Auditor** | `internalAuditor` | `internalauditor@procurenance.com` | `INTAUDIT` | Full read-only audit trail, **AI Decision Support (`/dss`)**, Utilisation Monitor |

---

## Feature Testing Cheat Sheet

- **Test Market Scoping (Function 1):**
  1. Create & submit as `departmentrequester@procurenance.com`.
  2. Return or Verify as `bacsecretariat@procurenance.com` or `bacchairperson@procurenance.com`.
  3. Mark **Complete** as `headofoffice@procurenance.com`.
- **Test Department & Division Budget Allocation (Function 2):**
  1. Create a **Division** under `ENGR` as `systemadministrator@procurenance.com` in **Departments & Units (`/admin/departments`)**.
  2. Slice `ENGR`'s enacted appropriation to the new division as `headofoffice@procurenance.com` or `budgetofficer@procurenance.com` in **Appropriation Register (`/budget/appropriations`) → Divisions**.
- **Test Proposals-to-Procurement & PPMP / APP Separation (Function 3):**
  1. Create an **Indicative PPMP** (`NEW INDICATIVE PPMP`) linked to a **Budget Proposal Line** in **PPMP / APP (`/app-entries`) → Office PPMPs**.
  2. Submit and click **Carry forward** once an ordinance appropriation is enacted, consolidate into **Consolidated APP**, and inspect any row via **Trace Flow** across `/app-entries`, `/budget/preparation`, and `/budget/appropriations`.
- **Test AI Decision Support (`/dss`):**
  - Sign in as `budgetofficer@procurenance.com`, `hope@procurenance.com`, or `internalauditor@procurenance.com`.
