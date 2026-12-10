# IMPBBMS — Department & Division Budget Allocation Module

**Module:** Function 2 — Department & Division Budget Allocation *(from Panelist 2, p. 15)*  
**Status:** **Completed & Verified (`DB-01`–`DB-05`)**  
**Source Backlog:** [RECOMMENDED_FUNCTIONS.md](file:///c:/Users/aaron/Downloads/IMPBBMS/RECOMMENDED_FUNCTIONS.md)

---

## 1. Purpose & Problem Statement
Municipal offices in IMPBBMS are currently modeled flatly under `Department` (14 active rows). Offices with functional **divisions or sub-units** need to:
1. Represent parent **Departments** (`unitType: "department"`) and child **Divisions** (`unitType: "division"`, `parentDepartmentId`) cleanly in a 2-level hierarchy.
2. Allocate enacted **Appropriations** (`DivisionAllocation`) and optionally tag **Budget Proposal Lines** (`BudgetProposalLine.divisionId`) at Division granularity without double-counting municipal budget totals.
3. Roll up division budgets, obligations, and procurement execution back up to the parent Department in **Appropriations**, **Unexpended Monitor**, **Budget Controls**, and **Public Transparency** views.

---

## 2. Approved Design Decisions (`O1`–`O6`)

- **`O1` Appropriation Ownership:** Parent Departments own enacted `Appropriation` ordinance rows; Divisions receive slices via `DivisionAllocation`.
- **`O2` Budget Preparation:** Single `BudgetProposal` per Parent Department with optional `BudgetProposalLine.divisionId` that auto-generates `DivisionAllocation` rows upon `releaseAppropriations`.
- **`O3` Allocation Authority:** `budget.allocateDivisions` granted to `budgetOfficer` (global) and `headOfOffice` (own headed parent department only), applied immediately inside `withAuditTransaction` + `AuditLog`.
- **`O4` Strict Chargeability:** Divisions require an active `DivisionAllocation` to program/charge against an `Appropriation`; only the Parent Department charges the remaining `unallocatedParentPool`.
- **`O5` Seed Policy:** Keep `seed.js` and `seedSurveyDemo.mjs` flat (14 departments) to preserve `surveyDemo.integration.test.mjs` exact counts; test divisions via integration tests.
- **`O6` Closure & Public Portal:** Allow closing a `DivisionAllocation` only when `committed === 0` (releasing unused slice back to parent pool), and include child divisions when filtering `GET /api/public/projects?department=<parentId>`.

---

## 3. Milestone Tracker *(Implemented & Verified)*

| Milestone | Scope | Status |
|---|---|---|
| **DB-01** | Schema, Additive Migration (`migrateDepartmentHierarchy.js`), `v2Reset` / `integrityMonitor` Guards & `budget.allocateDivisions` Permission | **Completed** |
| **DB-02** | Department Hierarchy CRUD, Parent Head Inheritance (`isDepartmentHeadFor`) & `assertDepartmentScope` Sweep | **Completed** |
| **DB-03** | Division Allocation Engine, Centavo Ceiling Enforcement, `BudgetControls` / `BudgetPreparation` (`O2`), DSS Cross-Division Splitting & Ledger Rollup | **Completed** |
| **DB-04** | Frontend Admin Hierarchy UI (`AdminDepartments.jsx`), Office Directory Labels & A11y Fixes | **Completed** |
| **DB-05** | Division Allocation `LargeFormPage` (`Appropriations.jsx`), `UnexpendedMonitor.jsx` & `BudgetPreparation.jsx` UI, Integration Tests (`divisionBudget.integration.test.mjs`) & Docs | **Completed** |

---

## 4. Architecture & Implementation Reference

### Data Model & Migration
- **`Department` (`models/departmentModel.js`):** Added `unitType` (`"department" | "division"`, default `"department"`) and self-referencing `parentDepartmentId` (`parentDepartment` / `divisions` associations), enforcing a 2-level hierarchy cap.
- **`DivisionAllocation` (`models/divisionAllocationModel.js`, table `divisionallocations`):** Tracks enacted appropriation sub-allocations (`appropriationId`, `divisionId`, `fiscalYear`, `amount`, `status: "active" | "closed"`, `remarks`, `allocatedById`, `updatedById`), registered in `v2Reset.js` and `integrityMonitor.js`.
- **`BudgetProposalLine.divisionId` (`models/budgetPreparationModel.js`):** Optional target child division inside a Parent Department's single `BudgetProposal`, auto-creating an active `DivisionAllocation` row when `releaseAppropriations` enacts the budget ordinance.
- **Migration (`services/migrateDepartmentHierarchy.js` & `migrate.js`):** Ensures hierarchy columns exist before `sequelize.sync()`, creates idempotent FKs/indexes, and records `migration.departmentHierarchy.v1` in `SystemSetting`.

### RBAC, Pool Ceilings & Ledger Invariants
- **`budget.allocateDivisions` (`config/permissionMatrix.js`):** Granted strictly to `budgetOfficer` (municipal-wide) and `headOfOffice` (own headed Parent Department appropriations only).
- **Hierarchy & Headship (`services/requisitionRecords.js`):** Parent `headOfOffice` inherits visibility and `pr.endorse` / `budget.allocateDivisions` / `marketScoping.complete` scope across child divisions; `departmentRequester` stays isolated to their assigned unit.
- **Centavo Pool & Chargeability (`services/divisionAllocations.js`):** Uses `cents()` / `money()` arithmetic to enforce `sum(active divisions) + parentDirectCommitted <= appropriation.amount`, per-division committed floors (`max(programmed, reserved)`), zero-commitment closure (`committed === 0` releases unused slice back to parent pool), and strict `assertUnitCanChargeAppropriation` across APP planning, `ProjectAllocation` (`budgetControls.js`), and `PrHeader` certify/obligate (`prController.js`).
- **Zero Double-Counting Ledger (`services/budgetLedger.js`):** Enacted totals, `allocated`, `obligated`, and `unallocated` remain computed exclusively from top-level `Appropriation` + `ProjectAllocation` + `Obligation` records. Division breakdowns appear as additive fields (`divisionAllocatedTotal`, `unallocatedParentPool`, `divisionAllocations`) and nested `office.divisions` rollups.
- **DSS Cross-Division Splitting (`services/dssRiskEngine.js`):** Adds a `scope: "crossDivision"` advisory when ≥ 2 units under one Parent Department submit sub-ceiling PRs exceeding the municipal SVP ceiling within 30 days.
