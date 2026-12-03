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
import { renderToStaticMarkup } from 'react-dom/server';

import { defaultState, render } from '@/testUtils';
import { DEVICE_STATES } from '@northern.tech/store/constants';
import { adminUserCapabilities, defaultDeviceId, undefineds } from '@northern.tech/testing/mockData';
import { screen } from '@testing-library/react';
import { vi } from 'vitest';

import { defaultColumns } from './AuthSetList';
import AuthsetListItem, { getConfirmationMessage } from './AuthSetListItem';

describe('AuthsetListItem Component', () => {
  it('renders correctly', async () => {
    const authset = {
      id: '123',
      identity_data: { mac: '24:7d:30:90:21:a8' },
      pubkey: `-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEA4XP347xOgC0PnBgplast
GmsSDWZE2nMCAkV9wx2J09hzqlEWK8tOOIS99IpAR4TtwIQi2GssNyGBBNRNMfLi
8E2JLalm/X2jFdutf4QVIvLOs1vT0FqpYH+B3BnocYC5TfBXAwVUoW8HxK0MuxBo
UTixFC4o2Wu3fQs+mMiVnV/jcYAV1O0N4+lgszObX8Buq8l817HB3WzUw/XxOyxC
yahN4skp1D9JFHZB3i6lnfSJNJJvABe/lLf2jnjeFzbBgJOGxzolBa3+UyAWJRLB
JxsSxbbnXS3vAwODZEBQ1VSs43en1o5IT/Z/79UC6wAKg+Z4VnkdcK0b9EsW9VQU
oIfVXZjmm5CWPMiV5f9gG2t36j2wydpDryYqEAE+n8N76JzD/ZKlmHo+FJBJNsSx
Hcoq3VRgR5v53BTLFZLLBaqLIqnQAUwn/RcWlEbS3dEGQDvKglNjwmSVf6Myub5w
gnr0OSIDwEL31l+12DbAQ9+ANv6TLpWNfLpX0E6IStkZAgMBAAE=
-----END PUBLIC KEY-----
`,
      ts: '2020-09-21T12:42:34.571Z',
      status: 'accepted',
      tier: 'standard'
    };
    const device = {
      id: 'a7503dcc-afb6-4926-897e-3b1346d1600f',
      attributes: { device_type: [], artifact_name: '' },
      updated_ts: '2020-09-21T12:42:38.751Z',
      identity_data: { mac: '24:7d:30:90:21:a8', status: 'accepted' },
      status: 'accepted',
      created_ts: '2020-09-21T12:42:34.567Z',
      auth_sets: [authset],
      tier: 'standard'
    };

    const { baseElement } = render(
      <AuthsetListItem
        authset={authset}
        classes={{ accordion: 'accordion', divider: 'divider' }}
        columns={defaultColumns}
        isActive={true}
        isExpanded={true}
        onExpand={vi.fn}
        confirm={vi.fn}
        device={device}
        total={10}
        userCapabilities={adminUserCapabilities}
      />
    );
    const view = baseElement.firstChild.firstChild;
    expect(view).toMatchSnapshot();
    expect(view).toEqual(expect.not.stringMatching(undefineds));
  });
  it('shows proper confirmation messages depending on device auth status', async () => {
    expect(
      getConfirmationMessage(DEVICE_STATES.accepted, { status: DEVICE_STATES.accepted, auth_sets: [1, 2, 3] }, { status: DEVICE_STATES.accepted })
    ).toEqual(
      'The request will be accepted, and the device with this authentication set will be authorized by the server. The previously accepted authentication set will be rejected automatically. Do you want to continue?'
    );
    expect(getConfirmationMessage(DEVICE_STATES.accepted, { status: DEVICE_STATES.pending, auth_sets: [1] }, { status: DEVICE_STATES.pending })).toEqual(
      'The request will be accepted, and the device with this authentication set will be authorized by the server.'
    );
    expect(getConfirmationMessage(DEVICE_STATES.accepted, { status: DEVICE_STATES.accepted, auth_sets: [1] }, { status: DEVICE_STATES.rejected })).toEqual(
      'The request will be accepted, and the device with this authentication set will be authorized by the server. The previously accepted authentication set will be rejected automatically. Do you want to continue?'
    );
    expect(getConfirmationMessage(DEVICE_STATES.rejected, { status: DEVICE_STATES.accepted, auth_sets: [1] }, { status: DEVICE_STATES.accepted })).toEqual(
      'The device with this authentication set will be rejected, and blocked from communicating with the Mender server. Are you sure you want to continue?'
    );
    expect(
      renderToStaticMarkup(
        getConfirmationMessage(DEVICE_STATES.rejected, { status: DEVICE_STATES.accepted, auth_sets: [1] }, { status: DEVICE_STATES.pending })
      )
    ).toEqual(
      'This request will be rejected, and further requests from this authentication set will be blocked. Rejecting this request will <b>not</b> affect the device status as it is using a different authentication set. Do you want to continue?'
    );
    expect(getConfirmationMessage('dismiss', { status: DEVICE_STATES.accepted, auth_sets: [1] }, { status: DEVICE_STATES.preauth })).toEqual(
      'The device authentication set will be removed from the preauthorization list.'
    );
    expect(getConfirmationMessage('dismiss', { status: DEVICE_STATES.accepted, auth_sets: [1] }, { status: DEVICE_STATES.accepted })).toEqual(
      'The device will no longer be accepted using this public key, and this authentication set will be removed. If the device connects again with the same key, it will appear as a new pending request. Are you sure you want to continue?'
    );
    expect(getConfirmationMessage('dismiss', { status: DEVICE_STATES.pending, auth_sets: [1, 2] }, { status: DEVICE_STATES.pending })).toEqual(
      'The request will be dismissed, and removed from the list. If the device connects again with the same key, it will appear as a new pending request. Do you want to continue?'
    );
    expect(getConfirmationMessage('dismiss', { status: DEVICE_STATES.pending, auth_sets: [1, 2] }, { status: DEVICE_STATES.rejected })).toEqual(
      'The request will be dismissed, and removed from the list. If the device connects again with the same key, it will appear as a new pending request. Do you want to continue?'
    );
    expect(
      renderToStaticMarkup(getConfirmationMessage('dismiss', { status: DEVICE_STATES.accepted, auth_sets: [1, 2] }, { status: DEVICE_STATES.pending }))
    ).toEqual(
      'The request will be dismissed, and removed from the list. Dismissing this request will <b>not</b> affect the device status as it is using a different authentication set. Do you want to continue?'
    );
    expect(
      renderToStaticMarkup(getConfirmationMessage('dismiss', { status: DEVICE_STATES.accepted, auth_sets: [1, 2] }, { status: DEVICE_STATES.rejected }))
    ).toEqual(
      'The request will be dismissed, and removed from the list. Dismissing this request will <b>not</b> affect the device status as it is using a different authentication set. Do you want to continue?'
    );
  });
  it('only prevents accepting authsets of a tier that reached its limit', async () => {
    const preloadedState = {
      ...defaultState,
      devices: {
        ...defaultState.devices,
        limits: { standard: 2, micro: -1, system: 0 },
        byStatus: { ...defaultState.devices.byStatus, accepted: { deviceIds: [], counts: { standard: 2, micro: 30, system: 0, total: 32 } } }
      }
    };
    const renderItem = (authset, device) =>
      render(
        <AuthsetListItem
          authset={{ pubkey: '', ts: '2020-09-21T12:42:34.571Z', ...authset }}
          classes={{}}
          columns={defaultColumns}
          confirm={vi.fn}
          device={{ id: defaultDeviceId, auth_sets: [authset], ...device }}
          isExpanded={false}
          onExpand={vi.fn}
          total={1}
          userCapabilities={adminUserCapabilities}
        />,
        { preloadedState }
      );
    const pending = { status: DEVICE_STATES.pending };
    let view = renderItem({ id: '1', status: DEVICE_STATES.pending, tier: 'standard' }, { ...pending, tier: 'standard' });
    expect(screen.getByRole('button', { name: 'Accept' })).toBeDisabled();
    view.unmount();
    view = renderItem({ id: '2', status: DEVICE_STATES.pending, tier: 'micro' }, { ...pending, tier: 'micro' });
    expect(screen.getByRole('button', { name: 'Accept' })).not.toBeDisabled();
    view.unmount();
    // switching the key of an already accepted device does not add to the tier count
    renderItem({ id: '3', status: DEVICE_STATES.pending, tier: 'standard' }, { status: DEVICE_STATES.accepted, tier: 'standard' });
    expect(screen.getByRole('button', { name: 'Accept' })).not.toBeDisabled();
  });
});
