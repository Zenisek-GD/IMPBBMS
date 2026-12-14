import { createHash } from "node:crypto";
import { DEFAULT_TEMPLATES, PR_REVIEW_ROWS } from "../config/defaultTemplates.js";
import { DocumentTemplate, DocumentTemplateVersion } from "../models/documentTemplateModel.js";
import { resolvePlaceholders } from "../services/placeholderResolver.js";
import { renderTemplate } from "../services/templateRenderer.js";
import { BrowserUnavailableError, renderPdf } from "../services/pdfRenderer.js";
import { auditFromRequest } from "../services/auditLog.js";
import { workflowError } from "../services/workflowSupport.js";

const stock = DEFAULT_TEMPLATES.find((row) => row.key === "purchase-request-form");

// Print a copy of the saved PR. No document number is reserved and no
// GeneratedDocument is issued, signed or approved by this operation.
async function printVersion() {
  const template = await DocumentTemplate.findOne({ where: { key: stock.key, documentType: "purchaseRequest" } });
  if (!template) return stock;
  if (template.status !== "active") throw workflowError("The Purchase Request template is inactive.", 409);
  const version = await DocumentTemplateVersion.findOne({
    where: { id: template.activeVersionId, documentTemplateId: template.id },
  });
  if (!version) throw workflowError("The Purchase Request template has no active version.", 409);
  const copy = version.get({ plain: true });
  if (copy.bodyHtml === stock.bodyHtml.replace(PR_REVIEW_ROWS, "")) copy.bodyHtml = stock.bodyHtml;
  return copy;
}

const printCss = `
  body { font-size: 11pt; line-height: 1.32; overflow-wrap: anywhere; }
  table.doc-table { table-layout: fixed; }
  .doc-table th:first-child { width: 6%; }
  .doc-table th:nth-child(3) { width: 9%; }
  .doc-table th:nth-child(4) { width: 10%; }
  .doc-table th:nth-child(5), .doc-table th:nth-child(6) { width: 19%; }
  table.doc-table th, table.doc-table td { padding: 4pt; font-size: 10pt; }
  table.doc-table td { vertical-align: top; }
  table.doc-table td:nth-child(2) { white-space: pre-line; }
  thead { display: table-header-group; }
  .pr-copy { border: 1px solid #444; padding: 5pt; font: bold 9pt Arial, sans-serif; text-align: center; }
`;

export async function buildPrPrint(req) {
  const entityId = Number(req.params.id);
  if (!Number.isSafeInteger(entityId) || entityId < 1) throw workflowError("Invalid requisition.", 400);
  const { record, context, error } = await resolvePlaceholders({
    documentType: "purchaseRequest",
    entityId,
    currentUser: req.currentUser,
    permissions: req.permissions,
  });
  if (error) throw workflowError(error, 404);
  const version = await printVersion();
  const fields = [];
  if (!version.bodyHtml.includes("{pr_status}")) fields.push("{pr_status}");
  if (!version.bodyHtml.includes("{pr_bac_reference}")) fields.push("BAC verification: {pr_bac_reference}");
  if (["draft", "returned"].includes(record.status) || context.pr_status.startsWith("Historical"))
    fields.unshift("REFERENCE COPY ONLY");
  const banner = fields.length ? `<p class="pr-copy">${fields.join(" / ")}</p>` : "";
  const footerHtml = version.footerHtml === stock.footerHtml
    ? '<div style="width:100%; text-align:center; font-size:8pt; color:#555">{document_no} &nbsp; | &nbsp; Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>'
    : version.footerHtml;
  const form = renderTemplate({
    version: { ...version, footerHtml, bodyHtml: banner + version.bodyHtml, css: printCss + (version.css ?? "") },
    context: { ...context, document_no: record.prNumber },
    title: `${record.prNumber} - Purchase Request`,
  });
  const options = {
    pageSize: version.pageSize || "A4",
    landscape: Boolean(version.landscape),
    margins: version.margins ?? { top: "16mm", right: "16mm", bottom: "20mm", left: "16mm" },
    headerHtml: form.headerHtml,
    footerHtml: form.footerHtml,
  };
  const revision = createHash("sha256")
    .update(JSON.stringify([form.html, options]))
    .digest("hex");
  return {
    id: record.id,
    filename: record.prNumber.replace(/[^A-Za-z0-9_.-]/g, "_") + ".pdf",
    status: context.pr_status,
    revision,
    html: form.html,
    options,
  };
}

export async function printPr(req, res) {
  const copy = await buildPrPrint(req);
  res.setHeader("Cache-Control", "private, no-store");
  if (req.query.format !== "pdf") {
    const { html, status, revision, filename } = copy;
    return res.json({
      html,
      status,
      revision,
      filename,
      pageSize: copy.options.pageSize,
      landscape: copy.options.landscape,
    });
  }
  if (req.query.revision && req.query.revision !== copy.revision)
    throw workflowError(
      "The requisition or template has changed. Reopen the print preview before downloading.",
      409,
    );
  let pdf;
  try {
    pdf = await renderPdf(copy.html, copy.options);
  } catch (error) {
    if (error instanceof BrowserUnavailableError)
      throw workflowError("PDF generation is unavailable. Choose Print, then Save as PDF in your browser.", 503);
    throw error;
  }
  await auditFromRequest(req, {
    actionType: "pr.pdfGenerated",
    entityRef: "pr",
    entityId: copy.id,
    summary: "Generated a PDF copy of the saved purchase request.",
    afterState: { status: copy.status, revision: copy.revision },
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${copy.filename}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(pdf);
}
