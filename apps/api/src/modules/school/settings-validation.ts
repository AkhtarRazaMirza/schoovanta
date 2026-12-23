import { z } from 'zod';

const time24hRegex = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const bcp47Regex = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const isoCurrencyRegex = /^[A-Z]{3}$/;

export function isValidIanaTimezone(value: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function isValidBcp47Locale(value: string): boolean {
  if (!bcp47Regex.test(value)) return false;
  try {
    const canonical = Intl.getCanonicalLocales(value);
    return canonical.length > 0;
  } catch {
    return false;
  }
}

export function isValidIso4217Currency(value: string): boolean {
  if (!isoCurrencyRegex.test(value)) return false;
  if (typeof Intl.supportedValuesOf === 'function') {
    try {
      return Intl.supportedValuesOf('currency').includes(value);
    } catch {
      return true;
    }
  }
  return true;
}

function hasUniqueItems<T>(items: T[]): boolean {
  return new Set(items).size === items.length;
}

export const timezoneSchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .refine(isValidIanaTimezone, { message: 'Provide a valid IANA timezone (e.g. Asia/Kolkata).' });

export const localeSchema = z
  .string()
  .trim()
  .min(2)
  .max(20)
  .refine(isValidBcp47Locale, { message: 'Provide a valid BCP 47 locale (e.g. en-IN).' });

export const currencySchema = z.string().trim().length(3).refine(isValidIso4217Currency, {
  message: 'Provide a valid uppercase 3-letter ISO 4217 currency code (e.g. INR).',
});

export const attendancePolicySchema = z
  .object({
    markingWindow: z
      .object({
        opensAt: z
          .string()
          .regex(time24hRegex, 'opensAt must use 24-hour HH:MM format (00:00–23:59).')
          .optional(),
        closesAt: z
          .string()
          .regex(time24hRegex, 'closesAt must use 24-hour HH:MM format (00:00–23:59).')
          .optional(),
      })
      .strict()
      .refine((value) => !value.opensAt || !value.closesAt || value.opensAt < value.closesAt, {
        message: 'closesAt must be later than opensAt.',
        path: ['closesAt'],
      })
      .optional(),
    lateCutoff: z
      .string()
      .regex(time24hRegex, 'lateCutoff must use 24-hour HH:MM format (00:00–23:59).')
      .nullable()
      .optional(),
    holidays: z
      .object({
        weekdays: z
          .array(z.number().int().min(0).max(6))
          .max(7)
          .refine(hasUniqueItems, { message: 'Duplicate weekdays are not allowed.' })
          .optional(),
        dates: z
          .array(z.iso.date())
          .max(120)
          .refine(hasUniqueItems, { message: 'Duplicate holiday dates are not allowed.' })
          .optional(),
      })
      .strict()
      .optional(),
    leaveStatuses: z
      .array(z.string().trim().min(1).max(40))
      .max(10)
      .refine(hasUniqueItems, { message: 'Duplicate leave statuses are not allowed.' })
      .optional(),
    excusedEnabled: z.boolean().optional(),
    halfDayEnabled: z.boolean().optional(),
  })
  .strict();

export const calendarPolicySchema = z
  .object({
    workingDays: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .refine(hasUniqueItems, { message: 'Duplicate workingDays are not allowed.' })
      .optional(),
    holidays: z
      .array(
        z
          .object({
            date: z.iso.date(),
            name: z.string().trim().min(2).max(120),
          })
          .strict(),
      )
      .max(120)
      .optional(),
  })
  .strict();

export const institutionSettingsPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(180).optional(),
    timezone: timezoneSchema.optional(),
    locale: localeSchema.optional(),
    currency: currencySchema.optional(),
    attendancePolicy: attendancePolicySchema.optional(),
    calendarPolicy: calendarPolicySchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one setting field to update.',
  });
