import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  addDaysToCalendarDateKey,
  calendarDateKeyToUtcDate,
  compareCalendarDates,
  daysBetweenCalendarDates,
  displayInvoiceStatus,
  formatCalendarDateValue,
  isCalendarDateInMonth,
  isValidCalendarDateKey,
  monthCalendarDateBounds,
  monthKeyOfCalendarDate,
  parseCalendarDateInput,
  todayCalendarDateKey,
  toCalendarDate,
  toCalendarDateKey,
} from '../src/lib/calendar-date';

/*
 * The one calendar-date rule. Domain dates (bill due dates, planned-expense dates, expense dates)
 * are calendar dates stored at UTC midnight. They are read in Europe/Athens, so a legacy local-midnight
 * value and a UTC-midnight value for the same day produce the same key in every process timezone.
 */
function run() {
  const tz = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'default';
  console.log(`🧪 Starting calendar-date unit test suite (TZ: ${tz})...\n`);

  try {
    // 1. Stored form: UTC midnight reads back to its own day, independent of the process timezone.
    assert.equal(toCalendarDateKey('2026-12-01T00:00:00.000Z'), '2026-12-01');
    assert.equal(toCalendarDateKey(new Date('2026-01-01T00:00:00.000Z')), '2026-01-01');
    assert.equal(toCalendarDateKey('2026-01-31T00:00:00.000Z'), '2026-01-31');
    console.log('✓ Test 1: UTC-midnight domain dates read as their own calendar day');

    // 2. Legacy values written as process-local midnight still mean the day the user picked.
    assert.equal(toCalendarDateKey(new Date(2026, 11, 1)), '2026-12-01');
    assert.equal(toCalendarDateKey(new Date(2026, 0, 1)), '2026-01-01');
    console.log('✓ Test 2: local-midnight dates keep their day in this process timezone');

    // 3. A legacy Athens-midnight value (stored as the previous day 22:00Z in winter) is still the chosen day.
    assert.equal(toCalendarDateKey('2026-11-30T22:00:00.000Z'), '2026-12-01');
    assert.equal(toCalendarDateKey('2026-01-31T22:00:00.000Z'), '2026-02-01');
    console.log('✓ Test 3: legacy non-UTC-midnight values land on the Europe/Athens day');

    // 4. Plain 'YYYY-MM-DD' strings pass through unchanged; invalid keys are rejected.
    assert.equal(toCalendarDateKey('2026-12-01'), '2026-12-01');
    assert.equal(isValidCalendarDateKey('2026-12-01'), true);
    assert.equal(isValidCalendarDateKey('2026-02-30'), false);
    assert.equal(isValidCalendarDateKey('2026-13-01'), false);
    assert.equal(isValidCalendarDateKey(20260101), false);
    assert.equal(parseCalendarDateInput('2026-12-01')?.toISOString(), '2026-12-01T00:00:00.000Z');
    assert.equal(parseCalendarDateInput('2026-02-31'), null, 'an impossible day is rejected, not rolled over');
    assert.equal(parseCalendarDateInput('2026-13-01'), null);
    assert.equal(parseCalendarDateInput('2026-12-01T22:00:00.000Z')?.toISOString(), '2026-12-02T00:00:00.000Z');
    console.log('✓ Test 4: calendar-date keys are validated strictly and pass through');

    // 5. Normalising to the stored form always yields UTC midnight.
    const normalised = toCalendarDate('2026-11-30T22:00:00.000Z');
    assert.equal(normalised.toISOString(), '2026-12-01T00:00:00.000Z');
    assert.equal(normalised.getUTCHours(), 0);
    assert.equal(calendarDateKeyToUtcDate('2026-12-01')?.toISOString(), '2026-12-01T00:00:00.000Z');
    assert.equal(calendarDateKeyToUtcDate('2026-02-30'), null);
    console.log('✓ Test 5: normalising a domain date produces UTC midnight');

    // 6. Month membership is calendar-date based, including month boundaries.
    assert.equal(monthKeyOfCalendarDate('2026-12-01'), '2026-12');
    assert.equal(monthKeyOfCalendarDate(new Date('2026-11-30T22:00:00.000Z')), '2026-12');
    assert.equal(isCalendarDateInMonth('2026-11-30', '2026-12'), false);
    assert.equal(isCalendarDateInMonth('2026-12-01', '2026-12'), true);
    assert.equal(isCalendarDateInMonth('2026-12-31', '2026-12'), true);
    assert.deepEqual(monthCalendarDateBounds('2026-02'), { start: '2026-02-01', end: '2026-02-28' });
    assert.deepEqual(monthCalendarDateBounds('2024-02'), { start: '2024-02-01', end: '2024-02-29' });
    assert.deepEqual(monthCalendarDateBounds('2026-12'), { start: '2026-12-01', end: '2026-12-31' });
    console.log('✓ Test 6: month membership and month bounds are calendar dates (leap February included)');

    // 7. Ordering and day differences do not depend on daylight-saving days.
    assert.equal(compareCalendarDates('2026-11-30', '2026-12-01') < 0, true);
    assert.equal(compareCalendarDates('2026-12-01', '2026-12-01'), 0);
    assert.equal(daysBetweenCalendarDates('2026-12-01', '2026-11-30'), 1);
    assert.equal(daysBetweenCalendarDates('2026-11-30', '2026-12-01'), -1);
    assert.equal(daysBetweenCalendarDates('2026-03-30', '2026-03-28'), 2); // DST starts in Athens on 2026-03-29
    assert.equal(daysBetweenCalendarDates('2026-10-26', '2026-10-24'), 2); // DST ends on 2026-10-25
    assert.equal(addDaysToCalendarDateKey('2026-12-31', 1), '2027-01-01');
    assert.equal(addDaysToCalendarDateKey('2024-02-28', 1), '2024-02-29');
    assert.equal(addDaysToCalendarDateKey('2026-01-01', -1), '2025-12-31');
    console.log('✓ Test 7: ordering and day differences survive month, year and DST boundaries');

    // 8. "Today" is the Europe/Athens calendar date of the instant (winter and summer offsets).
    assert.equal(todayCalendarDateKey(new Date('2026-11-30T21:59:59.000Z')), '2026-11-30');
    assert.equal(todayCalendarDateKey(new Date('2026-11-30T22:00:00.000Z')), '2026-12-01');
    assert.equal(todayCalendarDateKey(new Date('2026-06-30T20:59:59.000Z')), '2026-06-30');
    assert.equal(todayCalendarDateKey(new Date('2026-06-30T21:00:00.000Z')), '2026-07-01');
    assert.equal(todayCalendarDateKey(new Date('2026-12-01T12:00:00.000Z'), 'UTC'), '2026-12-01');
    console.log('✓ Test 8: "today" follows the user timezone, including DST offsets');

    // 9. The one overdue rule: due before today and not settled. Stored OVERDUE is never read for display.
    const today = '2026-12-01';
    assert.equal(displayInvoiceStatus({ dueDate: '2026-12-01', status: 'PENDING' }, today), 'PENDING');
    assert.equal(displayInvoiceStatus({ dueDate: '2026-11-30', status: 'PENDING' }, today), 'OVERDUE');
    assert.equal(displayInvoiceStatus({ dueDate: '2026-11-30', status: 'PAID' }, today), 'PAID');
    assert.equal(displayInvoiceStatus({ dueDate: '2026-12-01', status: 'OVERDUE' }, today), 'PENDING');
    assert.equal(displayInvoiceStatus({ dueDate: '2026-12-20', status: 'OVERDUE' }, today), 'PENDING');
    assert.equal(displayInvoiceStatus({ dueDate: '2026-11-30T22:00:00.000Z', status: 'PENDING' }, today), 'PENDING');
    console.log('✓ Test 9: a bill due today is never overdue; a settled bill never becomes overdue');

    // 10. Calendar-feed values are built from the calendar date, not a timezone-dependent local read.
    assert.equal(formatCalendarDateValue('2026-12-01'), '20261201');
    assert.equal(formatCalendarDateValue('2026-11-30T22:00:00.000Z'), '20261201');
    console.log('✓ Test 10: calendar-feed date values use the calendar date');

    // 11. Guard: no component or route reads a domain date through toISOString().slice or getUTC*.
    const offenders = sourceFiles().filter((file) => {
      const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
      return /getUTC|toISOString\(\)\s*\.slice\(\s*0\s*,\s*10\s*\)/.test(src);
    });
    assert.deepEqual(offenders, [], 'domain dates are read only through src/lib/calendar-date.ts');
    console.log('✓ Test 11: no direct UTC date reads outside the shared helper');

    console.log('\n🎉 All calendar-date tests passed successfully!\n');
  } catch (err) {
    console.error('❌ Test failed:', err);
    process.exit(1);
  }
}

const ROOT = path.resolve(__dirname, '..');

function sourceFiles(dir = path.join(ROOT, 'src')): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    if (!/\.(ts|tsx)$/.test(entry.name)) return [];
    return [path.relative(ROOT, full)].filter(
      (file) => !file.endsWith(path.join('src', 'lib', 'calendar-date.ts'))
    );
  });
}

run();
