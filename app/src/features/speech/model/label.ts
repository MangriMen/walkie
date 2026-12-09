import { t } from '@/shared/i18n'

import type { ModelInfo } from '../api/modelStore'

/** Short label of a model's language: on the speech chip and in the glasses header. */
export const langLabel = (m: Pick<ModelInfo, 'lang'>) =>
  (m.lang === 'multi' ? t('auto') : m.lang).toUpperCase()
