import type { LocalDate } from '@baby-tracker/shared';

const MS_PER_DAY = 86_400_000;

/** An age as whole weeks and the days left over. */
export interface BabyAge {
  weeks: number;
  days: number;
}

/**
 * How old a baby is on `today`, counted in calendar days: the birth day itself
 * is day 0. Both dates are plain calendar dates, read as UTC midnights, so a
 * daylight-saving change between them cannot add or lose a day.
 *
 * Null when the birth date is still ahead — there is no age to show yet.
 */
export function babyAgeOn(birthDate: LocalDate, today: LocalDate): BabyAge | null {
  const total = Math.round((Date.parse(today) - Date.parse(birthDate)) / MS_PER_DAY);
  if (total < 0) return null;
  return { weeks: Math.floor(total / 7), days: total % 7 };
}
