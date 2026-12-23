import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test('saved tags can be tapped, scrolled and shown together in a Jam slot', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__houstonApiState = { apiPromise: Promise.resolve({
      listPresets: async () => ({ ok: true, presets: [{ tag: 'Ambient, Blues, Clean, Drive, Echo, Fuzz, Guitar, Heavy, Indie, Jazz, Metal, Rock' }] }),
      loadSongLibrary: async () => ({ ok: true, songs: [{ artist: 'Artist Choice' }] }),
      loadSetlistLibrary: async () => ({ ok: true, setlists: [{ tag: 'Stage Choice' }] }),
      listBanks: async () => ({ ok: true, banks: [{ tag: 'Bank Choice' }] }),
    }) };
  });
  await page.goto('/tests/browser/tag-choices.html');
  const dialog = page.getByRole('dialog', { name: 'Create Preset' });
  const choices = dialog.getByRole('group', { name: 'Saved Tag Choices' });
  await expect(choices.getByRole('button', { name: 'Artist Choice' })).toBeVisible();
  const dimensions = await choices.evaluate(el => ({ scroll: el.scrollWidth, width: el.clientWidth }));
  expect(dimensions.scroll).toBeGreaterThan(dimensions.width);
  await choices.getByRole('button', { name: 'Artist Choice' }).tap();
  await choices.getByRole('button', { name: 'Rock', exact: true }).scrollIntoViewIfNeeded();
  await choices.getByRole('button', { name: 'Rock', exact: true }).tap();
  await expect(dialog.getByRole('textbox', { name: 'Tag' })).toHaveValue('Artist Choice, Rock');
  await dialog.getByRole('textbox', { name: 'Tag' }).tap();
  await expect(page.locator('.osk-root--visible')).toBeVisible();
  await choices.getByRole('button', { name: 'Rock', exact: true }).tap();
  await expect(dialog.getByRole('textbox', { name: 'Tag' })).toHaveValue('Artist Choice');
  await choices.getByRole('button', { name: 'Rock', exact: true }).tap();
  await dialog.getByRole('button', { name: 'Create', exact: true }).tap();
  await expect(page.locator('[data-preset-slot-id="1"] [data-preset-slot-tag]')).toHaveText('Artist Choice, Rock');
});
