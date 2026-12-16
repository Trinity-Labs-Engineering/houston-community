import { expect, test } from '@playwright/test';

test('the add-pedal pill keeps even field spacing and follows the keyboard-safe viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/tests/browser/harness.html?pedal-dialog=1');

  const dialog = page.locator('[data-add-pedal-dialog="true"]');
  const input = page.getByLabel('Pedal Name');
  const keyboard = page.locator('.osk-root');

  await expect(dialog).toBeVisible();
  await expect(keyboard).not.toHaveClass(/osk-root--visible/);
  await expect(input).not.toBeFocused();
  await page.locator('body').click({ position: { x: 4, y: 4 } });
  await expect(dialog).toBeVisible();
  await input.click();
  await expect(keyboard).toHaveClass(/osk-root--visible/);

  await expect.poll(async () => page.evaluate(() => (
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--osk-safe-area'))
  ))).toBeGreaterThan(300);
  await expect.poll(async () => {
    const keyboardBox = await keyboard.boundingBox();
    return keyboardBox?.y ?? Number.POSITIVE_INFINITY;
  }).toBeLessThan(800);

  await expect.poll(async () => {
    const keyboardBox = await keyboard.boundingBox();
    const dialogBox = await dialog.boundingBox();
    if (!keyboardBox || !dialogBox) {
      return Number.POSITIVE_INFINITY;
    }
    return Math.abs(dialogBox.y + (dialogBox.height / 2) - (keyboardBox.y / 2));
  }).toBeLessThan(8);

  const keyboardBox = await keyboard.boundingBox();
  const keyboardVisibleDialogBox = await dialog.boundingBox();
  expect(keyboardBox).not.toBeNull();
  expect(keyboardVisibleDialogBox).not.toBeNull();
  expect(keyboardVisibleDialogBox!.height).toBeLessThan(500);
  expect(keyboardVisibleDialogBox!.width).toBeLessThan(1600);
  expect(keyboardVisibleDialogBox!.y + keyboardVisibleDialogBox!.height).toBeLessThan(keyboardBox!.y);

  const fieldGaps = await page.evaluate(() => {
    return ['Pedal Name', 'Category', 'Colour'].map((text) => {
      const label = Array.from(document.querySelectorAll('label')).find((candidate) => candidate.textContent?.trim() === text)!;
      const control = label.nextElementSibling!;
      return control.getBoundingClientRect().left - label.getBoundingClientRect().right;
    });
  });
  expect(Math.abs(fieldGaps[0] - fieldGaps[1])).toBeLessThan(1);
  expect(Math.abs(fieldGaps[1] - fieldGaps[2])).toBeLessThan(1);

  const requestedLayout = await page.evaluate(() => {
    const label = Array.from(document.querySelectorAll('label')).find((candidate) => candidate.textContent?.trim() === 'Pedal Name')!;
    const input = document.querySelector('#new-pedal-name')!;
    const preview = document.querySelector('[aria-label="Pedal preview"]')!;
    const categoryLabel = Array.from(document.querySelectorAll('label')).find((candidate) => candidate.textContent?.trim() === 'Category')!;
    const colourLabel = Array.from(document.querySelectorAll('label')).find((candidate) => candidate.textContent?.trim() === 'Colour')!;
    const labelBox = label.getBoundingClientRect();
    const inputBox = input.getBoundingClientRect();
    const previewBox = preview.getBoundingClientRect();
    const previewPedalBox = preview.firstElementChild!.getBoundingClientRect();
    const dialogBox = document.querySelector('[data-add-pedal-dialog="true"]')!.getBoundingClientRect();
    const dialogStyle = getComputedStyle(document.querySelector('[data-add-pedal-dialog="true"]')!);
    const inputStyle = getComputedStyle(input);
    const previewStyle = getComputedStyle(preview);
    const categoryStripBox = categoryLabel.nextElementSibling!.getBoundingClientRect();
    const colourStripBox = colourLabel.nextElementSibling!.getBoundingClientRect();
    const previewOffsets = [
      previewPedalBox.left - previewBox.left,
      previewBox.right - previewPedalBox.right,
      previewPedalBox.top - previewBox.top,
      previewBox.bottom - previewPedalBox.bottom,
    ];
    return {
      labelLeftOfInput: labelBox.right < inputBox.left,
      labelInputCentreDifference: Math.abs(
        labelBox.top + (labelBox.height / 2) - inputBox.top - (inputBox.height / 2),
      ),
      previewLeftOfInput: previewBox.right < inputBox.left,
      previewHeight: previewBox.height,
      previewPedalAspectRatio: previewPedalBox.width / previewPedalBox.height,
      surfaceIsOpaquePanel: dialogStyle.backgroundColor === 'rgb(21, 21, 21)' && dialogStyle.backgroundImage === 'none',
      surfaceHasNoBlur: dialogStyle.backdropFilter === 'none',
      labelsUseTitleCase: [label, categoryLabel, colourLabel]
        .every((candidate) => getComputedStyle(candidate).textTransform === 'none'),
      labelFontSizes: [label, categoryLabel, colourLabel]
        .map((candidate) => Number.parseFloat(getComputedStyle(candidate).fontSize)),
      previewMatchesInputSurface: previewStyle.backgroundColor === inputStyle.backgroundColor,
      previewOffsetDifference: Math.max(...previewOffsets) - Math.min(...previewOffsets),
      inputStripLeftDifference: Math.abs(inputBox.left - categoryStripBox.left),
      stripLeftDifference: Math.abs(categoryStripBox.left - colourStripBox.left),
      stripsAreStacked: categoryStripBox.bottom < colourStripBox.top,
      colourInsideDialog: colourStripBox.bottom <= dialogBox.bottom,
    };
  });
  expect(requestedLayout.labelLeftOfInput).toBe(true);
  expect(requestedLayout.labelInputCentreDifference).toBeLessThan(1);
  expect(requestedLayout.previewLeftOfInput).toBe(true);
  expect(requestedLayout.previewHeight).toBeGreaterThan(175);
  expect(requestedLayout.previewPedalAspectRatio).toBeCloseTo(1, 2);
  expect(requestedLayout.surfaceIsOpaquePanel).toBe(true);
  expect(requestedLayout.surfaceHasNoBlur).toBe(true);
  expect(requestedLayout.labelsUseTitleCase).toBe(true);
  expect(Math.min(...requestedLayout.labelFontSizes)).toBeGreaterThanOrEqual(19);
  expect(requestedLayout.previewMatchesInputSurface).toBe(true);
  expect(requestedLayout.previewOffsetDifference).toBeLessThan(1);
  expect(requestedLayout.inputStripLeftDifference).toBeLessThan(1);
  expect(requestedLayout.stripLeftDifference).toBeLessThan(1);
  expect(requestedLayout.stripsAreStacked).toBe(true);
  expect(requestedLayout.colourInsideDialog).toBe(true);

  await page.getByRole('button', { name: 'Distortion' }).click();
  await expect(page.getByRole('button', { name: 'Distortion' })).toHaveAttribute('aria-pressed', 'true');
  await expect(keyboard).toHaveClass(/osk-root--visible/);

  await page.getByRole('button', { name: 'Select pedal colour 2' }).click();
  await expect(page.getByRole('button', { name: 'Select pedal colour 2' })).toHaveAttribute('aria-pressed', 'true');
  await expect(keyboard).toHaveClass(/osk-root--visible/);

  await page.getByLabel('Pedal preview').click();
  await expect(keyboard).toHaveClass(/osk-root--visible/);

  const raisedDialogY = keyboardVisibleDialogBox!.y;
  await page.locator('body').click({ position: { x: 4, y: 4 } });
  await expect(keyboard).not.toHaveClass(/osk-root--visible/);
  await expect(dialog).toBeVisible();
  await expect.poll(async () => page.evaluate(() => (
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--osk-safe-area'))
  ))).toBe(0);
  await expect.poll(async () => {
    const box = await dialog.boundingBox();
    return box ? box.y + (box.height / 2) : 0;
  }).toBeCloseTo(540, 0);

  const centredDialogBox = await dialog.boundingBox();
  expect(centredDialogBox!.y).toBeGreaterThan(raisedDialogY + 80);

  await input.click();
  await expect(keyboard).toHaveClass(/osk-root--visible/);
  await page.getByRole('button', { name: 'HIDE' }).click();
  await expect(keyboard).not.toHaveClass(/osk-root--visible/);
  await expect(dialog).toBeVisible();

  await input.fill('Test Pedal');
  await expect(keyboard).toHaveClass(/osk-root--visible/);
  const previewName = page.getByLabel('Pedal preview').locator('[data-hardware-pedal-name]');
  await expect(previewName).toHaveText('Test Pedal');
  await expect(previewName).toHaveCSS('font-family', /Creato Display/);
  const preview = page.getByLabel('Pedal preview');
  await expect(preview.locator('[data-effect-symbol]')).toHaveAttribute('data-effect-symbol', 'dist');
  await expect(preview.getByRole('img')).toHaveAttribute('data-pedal-colour', '#F15025');
  await expect(preview.getByRole('img')).toHaveText('Test Pedal');
  await expect(previewName).toHaveCSS('color', 'rgb(0, 0, 0)');
  await page.getByRole('button', { name: 'Select pedal colour 10', exact: true }).click();
  await expect(previewName).toHaveCSS('color', 'rgb(255, 255, 255)');
  const addButtonBox = await page.getByRole('button', { name: 'Add', exact: true }).boundingBox();
  expect(addButtonBox).not.toBeNull();
  await page.touchscreen.tap(
    addButtonBox!.x + (addButtonBox!.width / 2),
    addButtonBox!.y + (addButtonBox!.height / 2),
  );
  await expect(dialog).toBeHidden();
  await expect(keyboard).not.toHaveClass(/osk-root--visible/);
});

test('the edit dialog uses the same presentation as the add dialog', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });

  const readPresentation = async (dialogSelector: string) => page.evaluate((selector) => {
    const dialog = document.querySelector(selector)!;
    const preview = document.querySelector('[aria-label="Pedal preview"]')!;
    const input = document.querySelector('input[id$="pedal-name"]')!;
    const labels = Array.from(document.querySelectorAll('label'))
      .filter((candidate) => ['Pedal Name', 'Category', 'Colour'].includes(candidate.textContent?.trim() ?? ''));
    const dialogStyle = getComputedStyle(dialog);
    const previewStyle = getComputedStyle(preview);
    const inputStyle = getComputedStyle(input);
    return {
      dialogBackground: dialogStyle.backgroundColor,
      dialogRadius: dialogStyle.borderRadius,
      dialogWidth: dialog.getBoundingClientRect().width,
      inputHeight: input.getBoundingClientRect().height,
      previewBackground: previewStyle.backgroundColor,
      previewPadding: [previewStyle.paddingTop, previewStyle.paddingRight, previewStyle.paddingBottom, previewStyle.paddingLeft],
      labelFontSizes: labels.map((label) => getComputedStyle(label).fontSize),
    };
  }, dialogSelector);

  await page.goto('/tests/browser/harness.html?pedal-dialog=1');
  const addPresentation = await readPresentation('[data-add-pedal-dialog="true"]');

  await page.goto('/tests/browser/harness.html?pedal-dialog=edit');
  const editDialog = page.locator('[data-pedalboard-dialog="customise"]');
  await expect(editDialog).toBeVisible();
  await expect(page.locator('.osk-root')).not.toHaveClass(/osk-root--visible/);
  await expect(page.getByLabel('Pedal Name')).not.toBeFocused();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  await expect(page.getByLabel('Pedal preview').locator('[data-hardware-pedal-name]')).toHaveText('Edit Pedal');

  const editPresentation = await readPresentation('[data-pedalboard-dialog="customise"]');
  expect(editPresentation).toEqual(addPresentation);
});

test('the colour strip stays visible above the keyboard in a shorter viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tests/browser/harness.html?pedal-dialog=1');

  const dialog = page.locator('[data-add-pedal-dialog="true"]');
  const keyboard = page.locator('.osk-root');
  const colourStrip = page.getByLabel('Real pedal colour options');

  await page.locator('body').click({ position: { x: 4, y: 4 } });
  await page.getByLabel('Pedal Name').click();
  await expect(keyboard).toHaveClass(/osk-root--visible/);
  await expect.poll(async () => {
    const keyboardBox = await keyboard.boundingBox();
    return keyboardBox?.y ?? Number.POSITIVE_INFINITY;
  }).toBeLessThan(400);

  await expect(colourStrip).toBeVisible();
  const dialogBox = await dialog.boundingBox();
  const colourStripBox = await colourStrip.boundingBox();
  const keyboardBox = await keyboard.boundingBox();
  expect(dialogBox).not.toBeNull();
  expect(colourStripBox).not.toBeNull();
  expect(keyboardBox).not.toBeNull();
  expect(dialogBox!.height).toBeLessThan(360);
  expect(colourStripBox!.y + colourStripBox!.height).toBeLessThanOrEqual(dialogBox!.y + dialogBox!.height);
  expect(dialogBox!.y + dialogBox!.height).toBeLessThan(keyboardBox!.y);
});
