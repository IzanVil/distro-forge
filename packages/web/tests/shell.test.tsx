import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { i18n } from '../src/i18n';
import en from '../src/locales/en.json';
import { THEME_KEY } from '../src/theme';
import { stubFetch } from './helpers';

beforeEach(async () => {
  stubFetch();
  await i18n.changeLanguage('en');
  document.documentElement.removeAttribute('data-theme');
});

const heading = () => screen.getByRole('heading', { level: 1 }).textContent;

describe('wizard navigation', () => {
  it('walks forward and back through the steps and keeps the address in sync', async () => {
    render(<App />);
    expect(heading()).toBe(en.steps.base.title);

    fireEvent.click(
      screen.getByRole('button', {
        name: en.wizard.next.replace('{{step}}', en.steps.desktop.nav),
      }),
    );
    expect(heading()).toBe(en.steps.desktop.title);
    expect(window.location.hash).toBe('#/step/desktop');

    fireEvent.click(screen.getByRole('button', { name: en.wizard.back }));
    expect(heading()).toBe(en.steps.base.title);
  });

  it('opens any step from the step list and marks it as the current one', () => {
    render(<App />);
    const steps = screen.getByRole('navigation', { name: en.wizard.steps });
    fireEvent.click(within(steps).getByText(en.steps.system.nav));
    expect(heading()).toBe(en.steps.system.title);
    expect(
      within(steps).getByText(en.steps.system.nav).closest('a')?.getAttribute('aria-current'),
    ).toBe('step');
  });

  it('skips to the content of the page it is on instead of going to the first step', () => {
    window.location.hash = '#/builds';
    render(<App />);
    const skip = screen.getByRole('link', { name: en.shell.skip });
    expect(fireEvent.click(skip)).toBe(false);
    expect(window.location.hash).toBe('#/builds');
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('follows the address when it changes', () => {
    render(<App />);
    window.location.hash = '#/step/scripts';
    fireEvent(window, new HashChangeEvent('hashchange'));
    expect(heading()).toBe(en.steps.scripts.title);
  });

  it('has no back button on the first step and no next button on the last', () => {
    window.location.hash = '#/step/base';
    const { unmount } = render(<App />);
    expect(screen.queryByRole('button', { name: en.wizard.back })).toBeNull();
    unmount();
    window.location.hash = '#/step/review';
    render(<App />);
    expect(screen.queryByRole('button', { name: /^Next/ })).toBeNull();
  });
});

describe('theme', () => {
  it('applies and remembers an explicit choice, and follows the system otherwise', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: en.theme.dark }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    fireEvent.click(screen.getByRole('button', { name: en.theme.system }));
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(localStorage.getItem(THEME_KEY)).toBe('system');
  });
});
