import test, { after } from "node:test";
import assert from "node:assert/strict";
import { sequelize } from "../models/db.js";
import { rebaselineIntegrity, INTEGRITY_DISCREPANCY_TYPES } from "../controllers/securityController.js";
import { OFFICIAL_ROSTER } from "../scripts/syncOfficials.mjs";
import { SURVEY_ACCOUNT_DIRECTORY } from "../services/surveySandbox.js";

after(() => sequelize.close());

test("official roster and survey directory include all 14 named municipal officials", () => {
  const expectedNames = [
    "Aurora C. Siñel, MBO",
    "Engr. Froiland R. Arimado",
    "Nerissa R. Quintinio",
    "Nerissa C. Gutierrez",
    "Benito Q. Ballesteros",
    "Peter Francis Alanes",
    "Lucia A. Coching",
    "Maribel C. Fabello",
    "Maricar M. Garcia",
    "Gisselle Merez",
    "Engr. Erwin S. Dimapilis",
    "Suzainne Sioco Tesorero",
    "Aurora Cajilig Siñel",
    "Agnes Balaibo Antaran",
  ];
  const rosterNames = new Set(OFFICIAL_ROSTER.map((o) => o.name));
  const surveyNames = new Set(SURVEY_ACCOUNT_DIRECTORY.map((o) => o.name));
  for (const name of expectedNames) {
    assert.ok(rosterNames.has(name), `Missing from OFFICIAL_ROSTER: ${name}`);
    assert.ok(surveyNames.has(name), `Missing from SURVEY_ACCOUNT_DIRECTORY: ${name}`);
  }
});

test("rebaselineIntegrity requires a stated reason and scopes auto-resolution to integrity discrepancies only", async () => {
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  await rebaselineIntegrity({ body: { reason: "   " }, currentUser: { id: 1, name: "Admin" } }, res);
  assert.equal(res.statusCode, 400);

  assert.deepEqual(
    [...INTEGRITY_DISCREPANCY_TYPES].sort(),
    ["privilegeChanged", "recordDeletedOutsideSystem", "recordInsertedOutsideSystem", "recordModifiedOutsideSystem"]
  );
});
