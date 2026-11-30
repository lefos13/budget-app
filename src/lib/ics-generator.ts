import {
  calendarDateKeyToUtcDate,
  displayInvoiceStatus,
  formatCalendarDateValue,
  todayCalendarDateKey,
  toCalendarDateKey,
  type CalendarDate,
} from './calendar-date';

export interface IcsBillItem {
  id: string;
  seriesId: string;
  title: string;
  amount: number;
  currency: string;
  dueDate: Date | string;
  status: string;
  type?: string;
  invoiceNumber?: string | null;
  notes?: string | null;
  categoryName?: string | null;
  isRecurring?: boolean;
  recurrenceInterval?: string;
  reminderDaysBefore?: number;
}

export function generateIcsCalendar(
  walletName: string,
  bills: IcsBillItem[],
  today: CalendarDate = todayCalendarDateKey()
): string {
  const formatDateUtc = (d: Date) => {
    return d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  };

  const cleanText = (str: string) => {
    return str
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\n/g, '\\n');
  };

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Aura Budget//Invoice Reminders//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${cleanText(walletName)} - Bills & Invoices`,
    'X-WR-TIMEZONE:UTC',
  ];

  const nowStamp = formatDateUtc(new Date());

  // Identify the bill with the latest dueDate in each recurring series
  const seriesLatestBillId = new Map<string, string>();
  const seriesLatestDueTime = new Map<string, number>();

  for (const bill of bills) {
    const isRecurring = Boolean(
      (bill.isRecurring || bill.type === 'SUBSCRIPTION') &&
      bill.recurrenceInterval &&
      bill.recurrenceInterval !== 'NONE'
    );
    if (!isRecurring) continue;

    const dueTime = calendarDateKeyToUtcDate(toCalendarDateKey(bill.dueDate))!.getTime();
    const currentMax = seriesLatestDueTime.get(bill.seriesId);

    if (currentMax === undefined || dueTime > currentMax) {
      seriesLatestDueTime.set(bill.seriesId, dueTime);
      seriesLatestBillId.set(bill.seriesId, bill.id);
    }
  }

  for (const bill of bills) {
    const displayStatus = displayInvoiceStatus(bill, today);
    const statusPrefix = displayStatus === 'PAID' ? '✓ [PAID] ' : displayStatus === 'OVERDUE' ? '⚠️ [OVERDUE] ' : '📅 [DUE] ';
    const summary = `${statusPrefix}${bill.title} (${bill.currency} ${bill.amount.toFixed(2)})`;
    const dtstart = formatCalendarDateValue(bill.dueDate);

    let desc = `Amount: ${bill.currency} ${bill.amount.toFixed(2)}\\nStatus: ${displayStatus}`;
    if (bill.categoryName) desc += `\\nCategory: ${bill.categoryName}`;
    if (bill.invoiceNumber) desc += `\\nInvoice #: ${bill.invoiceNumber}`;
    if (bill.notes) desc += `\\nNotes: ${bill.notes}`;

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:bill-${bill.id}@aurabudget.app`);
    lines.push(`DTSTAMP:${nowStamp}`);
    lines.push(`DTSTART;VALUE=DATE:${dtstart}`);
    lines.push(`DTEND;VALUE=DATE:${dtstart}`);
    lines.push(`SUMMARY:${cleanText(summary)}`);
    lines.push(`DESCRIPTION:${desc}`);
    lines.push(`STATUS:${displayStatus === 'PAID' ? 'CANCELLED' : 'CONFIRMED'}`);

    // If bill is recurring, add RRULE ONLY on the row with the latest dueDate in its series
    // (only recurring rows are registered in seriesLatestBillId)
    if (seriesLatestBillId.get(bill.seriesId) === bill.id) {
      if (bill.recurrenceInterval === 'MONTHLY') {
        lines.push('RRULE:FREQ=MONTHLY');
      } else if (bill.recurrenceInterval === 'QUARTERLY') {
        lines.push('RRULE:FREQ=MONTHLY;INTERVAL=3');
      } else if (bill.recurrenceInterval === 'WEEKLY') {
        lines.push('RRULE:FREQ=WEEKLY');
      } else if (bill.recurrenceInterval === 'YEARLY') {
        lines.push('RRULE:FREQ=YEARLY');
      }
    }

    // Add Alarms if not paid
    if (displayStatus !== 'PAID') {
      const reminderDays = bill.reminderDaysBefore || 3;
      // 1st alarm: X days before
      lines.push('BEGIN:VALARM');
      lines.push(`TRIGGER:-P${reminderDays}D`);
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${cleanText(`Reminder: ${bill.title} is due in ${reminderDays} days!`)}`);
      lines.push('END:VALARM');

      // 2nd alarm: 1 day before
      lines.push('BEGIN:VALARM');
      lines.push('TRIGGER:-P1D');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${cleanText(`Urgent: ${bill.title} is due tomorrow!`)}`);
      lines.push('END:VALARM');
    }

    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
