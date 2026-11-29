import assert from "node:assert/strict";
import test from "node:test";
import { practiceForClient } from "./practice-session";

const practice = {
  id: "practice", status: "OFFERED", hintCount: 0, answerCount: 0,
  indicatorCode: "RPL-I01", concept: "RPL", code: "Q1", question: "Soal",
  options: { A: "Pertama", B: "Kedua", C: "Ketiga", D: "Keempat" },
  answerKey: "B" as const, events: [],
};

test("unstarted and dismissed cards do not receive the local grading key", () => {
  assert.equal(practiceForClient(practice)?.answerKey, null);
  assert.equal(practiceForClient({ ...practice, status: "DISMISSED" })?.answerKey, null);
  assert.equal(practice.answerKey, "B");
});

test("a started card can grade locally without another network response", () => {
  const card = practiceForClient({ ...practice, status: "ACTIVE" });
  assert.ok(card);
  assert.equal(card.answerKey, "B");
  assert.deepEqual(card.options, practice.options);
});

test("missing cards do not produce a grading payload", () => {
  assert.equal(practiceForClient(null), null);
});
