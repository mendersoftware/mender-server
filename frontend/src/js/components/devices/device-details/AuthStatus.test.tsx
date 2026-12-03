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
import { adminUserCapabilities, defaultDeviceId, undefineds } from '@northern.tech/testing/mockData';

import AuthStatus from './AuthStatus';

describe('AuthStatus Component', () => {
  it('renders correctly', async () => {
    const { baseElement } = render(
      <AuthStatus
        device={{
          ...defaultState.devices.byId[defaultDeviceId],

          auth_sets: [
            ...defaultState.devices.byId[defaultDeviceId].auth_sets,
            {
              ...defaultState.devices.byId[defaultDeviceId].auth_sets[0],
              id: `auth2`,
              status: 'pending'
            }
          ]
        }}
        userCapabilities={adminUserCapabilities}
      />
    );
    const view = baseElement.firstChild.firstChild;
    expect(view).toMatchSnapshot();
    expect(view).toEqual(expect.not.stringMatching(undefineds));
  });
});
