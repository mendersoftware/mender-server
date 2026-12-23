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

import Progress from './InProgressDeployments';

const preloadedState = {
  ...defaultState,
  deployments: {
    ...defaultState.deployments,
    selectionState: {
      ...defaultState.deployments.selectionState,
      inprogress: { ...defaultState.deployments.selectionState.inprogress, selection: ['d1'] },
      pending: { ...defaultState.deployments.selectionState.pending, selection: ['d2'] }
    }
  }
};

describe('InProgressDeployments Component', () => {
  it('renders correctly', async () => {
    const { baseElement } = render(<Progress createClick={vi.fn()} openReport={vi.fn()} />, { preloadedState });
    const view = baseElement.firstChild?.firstChild;
    expect(view).toMatchSnapshot();
    expect(view).toEqual(expect.not.stringMatching(undefineds));
  });
});
