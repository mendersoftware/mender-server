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
import { useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router';

import { Button } from '@mui/material';

import { DEVICE_STATES } from '@northern.tech/store/constants';
import { useAppDispatch } from '@northern.tech/store/store';
import { extractErrorMessage } from '@northern.tech/utils/helpers';

import type { VirtualDeviceTenant } from '../../virtual-device/config';
import { getVirtualDeviceEnvironment } from '../../virtual-device/config';
import { browserSupportsVirtualDevices, launchVirtualDevice, openDeviceWindow } from './actions';
import type { Progress } from './progress';
import { DEMO_RELEASE, markTerminalOpened, uploadDemoSoftware } from './progress';
import { refreshGetStartedProgress } from './useGetStartedProgress';

// The actions of the "Get started" steps, shared by the page and the floating panel - each one leads
// into the regular flows of the UI (device details, deployment dialog, troubleshooting).

// the device details, opened on the tab a step is about
export const stepLinks = {
  accept: (deviceId?: string) => `/devices/${DEVICE_STATES.pending}?id=${deviceId}&open=true&tab=identity`,
  inventory: (deviceId?: string) => `/devices?id=${deviceId}&open=true&tab=inventory`,
  terminal: (deviceId?: string) => `/devices?id=${deviceId}&open=true&tab=troubleshoot`
};

interface InternalButtonProps {
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  size?: 'small' | 'medium';
  to: string;
  variant?: 'contained' | 'outlined';
}

export const InternalButton = ({ children, to, ...props }: InternalButtonProps) => (
  <Button component={RouterLink} to={to} state={{ internal: true }} variant="outlined" {...props}>
    {children}
  </Button>
);

export interface StepActionContext {
  // false until the tenant (token) a new device would join is known, or if the browser can't run virtual devices
  canLaunch: boolean;
  // the release to deploy (the tenant's default demo artifact if it has one)
  demoRelease: string;
  deviceId?: string;
  launched: boolean;
  onDeploy: () => void;
  onLaunch: () => void;
  onOpenTerminal: () => void;
  onOpenWindow: () => void;
  onUploadDemo: () => void;
  working: boolean;
}

interface StepActionsOptions {
  demoRelease: string;
  tenant: VirtualDeviceTenant;
  tenantReady: boolean;
}

export const useStepActions = ({ device, serverDevice }: Progress, { demoRelease, tenant, tenantReady }: StepActionsOptions) => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const deviceId = serverDevice?.id;

  const run = (task: () => Promise<unknown>) => {
    setWorking(true);
    setError('');
    task()
      .then(() => refreshGetStartedProgress())
      .catch(taskError => setError(extractErrorMessage(taskError, `${taskError}`)))
      .finally(() => setWorking(false));
  };

  // the regular upload: progress and notifications show as for any upload
  const uploadDemo = async () => {
    const environment = getVirtualDeviceEnvironment();
    if (environment) {
      await dispatch(uploadDemoSoftware({ assetsUrl: environment.assetsUrl })).unwrap();
    }
  };

  const context: StepActionContext = {
    canLaunch: tenantReady && browserSupportsVirtualDevices(),
    demoRelease,
    deviceId,
    launched: !!device,
    working,
    onLaunch: () => launchVirtualDevice(tenant),
    onOpenTerminal: () => deviceId && markTerminalOpened(deviceId),
    onOpenWindow: () => device && openDeviceWindow(device),
    onUploadDemo: () => run(uploadDemo),
    // add the onboarding's own demo software if that is what gets deployed (the tenant's default demo
    // artifact is already there), then continue in the regular, prefilled deployment dialog
    onDeploy: () =>
      run(async () => {
        if (demoRelease === DEMO_RELEASE) {
          await uploadDemo();
        }
        navigate(`/deployments?open=true&release=${encodeURIComponent(demoRelease)}&deviceId=${deviceId}`, { state: { internal: true } });
      })
  };
  return { context, error };
};
