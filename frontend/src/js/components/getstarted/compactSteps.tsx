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
import type { ReactNode } from 'react';

import { Button, Typography } from '@mui/material';

import type { MilestoneId } from './progress';
import { DEMO_RELEASE } from './progress';
import type { StepActionContext } from './stepActions';
import { InternalButton, stepLinks } from './stepActions';

// The short version of the "Get started" steps, for the floating panel: one action per step, right
// where the progress is shown.
interface CompactStep {
  // the explanation and the one thing to do next, while the step is the active one
  action: (context: StepActionContext) => ReactNode;
  id: MilestoneId;
  title: string;
}

export const compactSteps: CompactStep[] = [
  {
    id: 'connected',
    title: 'Start a virtual device',
    action: ({ canLaunch, launched, onLaunch, onOpenWindow }) =>
      launched ? (
        <>
          <Typography variant="body2">Booting - keep its window open.</Typography>
          <Button size="small" onClick={onOpenWindow}>
            Show device window
          </Button>
        </>
      ) : (
        <>
          <Typography variant="body2">A real Linux device, running in a new browser window.</Typography>
          <Button size="small" variant="contained" onClick={onLaunch} disabled={!canLaunch}>
            Start
          </Button>
        </>
      )
  },
  {
    id: 'accepted',
    title: 'Accept it',
    // accepting happens where it always does: in the device's details
    action: ({ deviceId }) => (
      <>
        <Typography variant="body2">New devices wait until you accept them - review the device and accept it in its details.</Typography>
        <InternalButton size="small" variant="contained" to={stepLinks.accept(deviceId)} disabled={!deviceId}>
          Accept
        </InternalButton>
      </>
    )
  },
  {
    id: 'deployed',
    title: 'Deploy software',
    action: ({ demoRelease, onDeploy, working }) => (
      <>
        <Typography variant="body2">
          Deploy <b>{demoRelease}</b> to it{demoRelease === DEMO_RELEASE ? '' : ' - a small demo application your account comes with'}.
        </Typography>
        <Button size="small" variant="contained" onClick={onDeploy} disabled={working}>
          Deploy
        </Button>
      </>
    )
  },
  {
    id: 'troubleshoot',
    title: 'Open a remote terminal',
    action: ({ deviceId, onOpenTerminal }) => (
      <>
        <Typography variant="body2">Open a terminal on the device and look at what the deployment installed.</Typography>
        <InternalButton size="small" variant="contained" to={stepLinks.terminal(deviceId)} onClick={onOpenTerminal}>
          Open terminal
        </InternalButton>
      </>
    )
  }
];

export const compactMilestoneIds = compactSteps.map(({ id }) => id);
