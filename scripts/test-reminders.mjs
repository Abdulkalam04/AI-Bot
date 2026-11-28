// Run: npm run test:unit  (reminder scheduling + task ordering)
import assert from "node:assert/strict";
import { planReminders, LATE_GRACE_MS, MAX_WAIT_MS } from "../lib/reminders.ts";
import { compareTasks } from "../lib/tasks.ts";

const now = new Date(2026, 10, 28, 12, 0, 0).getTime();
const iso = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
};
const task = (id, offsetMin, extra = {}) => ({ id, title: id, time: iso(now + offsetMin * 60000), status: "in_progress", createdAt: 0, remind: true, ...extra });

{
  const plan = planReminders([task("soon", 10), task("later", 30)], now);
  assert.deepEqual(plan.due, []);
  assert.equal(plan.waitMs, 10 * 60000, "wakes for the earliest one");
}
{
  const plan = planReminders([task("now", 0), task("late", -30), task("ancient", -(LATE_GRACE_MS / 60000) - 5)], now);
  assert.deepEqual(plan.due.map((t) => t.id).sort(), ["late", "now"]);
  assert.deepEqual(plan.stale.map((t) => t.id), ["ancient"], "too old: skipped, not notified");
}
{
  const plan = planReminders(
    [task("off", 5, { remind: false }), task("done", -1, { status: "done" }), task("fired", -1, { remindedAt: now - 1000 }), { ...task("notime", 0), time: undefined }],
    now
  );
  assert.deepEqual(plan.due, []);
  assert.equal(plan.waitMs, null, "nothing to wait for");
}
{
  const plan = planReminders([task("tomorrow", 24 * 60)], now);
  assert.equal(plan.waitMs, MAX_WAIT_MS, "long waits are capped");
}
{
  const a = { id: "a", title: "a", status: "in_progress", createdAt: 1, time: iso(now + 60000) };
  const b = { id: "b", title: "b", status: "in_progress", createdAt: 2, time: iso(now) };
  assert.ok(compareTasks(a, b) > 0, "by time when there is no manual order");
  assert.ok(compareTasks({ ...a, order: 0 }, { ...b, order: 1 }) < 0, "manual order wins");
}
console.log("✓ reminder scheduling and task ordering checks passed");
