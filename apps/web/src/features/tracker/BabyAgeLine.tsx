import { useTranslation } from 'react-i18next';
import type { Baby, LocalDate } from '@baby-tracker/shared';
import { babyAgeOn } from './babyAge.js';

/**
 * The selected baby's age in weeks and days, with the birth date it is counted
 * from. Shows nothing for a baby whose birth date is missing or still ahead.
 */
export function BabyAgeLine({ baby, today }: { baby: Baby; today: LocalDate }) {
  const { t, i18n } = useTranslation();
  if (baby.birthDate === undefined) return null;

  // A birth date is stored as the UTC midnight of its calendar date.
  const age = babyAgeOn(baby.birthDate.slice(0, 10), today);
  if (age === null) return null;

  const parts = [
    age.weeks > 0 ? t('today.age.weeks', { n: age.weeks }) : null,
    age.days > 0 || age.weeks === 0 ? t('today.age.days', { n: age.days }) : null,
  ].filter((part) => part !== null);
  const born = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(baby.birthDate));

  return (
    <div className="text-center">
      <p className="text-lg font-semibold text-tone-ink">
        {t('today.age.label', { age: parts.join(' ') })}
      </p>
      <p className="text-sm text-muted">{t('childProfile.list.born', { date: born })}</p>
    </div>
  );
}
