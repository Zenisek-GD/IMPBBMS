import { buildProcurementTraceability } from "../services/procurementTraceability.js";

export const traceAppEntry = async (req, res) => {
  const trace = await buildProcurementTraceability({
    appEntryId: req.params.id,
    req,
  });
  res.json(trace);
};

export const traceBudgetProposalLine = async (req, res) => {
  const trace = await buildProcurementTraceability({
    budgetProposalLineId: req.params.lineId,
    req,
  });
  res.json(trace);
};

export const traceAppropriation = async (req, res) => {
  const trace = await buildProcurementTraceability({
    appropriationId: req.params.id,
    req,
  });
  res.json(trace);
};
