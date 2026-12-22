// Copyright 2025 Northern.tech AS
//
//    Licensed under the Apache License, Version 2.0 (the "License");
//    you may not use this file except in compliance with the License.
//    You may obtain a copy of the License at
//
//        http://www.apache.org/licenses/LICENSE-2.0
//
//    Unless required by applicable law or agreed to in writing, software
//    distributed under the License is distributed on an "AS IS" BASIS,
//    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//    See the License for the specific language governing permissions and
//    limitations under the License.
import type { Page } from '@playwright/test';
import * as fs from 'fs';
import md5 from 'md5';

import test, { expect } from '../../fixtures/fixtures';
import { isEnterpriseOrStaging } from '../../utils/commands';
import { expectedArtifactName, selectors, timeouts } from '../../utils/constants';
import { acceptPendingDevice, navigateTo } from '../../utils/utils';

const fileName = `${expectedArtifactName}.mender`;
const rootfs = 'rootfs-image.version';
const macPattern = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i;

// the filters open in a popover - wait for it to be fully shown (incl. the grow transition) to ensure the filters are actionable in slower CI browsers
const openFilters = async (page: Page) => {
  await page.getByRole('button', { name: /filters/i }).click();
  const filterPopover = page.locator('.MuiPopover-paper', { hasText: 'Device matching:' });
  await expect(filterPopover).toBeVisible();
  await expect(filterPopover).toHaveCSS('opacity', '1');
};

const openDeviceDetails = (page: Page) => page.locator(`css=${selectors.deviceListItem} div:last-child`).last().click();

test.describe('Devices', () => {
  test.beforeEach(async ({ page }) => {
    await navigateTo(page, 'devices');
  });

  test('can authorize a device', async ({ page }) => {
    // allow twice the device interaction time + roughly a regular test execution time
    test.setTimeout(4 * timeouts.sixtySeconds + timeouts.fifteenSeconds);
    await acceptPendingDevice(page, 'original');
    const element = await page.textContent(selectors.deviceListItem);
    expect(element.includes('original')).toBeTruthy();
    await openDeviceDetails(page);
    await page.getByText(/Device information for/i).waitFor();
    await expect(page.getByText('Authentication status')).toBeVisible();
  });

  test('can group a device', async ({ page, staticGroupName }) => {
    const groupList = await page.locator('.grouplist');
    const wasGrouped = await groupList.getByText(staticGroupName).isVisible();
    test.skip(wasGrouped, 'looks like the device was grouped already, continue with the remaining tests');
    await page.click(selectors.deviceListCheckbox);
    await page.getByRole('button', { name: 'device-actions' }).click();
    await page.getByRole('menuitem', { name: /add selected/i }).click();
    await page.getByPlaceholder(/type to create new/i).fill(staticGroupName);
    await page.click('.MuiDialogTitle-root');
    const groupCreation = await page.getByRole('button', { name: /create group/i });
    const groupExtension = await page.getByRole('button', { name: /add to group/i });
    await groupCreation.or(groupExtension).first().click();
    await groupList.getByText(staticGroupName).waitFor();
    await expect(groupList.getByText(staticGroupName)).toBeVisible();
    await groupList.getByText('All devices');
    await page.click(selectors.deviceListCheckbox);
    await groupList.getByText(staticGroupName).click();
    await expect(page.locator(`css=${selectors.deviceListItem} >> text=/original/`)).toBeVisible();
  });

  test('allows file transfer', async ({ environment, page }) => {
    test.skip(!isEnterpriseOrStaging(environment));
    await openDeviceDetails(page);
    await page.getByText(/troubleshooting/i).click();
    // the deviceconnect connection might not be established right away + polling interval is 10s on device details
    await page.waitForSelector(`text=/Session status/i`, { timeout: 3 * timeouts.tenSeconds });
    await page.locator('.dropzone input').setInputFiles(`fixtures/${fileName}`);
    await page.click(selectors.placeholderExample, { clickCount: 3 });
    await page.getByPlaceholder(/installed-by-single-file/i).fill(`/tmp/${fileName}`);
    await page.getByRole('button', { name: 'Upload' }).click();
    await page.getByText(/Upload successful/i).waitFor({ timeout: timeouts.fiveSeconds });
    await page.getByRole('tab', { name: /download/i }).click();
    await page.getByPlaceholder(/\/home\/mender/i).fill(`/tmp/${fileName}`);
    await expect(async () => {
      console.log('trying to download...');
      const downloadPromise = page.waitForEvent('download', { timeout: timeouts.default });
      await page.click('button:text("Download"):below(:text("file on the device"))');
      const download = await downloadPromise;
      const failure = await download.failure();
      if (failure) {
        throw new Error(`Download failed: ${failure}`);
      }
      const downloadTargetPath = await download.path();
      const newFile = fs.readFileSync(downloadTargetPath);
      const testFile = fs.readFileSync(`fixtures/${fileName}`);
      expect(md5(newFile)).toEqual(md5(testFile));
    }).toPass({
      intervals: [timeouts.oneSecond, timeouts.fiveSeconds, timeouts.tenSeconds],
      timeout: 2 * timeouts.fifteenSeconds
    });
  });

  test('can be found through the new search', async ({ page }) => {
    await page.waitForSelector(selectors.deviceListItem);
    await openDeviceDetails(page);
    const expandedDevice = page.locator('.expandedDevice');
    await expandedDevice.getByText(/device identity/i).waitFor();
    await expandedDevice.locator('.column-data').getByText(macPattern).first().click();
    await page.getByText(/copied to clipboard/i).waitFor();
    const mac = await page.evaluate(() => navigator.clipboard.readText());
    expect(mac).toMatch(macPattern);
    await page.click('[aria-label="close"]');
    await expect(expandedDevice).not.toBeVisible();

    await page.getByRole('button', { name: /find a device/i }).click();
    const searchDialog = page.getByRole('dialog');
    const searchField = searchDialog.getByPlaceholder(/starting with/i);
    await searchDialog.getByRole('combobox').click();
    await page.getByRole('option', { name: /^Any/ }).click();
    await expect(searchField).toHaveAttribute('placeholder', /by any identity attribute starting with/i);
    await searchField.fill('nonExistentDevicePrefix');
    await expect(searchDialog.getByText(/no matching devices found/i)).toBeVisible({ timeout: timeouts.tenSeconds });
    await searchField.fill(mac.slice(0, 8));
    const result = searchDialog.getByText(mac);
    await result.click();
    await expect(searchField).not.toBeVisible();
    await page.getByText(/device information/i).waitFor();
    await expect(expandedDevice).toContainText(mac);
  });

  test('can be filtered', async ({ demoDeviceSoftware, page }) => {
    test.setTimeout(2 * timeouts.fifteenSeconds);
    await openFilters(page);
    await page.getByLabel(/attribute/i).fill(rootfs);
    await page.keyboard.press('Enter');
    const nameInput = await page.getByLabel(/value/i);
    await nameInput.fill(demoDeviceSoftware);
    await page.waitForTimeout(timeouts.default);
    await nameInput.press('Enter');
    const filterChip = await page.getByRole('button', { name: `${rootfs} = ${demoDeviceSoftware}` });
    await filterChip.waitFor({ timeout: timeouts.fiveSeconds });
    await expect(filterChip).toBeVisible();
    const resetButton = await page.getByRole('button', { name: /clear filter/i });
    await expect(resetButton).toBeEnabled();
    await page.waitForSelector(selectors.deviceListItem);
  });

  test.fixme('can be filtered into non-existence by numerical comparison', async ({ environment, page }) => {
    test.skip(!isEnterpriseOrStaging(environment), 'not available in OS');
    test.setTimeout(timeouts.fifteenSeconds);
    await openFilters(page);
    await page.getByText(/professional/i).waitFor({ state: 'hidden' }); // assume once the plan indicator tag is gone, filters can be used without problems
    await page.getByLabel(/attribute/i).fill('mem_total_kB');
    await page.keyboard.press('Enter');
    await page.getByText(/equals/i).click();
    await page.waitForTimeout(timeouts.default);
    await page.getByRole('option', { name: '>', exact: true }).click();
    const nameInput = await page.getByLabel(/value/i);
    await nameInput.fill('1000000000');
    await page.waitForTimeout(timeouts.default);
    await nameInput.press('Enter');
    await page.getByText('No devices found').waitFor({ timeout: timeouts.fiveSeconds });
  });

  test('can be filtered into non-existence', async ({ environment, page }) => {
    test.skip(!isEnterpriseOrStaging(environment), 'not available in OS');
    test.setTimeout(2 * timeouts.fifteenSeconds);
    await openFilters(page);
    await page.getByLabel(/attribute/i).fill(rootfs);
    await page.keyboard.press('Enter');
    await page.getByText(/equals/i).click();
    await page.waitForTimeout(timeouts.default);
    await page.getByRole('option', { name: `doesn't exist`, exact: true }).click();
    await page.getByRole('button', { name: /Add/i }).waitFor();
    await page.getByRole('button', { name: /Add/i }).click();
    await expect(page.getByRole('button', { name: `${rootfs} doesn't exist` })).toBeVisible();
    await page.getByText('No devices found').waitFor({ timeout: timeouts.fiveSeconds });
    await expect(page.getByText('No devices found')).toBeVisible();
    await page.getByText(/clear filter/i).click();
    await page.waitForSelector(selectors.deviceListItem);
    const pagination = await page.getByText('1-1 of 1');
    await pagination.waitFor({ timeout: timeouts.default });
    await expect(pagination).toBeVisible();
  });
});
