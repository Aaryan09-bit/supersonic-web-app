import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeExamExpiresAtIso,
  computeProgressRatio,
  computeRemainingSeconds,
  createClockAnchor,
  getMilestoneAnnouncement,
  getTimerUrgency,
  getUrgencyLabel,
} from './countdownTimer';

test('createClockAnchor compensates for skewed client clocks (>2s) and computes accurate remaining seconds', () => {
  const serverNow = Date.parse('2026-11-22T12:00:00.000Z');
  const expiresAtIso = new Date(serverNow + 600_000).toISOString(); // 10 minutes left on server
  const skewedClientNow = serverNow + 180_000; // client clock is 3 minutes fast

  const anchor = createClockAnchor(expiresAtIso, 600, skewedClientNow);
  assert.equal(computeRemainingSeconds(anchor, skewedClientNow), 600);
  assert.equal(computeRemainingSeconds(anchor, skewedClientNow + 45_000), 555);
  assert.equal(computeRemainingSeconds(anchor, skewedClientNow + 600_000), 0);
  assert.equal(computeRemainingSeconds(anchor, skewedClientNow + 700_000), 0);
});

test('computeProgressRatio clamps safely between 0 and 1', () => {
  assert.equal(computeProgressRatio(1200, 1200), 1);
  assert.equal(computeProgressRatio(600, 1200), 0.5);
  assert.equal(computeProgressRatio(0, 1200), 0);
  assert.equal(computeProgressRatio(-5, 1200), 0);
  assert.equal(computeProgressRatio(1500, 1200), 1);
  assert.equal(computeProgressRatio(10, 0), 1);
  assert.equal(computeProgressRatio(0, 0), 0);
});

test('getTimerUrgency adapts cleanly for standard (20 min) and short (2 min) examinations', () => {
  // 20-minute exam (1200s): warning <= 300s (5m), critical <= 60s (1m)
  assert.equal(getTimerUrgency(900, 1200), 'normal');
  assert.equal(getTimerUrgency(301, 1200), 'normal');
  assert.equal(getTimerUrgency(300, 1200), 'warning');
  assert.equal(getTimerUrgency(61, 1200), 'warning');
  assert.equal(getTimerUrgency(60, 1200), 'critical');
  assert.equal(getTimerUrgency(1, 1200), 'critical');
  assert.equal(getTimerUrgency(0, 1200), 'expired');

  // 2-minute exam (120s): critical <= 15s, warning <= 30s
  assert.equal(getTimerUrgency(90, 120), 'normal');
  assert.equal(getTimerUrgency(30, 120), 'warning');
  assert.equal(getTimerUrgency(15, 120), 'critical');
  assert.equal(getTimerUrgency(0, 120), 'expired');
});

test('getUrgencyLabel returns explicit non-hue-only text for all urgency states', () => {
  assert.equal(getUrgencyLabel('normal'), 'Time Left');
  assert.equal(getUrgencyLabel('warning'), 'Final Minutes');
  assert.equal(getUrgencyLabel('critical'), 'Ending Soon');
  assert.equal(getUrgencyLabel('expired', false), 'Time Up');
  assert.equal(getUrgencyLabel('expired', true), 'Auto-Submitting');
});

test('getMilestoneAnnouncement fires only on threshold crossings and silence regular ticks', () => {
  assert.equal(getMilestoneAnnouncement(305, 304), null);
  assert.match(getMilestoneAnnouncement(301, 300) || '', /5 minutes remaining/i);
  assert.equal(getMilestoneAnnouncement(300, 299), null);
  assert.match(getMilestoneAnnouncement(61, 60) || '', /1 minute remaining/i);
  assert.match(getMilestoneAnnouncement(31, 30) || '', /30 seconds remaining/i);
  assert.match(getMilestoneAnnouncement(11, 10) || '', /10 seconds remaining/i);
  assert.match(getMilestoneAnnouncement(1, 0) || '', /Time is up/i);
  assert.equal(getMilestoneAnnouncement(0, 0), null);
});

test('computeExamExpiresAtIso adds durationMinutes to startedAt accurately', () => {
  const started = '2026-11-22T10:00:00.000Z';
  assert.equal(
    computeExamExpiresAtIso(started, 25),
    '2026-11-22T10:25:00.000Z'
  );
});
