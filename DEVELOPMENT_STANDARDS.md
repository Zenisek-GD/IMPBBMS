# IMPBBMS — Development & Quality Standards

This guide records the non-negotiable engineering, security, and RA 12009 / LGC compliance conventions used across **IMPBBMS (ProcureNance)** so every new module (starting with **Market Scoping**) matches the existing codebase.

---

## 1. Backend Architecture (`municipal_backend`)

- **Runtime & ORM:** Node.js ESM (`"type": "module"`), Express `4.19.2`, Sequelize `6.37.3`, MySQL (`mysql2`).
- **Migrations:** Never use destructive `migrate.js --force` on live data. Add modular idempotent migrators in `municipal_backend/services/migrate*.js` and register them in [migrate.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/migrate.js).
- **Exact Financial Math:** Always compute monetary totals, taxes, discounts, medians, averages, and variances in **centavos** via [financialCalculations.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/financialCalculations.js) (`cents`, `money`, `sumMoney`, `difference`). Never use raw IEEE-754 floating-point addition on currency.
- **Immutable Audit Trail:** Every state-changing controller action must run inside `withAuditTransaction` using `actorAudit` from [auditLog.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/auditLog.js) so `beforeState`, `afterState`, actor, role, and timestamp enter the SHA-256 hash chain.
- **RBAC & Separation of Duties:**
  - Define granular permissions in [permissionMatrix.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/config/permissionMatrix.js) and enforce them on routes via `requirePermission` / `requireAnyPermission`.
  - Enforce department isolation on department-owned records via `assertDepartmentScope`.
  - Enforce self-review/self-approval blocks (`reviewerId !== createdById`).
- **Secure File Uploads:** All attachments route through [documentStore.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/documentStore.js) and [documentController.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/controllers/documentController.js) (**PDF, PNG, JPEG only; max 10 MB; magic-byte + extension verification; SHA-256 checksum**).
- **Official Printable Forms:** Register new official templates inside [documentTemplateModel.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/models/documentTemplateModel.js), [documentTypes.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/documentTypes.js), [defaultTemplates.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/config/defaultTemplates.js), [placeholderResolver.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/placeholderResolver.js), and [documentFiscalYear.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/documentFiscalYear.js) so Puppeteer PDF generation, versioning, and print tracking work uniformly.

---

## 2. Frontend Architecture (`municipal-frontend`)

- **Stack:** React `19.2.8`, Vite `8.2.0`, Tailwind CSS v4, React Router `7`, `react-hook-form` + `zod`, `axios` (`apiClient`).
- **Reusable UI Scaffolds:**
  - Multi-section or multi-step forms must use `LargeFormPage` (`steps` + `LargeFormPage.Section`) rather than scroll-heavy modals.
  - Data tables must use `Card`, `TableToolbar`, `SortableTh`, `Pagination`, and `useServerTable` / `useTableControls`.
  - File attachments must reuse `DocumentSlot`.
  - Draft forms should support recovery via `useDraftRecovery` / `DraftRecoveryNotice`.
- **No Frontend-Only Security:** Hiding buttons in React is UX only; every route and action must be enforced on the backend.

---

## 3. Verification Gate

Run the automated quality gate before marking any milestone complete:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\quality-check.ps1
```
