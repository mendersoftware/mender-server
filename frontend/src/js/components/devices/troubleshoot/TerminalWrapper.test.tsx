// Copyright 2020 Northern.tech AS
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
import { defaultState, render } from '@/testUtils';
import { defaultDeviceId, undefineds } from '@northern.tech/testing/mockData';
import { act } from '@testing-library/react';
import type { MockInstance } from 'vitest';
import { vi } from 'vitest';

import { TroubleshootContent as TroubleshootDialog } from './TerminalWrapper';

describe('TroubleshootDialog Component', () => {
  let socketSpyFactory: MockInstance<typeof WebSocket>;

  beforeEach(() => {
    socketSpyFactory = vi.spyOn(window, 'WebSocket');
    socketSpyFactory.mockImplementation(function () {
      return {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        close: () => {},
        send: () => {}
      } as unknown as WebSocket;
    });
  });

  afterEach(() => {
    socketSpyFactory.mockReset();
  });

  it('renders correctly', async () => {
    const { baseElement } = render(
      <TroubleshootDialog
        device={defaultState.devices.byId[defaultDeviceId]}
        onDownload={vi.fn()}
        setSocketClosed={vi.fn()}
        setUploadPath={vi.fn()}
        setFile={vi.fn()}
        setSnackbar={vi.fn()}
        setSocketInitialized={vi.fn()}
        socketInitialized
      />
    );
    expect(baseElement).toMatchSnapshot();
    expect(baseElement).toEqual(expect.not.stringMatching(undefineds));
    // this is needed to allow the xterm unmount & resize to settle, despite the general test teardown waits
    await act(async () => vi.runOnlyPendingTimers());
  });
});
