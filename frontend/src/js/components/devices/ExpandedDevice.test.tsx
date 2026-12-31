// Copyright 2019 Northern.tech AS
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
import { tabsClasses } from '@mui/material';

import { defaultState, render } from '@/testUtils';
import { EXTERNAL_PROVIDER } from '@northern.tech/store/constants';
import { defaultDeviceId, undefineds } from '@northern.tech/testing/mockData';
import { vi } from 'vitest';

import ExpandedDevice from './ExpandedDevice';

const preloadedState = {
  ...defaultState,
  app: {
    ...defaultState.app,
    features: {
      ...defaultState.app.features,
      hasDeviceConfig: true,
      hasDeviceConnect: true,
      hasMonitor: true,
      hasMultitenancy: true
    }
  },
  devices: {
    ...defaultState.devices,
    byId: {
      ...defaultState.devices.byId,
      [defaultDeviceId]: {
        ...defaultState.devices.byId[defaultDeviceId],
        check_in_time: '2019-01-01T09:25:00.000Z'
      }
    },
    groups: {
      ...defaultState.devices.groups,
      selectedGroup: 'testGroup'
    }
  },
  organization: {
    ...defaultState.organization,
    externalDeviceIntegrations: [{ ...EXTERNAL_PROVIDER['iot-hub'], id: 'test' }]
  },
  users: {
    ...defaultState.users,
    onboarding: {
      ...defaultState.onboarding,
      complete: false
    }
  }
};

const actionCallbacks = {
  onAddDevicesToGroup: vi.fn(),
  onAuthorizationChange: vi.fn(),
  onCreateDeployment: vi.fn(),
  onDeviceDismiss: vi.fn(),
  onRemoveDevicesFromGroup: vi.fn(),
  onSetTestDevice: vi.fn()
};

describe('ExpandedDevice Component', () => {
  it('renders correctly', async () => {
    const { baseElement } = render(<ExpandedDevice actionCallbacks={actionCallbacks} deviceId={defaultDeviceId} onClose={vi.fn()} setDetailsTab={vi.fn()} />, {
      preloadedState
    });
    const view = baseElement;
    expect(view).toMatchSnapshot();
    expect(view).toEqual(expect.not.stringMatching(undefineds));
  });
  it('keeps the detail tabs reachable on narrow viewports by making the tab strip scrollable', async () => {
    // ME-683: a standard (non-scrollable) tab strip clips overflowing tabs (e.g. Troubleshoot) on
    // mobile, where the drawer is width-constrained, leaving no way to reach them. The strip must be
    // horizontally scrollable so every tab stays reachable regardless of the drawer width.
    const { baseElement } = render(<ExpandedDevice actionCallbacks={actionCallbacks} deviceId={defaultDeviceId} onClose={vi.fn()} setDetailsTab={vi.fn()} />, {
      preloadedState
    });
    const scroller = baseElement.querySelector(`.${tabsClasses.scroller}`);
    expect(scroller).not.toBeNull();
    expect(scroller?.classList.contains(tabsClasses.scrollableX)).toBe(true);
  });
});
