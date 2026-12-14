import { Op } from "sequelize";
import { sequelize } from "../models/db.js";
import { AppEntry } from "../models/appEntryModel.js";
import { Department } from "../models/departmentModel.js";
import { PrHeader } from "../models/prModel.js";
import { LIVE_PR_STATUSES } from "./prWorkflow.js";
import { daysBefore, manilaDate, prDeadline } from "./planSchedule.js";
import { notifyUsers, NOTIFICATION_EVENTS } from "./notifier.js";
import { cents } from "./financialCalculations.js";

let lastRun;
export async function sendPrReminders(now = new Date()) {
  const today = manilaDate(now);
  const hour = Math.floor(now.getTime() / 3600000);
  if (hour === lastRun) return;
  const rows = await AppEntry.findAll({
    attributes: ["id", "procurementSchedule"],
    where: {
      status: ["approved", "locked"],
      fiscalYear: { [Op.gte]: Number(today.slice(0, 4)) },
    },
  });
  const pending = (row) =>
    row.procurementSchedule?.supplyType &&
    row.procurementSchedule.periods.some((p) => today <= prDeadline(p) && today >= daysBefore(prDeadline(p), 7));
  for (const row of rows.filter(pending)) {
    await sequelize.transaction(async (transaction) => {
      const entry = await AppEntry.findByPk(row.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!entry?.scopingCopy || !["approved", "locked"].includes(entry.status) || !pending(entry)) return;
      const sent = { ...entry.prReminders };
      const dept = await Department.findByPk(entry.implementingUnitId, { transaction });
      const prs = await PrHeader.findAll({
        where: { appEntryId: entry.id, status: LIVE_PR_STATUSES },
        transaction,
      });
      for (const period of entry.procurementSchedule.periods) {
        const due = prDeadline(period);
        if (today > due || today < daysBefore(due, 7) || sent[due] === today || (sent[due] && today !== due))
          continue;
        const amount = prs
          .filter((pr) => pr.plannedDate === period.deadline)
          .reduce((n, pr) => n + cents(pr.totalAmount), 0);
        if (amount >= cents(period.amount)) continue;
        await notifyUsers(
          [entry.createdById, dept?.headUserId],
          {
            type: NOTIFICATION_EVENTS.APP_APPROVED,
            title: "BAC reminder: PR due " + due,
            body:
              entry.projectTitle +
              " | Procurement " +
              period.deadline +
              ". Submit the remaining requirements to BAC by the cutoff.",
            link: "/purchase-requisitions",
            refEntity: "appEntry",
            refId: entry.id,
            severity: "info",
          },
          { transaction },
        );
        sent[due] = today;
      }
      await entry.update({ prReminders: sent }, { transaction, silent: true });
    });
  }
  lastRun = hour;
}
