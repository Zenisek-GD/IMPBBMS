import assert from "node:assert/strict";
import test from "node:test";
import { rankPracticeBids } from "../../municipal-frontend/src/pages/bidding/awardPractice.js";

const bids = [
  { label: "A", quality: "95", price: "90" },
  { label: "B", quality: "90", price: "70" },
  { label: "C", quality: "60", price: "" },
];

test("MEARB practice excludes bids below the quality minimum and ranks eligible prices using the configured weights", () => {
  const config = { criterion: "MEARB", budget: 100, minimum: 70, priceWeight: 30 };
  assert.deepEqual(rankPracticeBids(bids, config).rows.map((row) => row.label), ["B", "A"]);
  assert.deepEqual(rankPracticeBids(bids, { ...config, budget: 80 }).rows.map((row) => row.label), ["B"]);
  assert.match(rankPracticeBids(bids, { ...config, priceWeight: 10 }).message, /15% to 40%/);
});

test("MARB practice opens only the highest technical offer and stops on an over-budget or tied result", () => {
  assert.deepEqual(rankPracticeBids(bids, { criterion: "MARB", budget: 100 }).rows.map((row) => row.label), ["A"]);
  assert.match(rankPracticeBids(bids, { criterion: "MARB", budget: 80 }).message, /disqualified/);
  assert.match(rankPracticeBids([bids[0], { ...bids[1], quality: "95" }], { criterion: "MARB", budget: 100 }).message, /tied/);
});
