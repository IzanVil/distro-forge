import { useTranslation } from 'react-i18next';
import { ChoiceCards } from '../components/ChoiceCards';
import { DISPLAY_MANAGERS, ENVIRONMENTS, desktopPatch, type Environment } from '../desktops';
import { useBlueprint } from '../state';

function Sketch({ environment }: { environment: Environment }) {
  return (
    <span className={`sketch sketch-${environment}`} aria-hidden="true">
      <span className="sketch-bar" />
      <span className="sketch-window" />
      <span className="sketch-dock" />
    </span>
  );
}

export function Desktop() {
  const { t } = useTranslation();
  const { blueprint, set } = useBlueprint();
  const { environment, displayManager } = blueprint.desktop;
  const consoleOnly = environment === 'none';
  return (
    <div className="form">
      <ChoiceCards
        legend={t('desktop.environment')}
        path="desktop.environment"
        value={environment}
        columns={2}
        options={ENVIRONMENTS.map((value) => ({
          value,
          name: t(`desktop.environments.${value}.name`),
          description: t(`desktop.environments.${value}.description`),
          visual: <Sketch environment={value} />,
        }))}
        onChange={(value) => set(desktopPatch(blueprint, value))}
      />
      <ChoiceCards
        legend={t('desktop.manager')}
        path="desktop.displayManager"
        value={displayManager}
        columns={4}
        {...(consoleOnly ? { note: t('desktop.managerNone') } : {})}
        options={DISPLAY_MANAGERS.map((value) => ({
          value,
          name: t(`desktop.managers.${value}.name`),
          description: t(`desktop.managers.${value}.description`),
          disabled: consoleOnly && value !== 'none',
        }))}
        onChange={(value) => set({ desktop: { displayManager: value } })}
      />
    </div>
  );
}
