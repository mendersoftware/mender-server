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
import { defaultState, render } from '@/testUtils';
import { DEPLOYMENT_STATES, defaultStats, deploymentSubstates } from '@northern.tech/store/constants';
import { undefineds } from '@northern.tech/testing/mockData';
import { screen } from '@testing-library/react';
import { vi } from 'vitest';

import { SubstateProgressBar, getDisplayableSubstatePhases } from './SubstateProgressBar';

describe('SubstateProgressBar Component', () => {
  const deployment = defaultState.deployments.byId.d1;
  const onAbort = vi.fn();
  const onUpdateControlChange = vi.fn();

  it('renders correctly', async () => {
    const { baseElement } = render(<SubstateProgressBar deployment={deployment} onAbort={onAbort} onUpdateControlChange={onUpdateControlChange} />);
    const view = baseElement.firstChild;
    expect(view).toMatchSnapshot();
    expect(view).toEqual(expect.not.stringMatching(undefineds));
  });
  it('does not count aborted devices as failures', async () => {
    const abortedDeployment = {
      ...deployment,
      status: DEPLOYMENT_STATES.finished,
      statistics: { status: { ...defaultStats, aborted: 1, failure: 1, success: 1 } }
    };
    render(<SubstateProgressBar deployment={abortedDeployment} onAbort={onAbort} onUpdateControlChange={onUpdateControlChange} />);
    expect(screen.getByText(/with 1 failure$/)).toBeInTheDocument();
  });
  it('marks the phase before an active pause as paused', () => {
    const pausedDeployment = { ...deployment, statistics: { status: { ...defaultStats, [deploymentSubstates.pause_before_rebooting]: 2 } } };
    const phases = getDisplayableSubstatePhases({ deployment: pausedDeployment, totalDeviceCount: 10 });
    expect(phases.map(({ status }) => status)).toEqual(['inprogress', 'paused', undefined, undefined]);
  });
  it('does not double count short-circuited devices in the commit phase', () => {
    const shortCircuitedDeployment = {
      ...deployment,
      statistics: { status: { ...defaultStats, [deploymentSubstates.success]: 3, [deploymentSubstates.alreadyInstalled]: 2 } }
    };
    const phases = getDisplayableSubstatePhases({ deployment: shortCircuitedDeployment, totalDeviceCount: 10 });
    expect(phases.map(({ successes }) => successes)).toEqual([5, 5, 5, 5]);
  });
  it('keeps counting short-circuited devices in the commit phase while an earlier phase is paused', () => {
    const pausedDeployment = {
      ...deployment,
      statistics: { status: { ...defaultStats, [deploymentSubstates.pause_before_rebooting]: 8, [deploymentSubstates.alreadyInstalled]: 2 } }
    };
    const phases = getDisplayableSubstatePhases({ deployment: pausedDeployment, totalDeviceCount: 10 });
    expect(phases.map(({ successes }) => successes)).toEqual([10, 10, 2, 2]);
    expect(phases.map(({ status }) => status)).toEqual(['finished', 'paused', 'inprogress', 'inprogress']);
  });
  it('counts short-circuited devices in every phase while only some devices are paused', () => {
    const pausedDeployment = {
      ...deployment,
      statistics: {
        status: {
          ...defaultStats,
          [deploymentSubstates.alreadyInstalled]: 2,
          [deploymentSubstates.pause_before_installing]: 5,
          [deploymentSubstates.pending]: 3
        }
      }
    };
    const phases = getDisplayableSubstatePhases({ deployment: pausedDeployment, totalDeviceCount: 10 });
    expect(phases.map(({ successes }) => successes)).toEqual([7, 2, 2, 2]);
  });
});
