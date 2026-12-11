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
import { defaultState, render } from '@/testUtils';
import { undefineds } from '@northern.tech/testing/mockData';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import Filters from './Filters';

describe('Filters Component', () => {
  it('renders correctly', async () => {
    const { baseElement } = render(<Filters attributes={[{ key: 'testkey', value: 'testvalue' }]} filters={[]} onFilterChange={() => {}} open={true} />);
    const view = baseElement.firstChild.firstChild;
    expect(view).toMatchSnapshot();
    expect(view).toEqual(expect.not.stringMatching(undefineds));
  });
  it.each([
    { isEnterprise: false, isHosted: false, plan: 'os', showsNotification: true },
    { isEnterprise: false, isHosted: true, plan: 'os', showsNotification: true },
    { isEnterprise: false, isHosted: true, plan: 'professional', showsNotification: true },
    { isEnterprise: true, isHosted: true, plan: 'enterprise', showsNotification: false }
  ])('points to the right plan for further filtering capabilities - %o', async ({ isEnterprise, isHosted, plan, showsNotification }) => {
    const preloadedState = {
      ...defaultState,
      app: { ...defaultState.app, features: { ...defaultState.app.features, isEnterprise, isHosted } },
      organization: { ...defaultState.organization, organization: { ...defaultState.organization.organization, plan } }
    };
    render(<Filters open={true} />, { preloadedState });
    expect(screen.queryByText('Professional')).not.toBeInTheDocument();
    if (showsNotification) {
      expect(screen.getByText('Enterprise')).toBeVisible();
    } else {
      expect(screen.queryByText('Enterprise')).not.toBeInTheDocument();
    }
  });
  it('distinguishes saved and pending filters and offers to undo or save the changes', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const groupFilter = { scope: 'system', key: 'group', operator: '$eq', value: 'things' };
    const pendingFilter = { scope: 'inventory', key: 'device_type', operator: '$eq', value: 'raspberrypi4' };
    const onGroupClick = vi.fn();
    const preloadedState = {
      ...defaultState,
      app: { ...defaultState.app, features: { ...defaultState.app.features, isEnterprise: true } },
      devices: {
        ...defaultState.devices,
        filters: [groupFilter, pendingFilter],
        groups: { ...defaultState.devices.groups, selectedGroup: 'testGroupDynamic' }
      }
    };
    const { store } = render(<Filters onGroupClick={onGroupClick} open={true} />, { preloadedState });
    expect(screen.getByText(/group = things/).closest('.MuiChip-root')).toHaveClass('MuiChip-colorDefault');
    expect(screen.getByText(/device_type = raspberrypi4/).closest('.MuiChip-root')).toHaveClass('MuiChip-colorPrimary');
    await user.click(screen.getByRole('button', { name: /save filter/i }));
    await user.click(screen.getByRole('menuitem', { name: /save changes/i }));
    expect(onGroupClick).toHaveBeenLastCalledWith({ asNewGroup: false });
    await user.click(screen.getByRole('button', { name: /save filter/i }));
    await user.click(screen.getByRole('menuitem', { name: /save as new group/i }));
    expect(onGroupClick).toHaveBeenLastCalledWith({ asNewGroup: true });
    await user.click(screen.getByRole('button', { name: /undo changes/i }));
    expect(store.getState().devices.filters).toEqual([groupFilter]);
    expect(screen.queryByRole('button', { name: /undo changes/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save filter/i })).not.toBeInTheDocument();
  });
});
