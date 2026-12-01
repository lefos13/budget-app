import type { PrismaClient } from '@prisma/client';

export interface NormalizeOptions {
  /** Restrict to one wallet (tests); production runs over every row. */
  walletId?: string;
  timeZone?: string;
  /** Receives one human-readable line per table; defaults to console.log. */
  log?: (line: string) => void;
}

export interface NormalizeTableCount {
  table: string;
  field: string;
  scanned: number;
  updated: number;
}

export interface NormalizeSummary {
  tables: NormalizeTableCount[];
  totalUpdated: number;
}

/** Calendar date ('YYYY-MM-DD') of an instant in `timeZone` (default Europe/Athens). */
export function calendarDateKeyOf(value: Date | string, timeZone?: string): string;

/** Stored form of a domain date: UTC midnight of its calendar date in `timeZone`. */
export function normalisedDomainDate(value: Date | string, timeZone?: string): Date;

export function normalizeDomainDates(db: PrismaClient, options?: NormalizeOptions): Promise<NormalizeSummary>;

/** Release entry: the whole normalisation in one transaction (a failure leaves the database untouched). */
export function runNormalizeDomainDates(
  client: PrismaClient,
  options?: NormalizeOptions
): Promise<NormalizeSummary>;
