import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { confirmDeadline, fromTime, parseHours, toTime, type WeekHours } from "./opening-hours";

// Monday to Friday 8–22, Saturday 9–16, closed on Sunday.
const week: WeekHours = [...Array(5).fill([480, 1320]), [540, 960], null];
// Belgrade is UTC+1 in winter: 2026-12-01 is a Tuesday.
const at = (iso: string) => new Date(iso);

describe("confirmDeadline", () => {
  test("open: 15 minutes later", () => {
    assert.equal(confirmDeadline(at("2026-12-01T11:00:00+01:00"), week).toISOString(), at("2026-12-01T11:15:00+01:00").toISOString());
  });
  test("before opening: 15 minutes after it opens", () => {
    assert.equal(confirmDeadline(at("2026-12-01T06:30:00+01:00"), week).toISOString(), at("2026-12-01T08:15:00+01:00").toISOString());
  });
  test("just before closing: the rest carries over to the next opening", () => {
    assert.equal(confirmDeadline(at("2026-12-01T21:55:00+01:00"), week).toISOString(), at("2026-12-02T08:10:00+01:00").toISOString());
  });
  test("Saturday evening skips the closed Sunday", () => {
    assert.equal(confirmDeadline(at("2026-12-05T18:00:00+01:00"), week).toISOString(), at("2026-12-07T08:15:00+01:00").toISOString());
  });
  test("summer time (UTC+2)", () => {
    // 2026-07-01 is a Wednesday.
    assert.equal(confirmDeadline(at("2026-07-01T07:00:00+02:00"), week).toISOString(), at("2026-07-01T08:15:00+02:00").toISOString());
  });
  test("no hours: always open", () => {
    assert.equal(confirmDeadline(at("2026-12-06T03:00:00+01:00"), null).toISOString(), at("2026-12-06T03:15:00+01:00").toISOString());
  });
});

describe("hours helpers", () => {
  test("parseHours drops malformed days and needs all 7", () => {
    assert.deepEqual(parseHours([[480, 1320], [1320, 480], null, "x", [0, 1440], null, null]), [[480, 1320], null, null, null, [0, 1440], null, null]);
    assert.equal(parseHours([[480, 1320]]), null);
  });
  test("times", () => {
    assert.equal(toTime(485), "08:05");
    assert.equal(fromTime("8:05"), 485);
    assert.equal(fromTime("25:00"), null);
  });
});
