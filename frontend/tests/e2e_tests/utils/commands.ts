// Copyright 2021 Northern.tech AS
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
import type { APIRequestContext, APIResponse, Browser, BrowserContext, BrowserContextOptions, Locator, Page, Request, Response } from '@playwright/test';
import { spawn } from 'child_process';
import * as fs from 'fs';
import { jwtDecode } from 'jwt-decode';
import { generate } from 'otplib';
import * as path from 'path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { fileURLToPath } from 'url';
import { v4 as uuid } from 'uuid';

import type { TestEnvironment } from '../fixtures/fixtures';
import { expect } from '../fixtures/fixtures';
import { emptyStorageState, selectors, storagePath, timeouts } from './constants';
import type { EmailClient } from './email';
import { poll } from './utils';
import { startServer } from './webhookListener';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const getPersistentLoginInfo = () => {
  let loginInfo;
  try {
    const content = fs.readFileSync('loginInfo.json', 'utf8');
    loginInfo = JSON.parse(content);
    return loginInfo;
  } catch {
    const uniqueId = process.env.STAGING_ID ?? uuid();
    loginInfo = { username: process.env.STAGING_USER ?? `bot-test+${uniqueId}@northern.tech`, password: process.env.STAGING_PASSWORD ?? uuid(), uniqueId };
  }
  process.env.STAGING_USER = loginInfo.username;
  process.env.STAGING_PASSWORD = loginInfo.password;
  fs.writeFileSync('loginInfo.json', JSON.stringify(loginInfo));
  return loginInfo;
};

export const getStorageState = location => {
  let storageState;
  try {
    const content = fs.readFileSync(location, 'utf8');
    storageState = JSON.parse(content);
    return storageState;
  } catch {
    const uniqueId = process.env.STAGING_ID ?? uuid();
    storageState = { username: process.env.STAGING_USER ?? `bot-test+${uniqueId}@northern.tech`, password: process.env.STAGING_PASSWORD ?? uuid(), uniqueId };
  }
  process.env.STAGING_USER = storageState.username;
  process.env.STAGING_PASSWORD = storageState.password;
  return storageState;
};

export const getTokenFromStorage = (baseUrl: string) => {
  const originUrl = baseUrl.endsWith('/') ? baseUrl.substring(0, baseUrl.length - 1) : baseUrl;
  const origin = getStorageState(storagePath).origins.find(({ origin }) => origin === originUrl);
  const textContent = origin?.localStorage.find(({ name }) => name === 'JWT').value;
  let sessionInfo = { token: '' };
  try {
    sessionInfo = JSON.parse(textContent);
  } catch {
    // most likely not logged in - nothing to do here
  }
  return sessionInfo.token;
};

export const prepareCookies = async (context: BrowserContext, domain: string, userId: string) => {
  await context.addCookies([
    { name: `${userId}-onboarded`, value: 'true', path: '/', domain },
    { name: 'cookieconsent_status', value: 'allow', path: '/', domain }
  ]);
  return context;
};

const retryableStatusCodes = [502, 503, 504];
const checkedMethods = ['GET', 'HEAD', 'OPTIONS'];
const maxRetries = 2;

// a worker only runs one test at a time, the serverErrorReport fixture resets this per test and attaches it to the report
let serverErrors: string[] = [];
export const resetServerErrors = () => {
  serverErrors = [];
  return serverErrors;
};

// only replay requests that are safe to send again and that route.fetch() can reproduce faithfully:
// - navigations, as route.fetch() follows redirects itself, which would hide them (and the resulting url change) from the browser
// - requests with a body
const isReplayable = (request: Request) => checkedMethods.includes(request.method()) && !request.isNavigationRequest();

const logServerError = (request: Request, response: Response | APIResponse) =>
  serverErrors.push(
    `${new Date().toISOString()} ${request.method()} ${request.url()} -> ${response.status()} (request id: ${response.headers()['x-men-requestid'] ?? 'n/a'})`
  );

export const watchServerErrors = async (context: BrowserContext, baseUrl: string) => {
  let isContextClosed = false;
  context.on('close', () => (isContextClosed = true));
  context.on('response', response => {
    const request = response.request();
    if (response.status() >= 500 && request.url().startsWith(baseUrl) && !isReplayable(request)) {
      logServerError(request, response);
    }
  });
  // requests that never received a response (connection resets, timeouts, ...) don't show up as responses at all
  context.on('requestfailed', request => {
    const errorText = request.failure()?.errorText ?? 'unknown error';
    serverErrors.push(`${new Date().toISOString()} ${request.method()} ${request.url()} -> failed: ${errorText}`);
  });
  await context.route(`${baseUrl}**`, async route => {
    const request = route.request();
    if (!isReplayable(request)) {
      return route.continue();
    }
    try {
      let response = await route.fetch();
      for (let attempt = 1; response.status() >= 500; attempt++) {
        logServerError(request, response);
        if (!retryableStatusCodes.includes(response.status()) || attempt > maxRetries) {
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
        response = await route.fetch();
      }
      await route.fulfill({ response });
    } catch (error) {
      // tests may close pages or contexts while a request is still in flight
      if (request.frame().page().isClosed()) {
        return;
      }
      throw error;
    }
  });
  return async () => {
    if (!isContextClosed) {
      await context.unrouteAll({ behavior: 'wait' });
    }
  };
};

const ensureFeedbackDisabled = async ({ baseUrl, page, token }: { baseUrl: string; page: Page; token: string }) => {
  const today = new Date();
  const response = await page.request.get(`${baseUrl}api/management/v1/useradm/settings/me`, { headers: { Authorization: `Bearer ${token}` } });
  const data = await response.json();
  await page.request.post(`${baseUrl}api/management/v1/useradm/settings/me`, {
    data: { ...data, feedbackCollectedAt: today.toISOString().split('T')[0] },
    headers: { Authorization: `Bearer ${token}` }
  });
  return page;
};

// the context fixture is error watched already - custom contexts need to be watched separately
export const prepareNewContext = async ({ baseUrl, browser, options }: { baseUrl: string; browser: Browser; options?: BrowserContextOptions }) => {
  const context = await browser.newContext(options);
  if (process.env.BASE_URL) {
    await watchServerErrors(context, baseUrl);
  }
  return context;
};

export const prepareNewPage = async ({
  baseUrl,
  browser,
  context: passedContext,
  password,
  request,
  username
}: {
  baseUrl: string;
  browser?: Browser;
  context?: BrowserContext;
  password: string;
  request: APIRequestContext;
  username: string;
}) => {
  let context = passedContext;
  if (!context) {
    context = await prepareNewContext({ baseUrl, browser, options: { storageState: { ...emptyStorageState } } });
  }
  let logInResult = { userId: '', token: '' };
  if (username && password) {
    logInResult = await login(username, password, baseUrl, request);
  }
  const domain = baseUrlToDomain(baseUrl);
  context = await prepareCookies(context, domain, logInResult.userId);
  await context.addInitScript(token => {
    window.localStorage.setItem('JWT', JSON.stringify({ token }));
    window.localStorage.setItem(`onboardingComplete`, 'true');
  }, logInResult.token);
  let page = await context.newPage();
  page = await ensureFeedbackDisabled({ baseUrl, page, token: logInResult.token });
  await page.goto(`${baseUrl}ui/`);
  return page;
};

// users that are created without a password receive a link to set one themselves - following it turns the invitation into an account that can log in
export const acceptUserInvitation = async ({
  baseUrl,
  emailClient,
  page,
  password,
  username
}: {
  baseUrl: string;
  emailClient: EmailClient;
  page: Page;
  password: string;
  username: string;
}) => {
  const linkPattern = new RegExp(`${baseUrl.replace(/\/$/, '')}/ui/password/[0-9a-f-]+`);
  const invitationLink = await poll({
    callback: async () => {
      const emails = await emailClient.getEmails({ to: username, unread: true });
      const [link] = emails.flatMap(({ body }) => body.match(linkPattern) ?? []);
      return link;
    },
    delay: timeouts.fiveSeconds,
    message: `timeout waiting for the invitation email to ${username}`
  });
  await page.goto(invitationLink);
  await page.getByLabel('Password *', { exact: true }).fill(password);
  await page.getByLabel('Confirm password *', { exact: true }).fill(password);
  await page.getByRole('button', { name: /save password/i }).click();
  await page.getByText(/your password has been updated/i).waitFor({ timeout: timeouts.default });
};

const updateConfigFileWithUrl = (fileName, serverUrl = 'https://docker.mender.io', token = '') => {
  const connectConfigFile = fs.readFileSync(`dockerClient/${fileName}.json`, 'utf8');
  const connectConfig = JSON.parse(connectConfigFile);
  connectConfig.ServerURL = serverUrl;
  if (token) {
    connectConfig.TenantToken = token;
  }
  fs.writeFileSync(`dockerClient/${fileName}-test.json`, JSON.stringify(connectConfig));
};

const deviceType = 'qemux86-64';
const artifactName = 'original';
const updateInterval = 5;
const attributes = {
  device_type: deviceType,
  client_version: 'mender-2.2.0',
  artifact_name: artifactName,
  kernel: 'test Linux version',
  mac_enp0: '12.34'
};
const clientArgs = [
  'run',
  ...Object.entries(attributes).map(([key, value]) => `--inventory-attribute="${key}:${value}"`),
  `--device-type=${deviceType}`,
  `--artifact-name=${artifactName}`,
  `--auth-interval=${updateInterval}`,
  `--inventory-interval=${updateInterval}`,
  `--update-interval=${updateInterval}`
];
export const startClient = async (baseUrl, token, count, extraArgs: string[] = []) => {
  const srippedBaseUrl = baseUrl.replace(/\/$/, '');
  const args = [...clientArgs, ...extraArgs, `--count=${count}`, `--server-url=${srippedBaseUrl}`];
  if (token) {
    args.push(`--tenant-token=${token}`);
  }
  console.log(`starting using: ./mender-stress-test-client ${args.join(' ')}`);
  const child = spawn('./mender-stress-test-client', args);
  child.on('error', err => console.error(`${err}`));
  child.on('message', err => console.error(`${err}`));
  child.on('spawn', err => console.error(`${err}`));
  // child.stdout.on('data', data => {
  //   console.log(`stdout mstc: ${data}`);
  // });
  child.stderr.on('data', data => {
    console.error(`stderr mstc: ${data}`);
  });
  child.on('close', code => {
    console.log(`child process exited with code ${code}`);
  });
  return child;
};

export const startDockerClient = async (baseUrl, token) => {
  const projectRoot = process.cwd();
  const srippedBaseUrl = baseUrl.replace(/\/$/, '');
  updateConfigFileWithUrl('mender', srippedBaseUrl, token);
  updateConfigFileWithUrl('mender-connect', srippedBaseUrl, token);
  // NB! to run the tests against a running local Mender backend, uncomment & adjust the following
  // const localNetwork = ['--network', 'menderintegration_mender'];
  const localNetwork = baseUrl.includes('docker.mender.io') ? ['--network', 'gui-tests_default'] : [];
  const args = [
    'run',
    '-d',
    '--name',
    'connect-client',
    ...localNetwork,
    '-v',
    `${projectRoot}/dockerClient/mender-test.json:/etc/mender/mender.conf`,
    '-v',
    `${projectRoot}/dockerClient/mender-connect-test.json:/etc/mender/mender-connect.conf`,
    'mendersoftware/mender-client-docker-addons:client-main'
  ];
  console.log(`starting with token: ${token}`);
  console.log(`starting using: docker ${args.join(' ')}`);
  const child = spawn('docker', args);
  child.on('error', err => console.error(`${err}`));
  child.on('message', err => console.error(`${err}`));
  child.on('spawn', err => console.error(`${err}`));
  // child.stdout.on('data', data => {
  //   console.log(`stdout docker: ${data}`);
  // });
  child.stderr.on('data', data => {
    console.error(`stderr docker: ${data}`);
  });
  child.on('close', code => {
    console.log(`child process exited with code ${code}`);
  });
  return Promise.resolve();
};

export const establishDeviceConnection = async ({ page, browserName }: { browserName: string; page: Page }) => {
  await page.getByText(/troubleshooting/i).click();
  // the deviceconnect connection might not be established right away + polling interval is 10s on device details
  await page.getByText(/Session status/i).waitFor({ timeout: 3 * timeouts.tenSeconds });
  const connectionButton = await page.getByRole('button', { name: /connect/i });
  await connectionButton.first().click();
  const cookies = await page.context().cookies();
  const hasJwtCookie = cookies.some(({ name }) => name === 'JWT');
  if (browserName === 'firefox' && !hasJwtCookie) {
    return 'firefox did not keep the cookie required to authorize the websocket connection';
  }
  await page.getByText('Connection with the device established').waitFor({ timeout: timeouts.tenSeconds });
};

export const triggerDockerClientUpdateCheck = async ({
  page,
  browserName
}: {
  browserName: string;
  page: Page;
}): Promise<{ loadingIndicator?: Locator; skipReason?: string }> => {
  const skipReason = await establishDeviceConnection({ browserName, page });
  if (skipReason) {
    return { skipReason };
  }
  const quickActionMenu = await page.getByText(/quick commands/i);
  await quickActionMenu.scrollIntoViewIfNeeded();
  await quickActionMenu.click();
  const updateLoadingIndicator = page.locator('li .miniLoaderContainer');
  await expect(updateLoadingIndicator).not.toBeVisible();
  await page.getByRole('menuitem', { name: 'Trigger update check' }).click();
  await expect(updateLoadingIndicator).toBeVisible();
  const snackbarVisible = await page.getByText('Request has been sent').isVisible();
  if (snackbarVisible) {
    await page.press('body', 'Escape');
  }
  return { loadingIndicator: updateLoadingIndicator };
};

export const stopDockerClient = (): Promise<void> =>
  new Promise(resolve => {
    console.log('stopping: docker');
    const child = spawn('docker stop connect-client', { shell: true });
    child.stderr.on('data', data => console.error(`stderr docker: ${data}`));
    child.on('close', code => {
      console.log(`child process exited with code ${code}`);
      resolve();
    });
    child.on('error', err => {
      console.error(`${err}`);
      resolve();
    });
  });

export const login = async (username: string, password: string, baseUrl: string, request: APIRequestContext) => {
  const response = await request.post(`${baseUrl}api/management/v1/useradm/auth/login`, {
    headers: { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` }
  });

  if (!response.ok()) {
    throw 'oh no';
  }

  const token = await response.text();
  const userId = jwtDecode(token).sub;
  return { token, userId };
};

export const isLoggedIn = async (page: Page, timeout: number = 0) => {
  const cookieConsentButton = await page.getByText(/decline/i);
  if (await cookieConsentButton?.isVisible()) {
    await cookieConsentButton.click();
    await page.keyboard.press('Escape');
  }
  return page.getByRole('link', { name: selectors.loggedInText }).waitFor({ timeout });
};

export const isEnterpriseOrStaging = environment => ['enterprise', 'staging'].includes(environment);

export const processLoginForm = async ({
  username,
  password,
  environment,
  page,
  stayLoggedIn = false
}: {
  environment: TestEnvironment;
  page: Page;
  password: string;
  stayLoggedIn?: boolean;
  username: string;
}) => {
  await page.getByRole('textbox', { name: /email/i }).fill(username);

  if (isEnterpriseOrStaging(environment)) {
    // enterprise supports two-step login, and the first screen does not have password field until submit clicked
    await page.waitForTimeout(timeouts.oneSecond);
    await page.getByRole('button', { name: /next/i }).click();
  }

  await page.getByRole('textbox', { name: /password/i }).fill(password);

  if (stayLoggedIn) {
    const checkbox = await page.getByLabel(/stay logged in/i);
    await checkbox.check();
  }

  await page.waitForTimeout(timeouts.oneSecond); // give extra time in case form value processing hasn't finished before
  await page.getByRole('button', { name: /next/i }).click();
};

export const tenantTokenRetrieval = async (baseUrl: string, page: Page) => {
  await page.goto(`${baseUrl}ui/settings/organization`);
  await page.getByText(/show more/i).click();
  await page.waitForFunction(() => !!document.querySelector('.tenant-token-text')?.textContent);
  return page.$eval('.tenant-token-text', el => el.textContent);
};

let previousSecret;
export const generateOtp = async (otpSecret?) => {
  let filesecret;
  try {
    filesecret = fs.readFileSync('secret.txt', 'utf8');
    console.log(filesecret);
  } catch {
    console.log('no secret.txt found - moving on...');
  }
  previousSecret = otpSecret ?? previousSecret ?? filesecret;
  const secret = previousSecret;
  if (!secret) {
    throw new Error('No secret has been provided.');
  }
  fs.writeFileSync('secret.txt', secret);
  console.log(`2fa secret: ${secret}`);
  return generate({ secret });
};

const protocol = 'https://';
export const baseUrlToDomain = (baseUrl: string) => baseUrl.substring(baseUrl.indexOf(protocol) + protocol.length, baseUrl.length - 1);

type ComparisonOptions = {
  threshold?: number;
  usePercentage?: boolean;
};
export const compareImages = (expectedPath, actualPath, options: ComparisonOptions = {}) => {
  const { threshold = 0.12, usePercentage = true } = options;
  if (!fs.existsSync(expectedPath)) {
    fs.copyFileSync(actualPath, expectedPath);
  }
  const img1 = PNG.sync.read(fs.readFileSync(actualPath));
  const img2 = PNG.sync.read(fs.readFileSync(expectedPath));
  const { width, height } = img1;
  const diff = new PNG({ width, height });
  const numDiffPixels = pixelmatch(img1.data, img2.data, diff.data, width, height, options);
  const diffPath = path.join(__dirname, '..', 'test-results', 'diffs');
  if (!fs.existsSync(diffPath)) {
    fs.mkdirSync(diffPath);
  }
  fs.writeFileSync(path.join(diffPath, `diff-${Date.now()}.png`), PNG.sync.write(diff));
  const pass = usePercentage ? (numDiffPixels / (width * height)) * 100 < threshold : numDiffPixels < threshold;
  return { pass, numDiffPixels };
};

export const tagRelease = async (releaseName: string, tag: string, baseUrl: string, token: string, request: APIRequestContext) => {
  const response = await request.put(`${baseUrl}api/management/v2/deployments/deployments/releases/${releaseName}/tags`, {
    data: [tag],
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!response.ok()) {
    console.error(`failed to tag release ${releaseName} got status:`, response.status());
    throw 'oh no';
  }
  return Promise.resolve();
};

export const startWebhookServer = startServer;

export const extractArtifactFromDevice = async (targetHost: string, outputPath: string): Promise<void> =>
  new Promise((resolve, reject) => {
    console.log(`Extracting artifact from QEMU at ${targetHost}:8822`);

    const child = spawn('mender-artifact', [
      'write',
      'rootfs-image',
      '--no-progress',
      '--ssh-args',
      '-o StrictHostKeyChecking=no',
      '--ssh-args',
      '-o UserKnownHostsFile=/dev/null',
      '--ssh-args',
      '-o ConnectTimeout=15',
      '--ssh-args',
      '-o ConnectionAttempts=3',
      '--ssh-args',
      '-p 8822',
      '--artifact-name',
      'snapshot-test',
      '--device-type',
      'qemux86-64',
      '--output-path',
      outputPath,
      '--file',
      `ssh://root@${targetHost}:8822`
    ]);

    child.stdout.on('data', data => console.log(`mender-artifact: ${data}`));
    child.stderr.on('data', data => console.error(`mender-artifact: ${data}`));

    child.on('error', err => reject(err));
    child.on('close', code => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`mender-artifact failed with code ${code}`));
      }
    });
  });

export const modifyArtifactChecksum = async (inputPath: string, outputPath: string): Promise<void> =>
  new Promise((resolve, reject) => {
    fs.copyFileSync(inputPath, outputPath);

    const child = spawn('mender-artifact', [
      'modify',
      '--provides',
      `rootfs-image.checksum:${Date.now()}-modified`,
      '--artifact-name',
      'snapshot-modified',
      outputPath
    ]);

    child.stdout.on('data', data => console.log(`mender-artifact modify stdout: ${data}`));
    child.stderr.on('data', data => console.error(`mender-artifact modify stderr: ${data}`));

    child.on('error', err => {
      console.error(`mender-artifact modify error: ${err}`);
      reject(err);
    });

    child.on('close', code => {
      if (code === 0) {
        console.log(`Artifact modification completed successfully`);
        resolve();
      } else {
        reject(new Error(`mender-artifact modify process exited with code ${code}`));
      }
    });
  });
