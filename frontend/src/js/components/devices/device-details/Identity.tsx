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
import type { ReactNode } from 'react';

import { Chip, Typography } from '@mui/material';

import { mdiFlaskOutline as TestIcon } from '@mdi/js';
import { ContentSection } from '@northern.tech/common-ui/ContentSection';
import DeviceNameInput from '@northern.tech/common-ui/DeviceNameInput';
import MaterialDesignIcon from '@northern.tech/common-ui/MaterialDesignIcon';
import Time from '@northern.tech/common-ui/Time';
import { TwoColumnData } from '@northern.tech/common-ui/TwoColumnData';
import { MenderTooltipClickable } from '@northern.tech/common-ui/helptips/MenderTooltip';
import { DEVICE_STATES } from '@northern.tech/store/constants';

import { TestDeviceLimit, useTestDeviceLimit } from '../widgets/TestDeviceLimit';
import AuthStatus from './AuthStatus';
import DeviceTags from './DeviceTags';
import type { DeviceTabProps } from './types';

const TestDeviceTooltip = () => {
  const { limit, unlimited } = useTestDeviceLimit();
  return (
    <div style={{ maxWidth: 350 }}>
      <TestDeviceLimit />
      <Typography className="margin-top-small">
        Enable {!unlimited && limit > 0 ? `up to ${limit} ` : ''}test devices to bypass rate limits and check in more frequently. Set or remove the ‘test
        device’ status from the <b>Device actions</b> menu.
      </Typography>
    </div>
  );
};

type DeviceIdentityProps = Pick<DeviceTabProps, 'device' | 'setSnackbar'>;

export const DeviceIdentity = ({ device, setSnackbar }: DeviceIdentityProps) => {
  const { created_ts, tier, id, identity_data = {}, status = DEVICE_STATES.accepted, flags = {} } = device;
  const isTestDevice = !!flags.test_device;
  const { mac, status: _status, ...remainingIdentity } = identity_data as Record<string, string>;

  const content: Record<string, ReactNode> = {
    ID: id || '-',
    ...(mac ? { mac } : {}),
    ...(tier ? { tier } : {}),
    ...remainingIdentity
  };

  if (created_ts) {
    const createdTime = <Time value={created_ts} />;
    content[status === DEVICE_STATES.preauth ? 'Date added' : 'First request'] = createdTime;
  }

  return (
    <ContentSection
      title="Device identity"
      postTitle={
        isTestDevice ? (
          <MenderTooltipClickable title={<TestDeviceTooltip />} arrow>
            <Chip clickable label="Test device" size="small" icon={<MaterialDesignIcon path={TestIcon} />} />
          </MenderTooltipClickable>
        ) : null
      }
    >
      <TwoColumnData data={{ Name: <DeviceNameInput device={device} isHovered />, ...content }} setSnackbar={setSnackbar} />
    </ContentSection>
  );
};

export default DeviceIdentity;

type IdentityTabProps = Pick<DeviceTabProps, 'device' | 'onDecommissionDevice' | 'setSnackbar' | 'userCapabilities'>;

export const IdentityTab = ({ device, setSnackbar, userCapabilities, onDecommissionDevice }: IdentityTabProps) => (
  <>
    <DeviceIdentity device={device} setSnackbar={setSnackbar} />
    <AuthStatus device={device} decommission={onDecommissionDevice} />
    <DeviceTags device={device} setSnackbar={setSnackbar} userCapabilities={userCapabilities} />
  </>
);
