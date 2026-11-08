import type { TFunction } from 'i18next';

export function formatSize(sizeKb: number, t: TFunction, language: string): string {
  const number = (value: number, digits: number) =>
    new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value);
  if (sizeKb < 1024) return t('common.kb', { value: number(sizeKb, 0) });
  return t('common.mb', { value: number(sizeKb / 1024, sizeKb < 10 * 1024 ? 1 : 0) });
}
