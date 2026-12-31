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
import { defaultState, render } from '@/testUtils';
import { undefineds } from '@northern.tech/testing/mockData';
import { vi } from 'vitest';

import DeviceQuickActions from './DeviceQuickActions';

describe('DeviceQuickActions Component', () => {
  it('renders correctly', async () => {
    const { baseElement } = render(
      <DeviceQuickActions
        actionCallbacks={{
          onAddDevicesToGroup: vi.fn(),
          onAuthorizationChange: vi.fn(),
          onCreateDeployment: vi.fn(),
          onDeviceDismiss: vi.fn(),
          onRemoveDevicesFromGroup: vi.fn(),
          onSetTestDevice: vi.fn()
        }}
        selectedGroup=""
      />,
      {
        preloadedState: {
          ...defaultState,
          devices: {
            ...defaultState.devices,
            byId: {
              ...defaultState.devices.byId,
              d1: {
                id: 'd1',
                auth_sets: [],
                attributes: {
                  device_type: 'qemux86-128'
                },
                status: 'pending'
              }
            },
            deviceList: {
              ...defaultState.devices.deviceList,
              deviceIds: ['d1'],
              selection: [0]
            }
          }
        }
      }
    );
    const view = baseElement.firstChild?.firstChild;
    expect(view).toMatchSnapshot();
    expect(view).toEqual(expect.not.stringMatching(undefineds));
  });
});
