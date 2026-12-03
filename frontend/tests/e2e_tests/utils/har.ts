// Copyright 2026 Northern.tech AS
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
import type { BrowserContext, TestInfo } from '@playwright/test';
import * as path from 'path';

import { testDirBase } from './constants';

// firefox makes the same api calls as chromium, so recording a single browser is enough
const isHarRecording = (context: BrowserContext) => !!process.env.RECORD_HAR && context.browser()?.browserType().name() === 'chromium';

// the setup & teardown projects have no testDir of their own and run from the base integration folder
const getSuite = ({ project }: TestInfo) => {
  const suite = path.basename(project.testDir);
  return suite === testDirBase ? 'session' : suite;
};

// Records the api traffic of a context to `har/<HAR_LABEL>/<suite>/<spec>-<testId>-r<retry>-<contextLabel>.har`, the
// api coverage report is derived from these files (see scripts/api-coverage.mjs).
// The file is only written once the context is closed, so contexts that stay open until the browser goes away are lost.
// Calls the tests make through `request` or `page.request` are not part of the recording - only what the UI requests.
export const recordHar = async (context: BrowserContext, testInfo: TestInfo, contextLabel: string) => {
  if (!isHarRecording(context)) {
    return;
  }
  const fileName = `${path.parse(testInfo.file).name}-${testInfo.testId}-r${testInfo.retry}-${contextLabel}.har`;
  const harPath = path.resolve(process.env.HAR_DIR ?? 'har', process.env.HAR_LABEL ?? 'local', getSuite(testInfo), fileName);
  // response bodies are embedded, as the observed api spec infers its schemas from them
  await context.tracing.startHar(harPath, { content: 'embed', mode: 'full', urlFilter: /\/api\// });
};
