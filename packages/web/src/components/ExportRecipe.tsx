import { useTranslation } from 'react-i18next';
import { saveRecipe } from '../recipe-files';
import { useBlueprint } from '../state';

export function ExportRecipe() {
  const { t } = useTranslation();
  const { blueprint } = useBlueprint();
  return (
    <div className="launch-export">
      <button type="button" className="button button-quiet" onClick={() => saveRecipe(blueprint)}>
        {t('review.export.button')}
      </button>
      <p className="field-hint">{t('review.export.note')}</p>
    </div>
  );
}
