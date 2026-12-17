import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Page, test } from '@playwright/test';
import en from '../src/locales/en.json' with { type: 'json' };
import es from '../src/locales/es.json' with { type: 'json' };
import { routeHref, STEPS, type StepId } from '../src/route';
import { mockApi } from '../tests/mock-api';

const SITE_DIR = process.env.DISTRO_FORGE_SITE_DIR;

type Locale = typeof en;

interface StepSnapshot {
  id: StepId;
  route: string;
  nav: string;
  title: string;
  html: string;
}

test.use({ video: 'off' });
test.skip(SITE_DIR === undefined || SITE_DIR === '', 'DISTRO_FORGE_SITE_DIR is not set');

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(
    () => document.querySelector('.preview')?.getAttribute('data-status') !== 'loading',
  );
  await page.waitForTimeout(300);
}

async function snapshot(page: Page, t: Locale, id: StepId): Promise<StepSnapshot> {
  await settle(page);
  const html = await page.evaluate(() => {
    const source = document.querySelector('.app');
    if (source === null) throw new Error('The app root .app is missing');
    const copy = source.cloneNode(true) as Element;
    const from = [source, ...source.querySelectorAll('*')];
    const to = [copy, ...copy.querySelectorAll('*')];
    from.forEach((element, index) => {
      const target = to[index];
      if (target === undefined) return;
      if (element instanceof HTMLInputElement) {
        if (element.type === 'checkbox' || element.type === 'radio') {
          if (element.checked) target.setAttribute('checked', '');
          else target.removeAttribute('checked');
        } else {
          target.setAttribute('value', element.value);
        }
      } else if (element instanceof HTMLTextAreaElement) {
        target.textContent = element.value;
      } else if (element instanceof HTMLOptionElement) {
        if (element.selected) target.setAttribute('selected', '');
        else target.removeAttribute('selected');
      }
    });
    copy.querySelector('.skip-link')?.remove();
    return copy.outerHTML;
  });
  return {
    id,
    route: routeHref({ name: 'step', step: id }),
    nav: t.steps[id].nav,
    title: t.steps[id].title,
    html,
  };
}

async function appStyles(page: Page): Promise<string> {
  return page.evaluate(() => {
    const width = /\((?:min|max)-width\b/;
    const host = (selector: string) =>
      selector
        .replace(/:root(\[[^\]]*\])/g, ':host($1)')
        .replace(/:root\b/g, ':host')
        .replace(/(^|,\s*)(?:html|body)(?=\s*(?:,|$))/g, '$1:host');
    const units = (text: string) => text.replace(/(\d+(?:\.\d+)?)vh\b/g, '$1cqh');
    const walk = (rules: CSSRuleList): string[] =>
      [...rules].flatMap((rule) => {
        if (rule instanceof CSSFontFaceRule) return [];
        if (rule instanceof CSSStyleRule)
          return [units(`${host(rule.selectorText)} { ${rule.style.cssText} }`)];
        if (rule instanceof CSSMediaRule) {
          const inner = walk(rule.cssRules).join('\n');
          const at = width.test(rule.conditionText) ? '@container' : '@media';
          return [`${at} ${rule.conditionText} {\n${inner}\n}`];
        }
        return [units(rule.cssText)];
      });
    return [...document.styleSheets].flatMap((sheet) => walk(sheet.cssRules)).join('\n');
  });
}

async function next(page: Page, t: Locale, step: StepId): Promise<void> {
  await page
    .getByRole('button', { name: t.wizard.next.replace('{{step}}', t.steps[step].nav) })
    .click();
  await page.getByRole('heading', { level: 1, name: t.steps[step].title }).waitFor();
}

async function addPackage(page: Page, t: Locale, name: string): Promise<void> {
  await page.getByRole('combobox', { name: t.packages.add.search }).fill(name);
  await page.getByRole('option', { name: new RegExp(`^${name}\\s`) }).click();
}

async function capture(page: Page, language: 'en' | 'es', t: Locale): Promise<void> {
  const dir = SITE_DIR ?? '';
  await page.addInitScript((value) => {
    if (localStorage.getItem('distro-forge.language') === null)
      localStorage.setItem('distro-forge.language', value);
  }, language);
  await mockApi(page);

  await page.goto('/#/doctor');
  await page.getByText(t.doctor.allOk).waitFor();
  await page.getByRole('button', { name: t.doctor.continue }).click();
  await page.getByRole('heading', { level: 1, name: t.steps.base.title }).waitFor();

  const steps: StepSnapshot[] = [];
  for (const id of STEPS) {
    if (id !== 'base') await next(page, t, id);
    if (id === 'base') await page.getByLabel(t.base.name.label).fill('Forge Lab');
    if (id === 'packages') {
      await addPackage(page, t, 'htop');
      await addPackage(page, t, 'git');
    }
    if (id === 'system') await page.getByLabel(t.system.hostname.label).fill('forge-lab');
    if (id === 'scripts') {
      await page.getByRole('button', { name: t.scripts.add }).click();
      await page.getByLabel(t.scripts.name.label, { exact: true }).fill('welcome');
      await page
        .getByLabel(t.scripts.content.label, { exact: true })
        .fill('echo "Welcome to Forge Lab" > /etc/motd');
    }
    steps.push(await snapshot(page, t, id));
  }

  mkdirSync(join(dir, 'snapshots'), { recursive: true });
  writeFileSync(
    join(dir, 'snapshots', `${language}.json`),
    `${JSON.stringify({ locale: language, steps }, null, 2)}\n`,
  );
  writeFileSync(join(dir, 'app.css'), `${await appStyles(page)}\n`);
}

test('wizard snapshots in English', async ({ page }) => {
  await capture(page, 'en', en);
});

test('wizard snapshots in Spanish', async ({ page }) => {
  await capture(page, 'es', es);
});
