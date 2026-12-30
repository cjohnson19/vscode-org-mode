// Random tables for table formulas, of the kinds scripts/table-formula-fuzz.js
// builds: text among the numbers, references that miss the table, marks and
// names, tables placed oddly in the text, several tables at once. Unlike the
// cases of tables-formulas.js these are not all expected to come out as in
// Emacs: the test accepts a table the port leaves alone because it declines a
// formula, or because Emacs stopped with an error as well.
//
// Emacs must return from every case, or recording never ends. After changing
// the fuzz script or the numbers below, run it with the same seed and the
// largest count, `node scripts/table-formula-fuzz.js 250 20262`, which names
// the cases Emacs does not return from.

const { groupsOf, randomCases } = require("../table-formula-fuzz");

const SEED = 20262;

module.exports = [
  ["wild", 250],
  ["iterated", 150],
  ["marked", 200],
  ["placed", 200],
  ["buffer", 150],
].flatMap(([kind, count]) => groupsOf(kind, randomCases(kind, SEED, count)));
