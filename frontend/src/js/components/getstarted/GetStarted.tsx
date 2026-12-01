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

import { CheckCircle as CheckCircleIcon, OpenInNew as OpenInNewIcon } from '@mui/icons-material';
import { Alert, Button, Chip, Paper, Step, StepContent, StepLabel, Stepper, Typography } from '@mui/material';
import { makeStyles } from 'tss-react/mui';

import DocsLink from '@northern.tech/common-ui/DocsLink';
import PageTitle from '@northern.tech/common-ui/PageTitle';

import { browserSupportsVirtualDevices } from './actions';
import type { MilestoneId } from './progress';
import { countDone } from './progress';
import { useGetStartedSetup } from './setup';
import type { StepActionContext } from './stepActions';
import { InternalButton, stepLinks, useStepActions } from './stepActions';
import { useGetStartedProgress } from './useGetStartedProgress';

const useStyles = makeStyles()({
  readable: { maxWidth: 900 }
});

interface StepDefinition {
  content: (context: StepActionContext) => ReactNode;
  title: string;
}

const stepDefinitions: Record<MilestoneId, StepDefinition> = {
  launched: {
    title: 'Start a virtual device',
    content: ({ canLaunch, onLaunch }) => (
      <>
        <Typography variant="body2">
          A real Linux device running in a new browser window - no hardware or tools needed. It runs the same Mender Client you would install on your own
          devices and connects to this account by itself.
        </Typography>
        <div className="flexbox">
          <Button variant="contained" onClick={onLaunch} disabled={!canLaunch} endIcon={<OpenInNewIcon />} className="margin-top-x-small">
            Start virtual device
          </Button>
        </div>
      </>
    )
  },
  connected: {
    title: 'Wait for it to connect',
    content: () => (
      <Typography variant="body2">
        The device boots in a few seconds and then asks to join your account. Keep its window open - this step completes once Mender has received its
        authentication request.
      </Typography>
    )
  },
  accepted: {
    title: 'Accept the device',
    content: ({ deviceId }) => (
      <>
        <Typography variant="body2">
          New devices are pending until you accept them, so only devices you trust can connect. Review your device and accept it in its details.
        </Typography>
        <InternalButton to={stepLinks.accept(deviceId)}>Review & accept</InternalButton>
      </>
    )
  },
  inventory: {
    title: 'Explore its inventory',
    content: ({ deviceId }) => (
      <>
        <Typography variant="body2">
          Once accepted, the device reports what it is running: its operating system, network, installed software and more.
        </Typography>
        <InternalButton to={stepLinks.inventory(deviceId)}>View inventory</InternalButton>
      </>
    )
  },
  software: {
    title: 'Add software to deploy',
    // done right away for accounts that come with the demo artifact
    content: ({ onUploadDemo, working }) => (
      <>
        <Typography variant="body2">
          Software is deployed as Artifacts. Add a small demo Artifact that places a file on the device - or upload your own in the Software section.
        </Typography>
        <Button variant="outlined" onClick={onUploadDemo} disabled={working} className="margin-top-x-small">
          Add demo software
        </Button>
      </>
    )
  },
  deployed: {
    title: 'Deploy it',
    content: ({ demoRelease, onDeploy, working }) => (
      <>
        <Typography variant="body2">
          Create a deployment of <b>{demoRelease}</b> to your device and watch it being installed - in the deployment report as well as in the device window.
        </Typography>
        <Button variant="outlined" onClick={onDeploy} disabled={working} className="margin-top-x-small">
          Create deployment
        </Button>
      </>
    )
  },
  troubleshoot: {
    title: 'Open a remote terminal',
    content: ({ deviceId, onOpenTerminal }) => (
      <>
        <Typography variant="body2">
          Troubleshoot devices wherever they are: open a terminal on the device right from here, and look at what the deployment installed.
        </Typography>
        <InternalButton to={stepLinks.terminal(deviceId)} onClick={onOpenTerminal}>
          Open troubleshooting
        </InternalButton>
      </>
    )
  }
};

export const GetStarted = () => {
  const { classes } = useStyles();
  const { tenant, tenantReady } = useGetStartedSetup();
  const { demoRelease, error: progressError, progress } = useGetStartedProgress();
  const { context, error } = useStepActions(progress, { demoRelease, tenant, tenantReady });
  const { device, milestones } = progress;
  const activeStep = milestones.findIndex(({ done }) => !done);
  const done = countDone(progress);

  const steps = (
    <Paper className={`padding-medium ${classes.readable}`} variant="outlined">
      <div className="flexbox align-items-center gap-small margin-bottom-x-small">
        <Typography variant="h6">Your first device</Typography>
        <Chip size="small" color={done === milestones.length ? 'success' : 'default'} label={`${done} / ${milestones.length}`} />
      </div>
      <Typography variant="body2" color="text.secondary">
        Connect a device, deploy software to it and access it remotely.
      </Typography>
      {device && (
        <div className="flexbox gap-x-small margin-top-x-small">
          <Button size="small" onClick={context.onOpenWindow} endIcon={<OpenInNewIcon />}>
            Open device window ({device.id})
          </Button>
        </div>
      )}
      <Stepper activeStep={activeStep < 0 ? milestones.length : activeStep} orientation="vertical" className="margin-top-small">
        {milestones.map(({ done: isDone, id }) => {
          const { content, title } = stepDefinitions[id];
          return (
            <Step key={id} completed={isDone}>
              <StepLabel>{title}</StepLabel>
              <StepContent>{content(context)}</StepContent>
            </Step>
          );
        })}
      </Stepper>
      {error && (
        <Alert severity="error" className="margin-top-small">
          {error}
        </Alert>
      )}
      {activeStep < 0 && (
        <Alert severity="success" icon={<CheckCircleIcon />} className="margin-top-small">
          Done! Next, connect your own hardware - see <DocsLink path="get-started" title="our getting started guide" />.
        </Alert>
      )}
    </Paper>
  );

  return (
    <div className="margin-top-small">
      <PageTitle segments={['Get started']} />
      <Typography variant="h4" component="h1" gutterBottom>
        Get started
      </Typography>
      <Typography variant="body1" color="text.secondary" className={`margin-bottom-medium ${classes.readable}`}>
        Try Mender end to end with virtual devices that run right in your browser. Each step below is completed by doing it for real - the progress is what
        Mender sees from your devices.
      </Typography>
      {!browserSupportsVirtualDevices() && (
        <Alert severity="warning" className="margin-bottom-medium">
          This browser can&apos;t run virtual devices yet. Please use a current version of Chrome, Edge, Firefox or Safari.
        </Alert>
      )}
      {progressError && (
        <Alert severity="error" className="margin-bottom-medium">
          Could not check the progress: {progressError}
        </Alert>
      )}
      {steps}
    </div>
  );
};

export default GetStarted;
