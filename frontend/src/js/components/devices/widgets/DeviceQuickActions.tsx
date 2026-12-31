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
import { useEffect, useRef, useState } from 'react';

import {
  AddCircle as AddCircleIcon,
  CheckCircle as CheckCircleIcon,
  Delete as DeleteIcon,
  HeightOutlined as HeightOutlinedIcon,
  HighlightOffOutlined as HighlightOffOutlinedIcon,
  RemoveCircleOutlined as RemoveCircleOutlineIcon,
  SyncOutlined as SyncOutlinedIcon
} from '@mui/icons-material';

import { mdiFlaskOutline as TestIcon } from '@mdi/js';
import { mdiFlaskOffOutline as TestOffIcon } from '@mdi/js';
import { ConfirmModal } from '@northern.tech/common-ui/ConfirmModal';
import MaterialDesignIcon from '@northern.tech/common-ui/MaterialDesignIcon';
import { BaseQuickActions, type QuickAction } from '@northern.tech/common-ui/QuickActions';
import { DEVICE_STATES, TIMEOUTS, UNGROUPED_GROUP, onboardingSteps } from '@northern.tech/store/constants';
import type { Device } from '@northern.tech/store/devicesSlice';
import { advanceOnboarding } from '@northern.tech/store/onboardingSlice/thunks';
import {
  getDeviceById,
  getDeviceListState,
  getFeatures,
  getMappedDevicesList,
  getOnboardingState,
  getTenantCapabilities,
  getUserCapabilities
} from '@northern.tech/store/selectors';
import { useAppDispatch, useAppSelector } from '@northern.tech/store/store';
import { toggle } from '@northern.tech/utils/helpers';
import pluralize from 'pluralize';

import { getOnboardingComponentFor } from '../../../utils/onboardingManager';
import { useTestDeviceLimit } from './TestDeviceLimit';

const defaultActions: Record<string, QuickAction> = {
  accept: {
    icon: <CheckCircleIcon className="green" />,
    key: 'accept',
    title: pluralized => `Accept ${pluralized}`,
    action: ({ onAuthorizationChange, selection }) => onAuthorizationChange(selection, DEVICE_STATES.accepted),
    checkRelevance: ({ device, userCapabilities: { canWriteDevices } }) =>
      canWriteDevices && [DEVICE_STATES.pending, DEVICE_STATES.rejected].includes(device.status)
  },
  dismiss: {
    icon: <RemoveCircleOutlineIcon />,
    key: 'dismiss',
    title: pluralized => `Dismiss ${pluralized}`,
    action: ({ onDeviceDismiss, selection }) => onDeviceDismiss(selection),
    checkRelevance: ({ device, userCapabilities: { canWriteDevices } }) =>
      canWriteDevices && [DEVICE_STATES.accepted, DEVICE_STATES.pending, DEVICE_STATES.preauth, DEVICE_STATES.rejected, 'noauth'].includes(device.status),
    needsConfirmation: true
  },
  reject: {
    icon: <HighlightOffOutlinedIcon className="red" />,
    key: 'reject',
    title: pluralized => `Reject ${pluralized}`,
    action: ({ onAuthorizationChange, selection }) => onAuthorizationChange(selection, DEVICE_STATES.rejected),
    checkRelevance: ({ device, userCapabilities: { canWriteDevices } }) =>
      canWriteDevices && [DEVICE_STATES.accepted, DEVICE_STATES.pending].includes(device.status),
    needsConfirmation: true
  },
  addToGroup: {
    icon: <AddCircleIcon className="green" />,
    key: 'group-add',
    title: pluralized => `Add selected ${pluralized} to a group`,
    action: ({ onAddDevicesToGroup, selection }) => onAddDevicesToGroup(selection),
    checkRelevance: ({ selectedGroup, userCapabilities: { canWriteDevices } }) => canWriteDevices && !selectedGroup
  },
  setTestDevice: {
    icon: <MaterialDesignIcon path={TestIcon} fontSize="small" />,
    key: 'set-test-device',
    title: () => 'Set as test device',
    action: ({ onSetTestDevice, selection }) => onSetTestDevice(selection, true),
    checkRelevance: ({ device, features: { hasMultitenancy }, selectedCount, isAtTestDeviceLimit, userCapabilities: { canWriteDevices } }) =>
      hasMultitenancy &&
      selectedCount === 1 &&
      canWriteDevices &&
      device.status === DEVICE_STATES.accepted &&
      !device?.flags?.test_device &&
      !isAtTestDeviceLimit
  },
  removeTestDevice: {
    icon: <MaterialDesignIcon path={TestOffIcon} fontSize="small" />,
    key: 'remove-test-device',
    title: () => 'Remove as test device',
    action: ({ onSetTestDevice, selection }) => onSetTestDevice(selection, false),
    checkRelevance: ({ device, features: { hasMultitenancy }, selectedCount, userCapabilities: { canWriteDevices } }) =>
      hasMultitenancy && selectedCount === 1 && canWriteDevices && device.status === DEVICE_STATES.accepted && !!device?.flags?.test_device
  },
  moveToGroup: {
    icon: <HeightOutlinedIcon className="rotated ninety" />,
    key: 'group-change',
    title: pluralized => `Move selected ${pluralized} to another group`,
    action: ({ onAddDevicesToGroup, selection }) => onAddDevicesToGroup(selection),
    checkRelevance: ({ selectedGroup, userCapabilities: { canWriteDevices } }) => canWriteDevices && !!selectedGroup
  },
  removeFromGroup: {
    icon: <DeleteIcon fontSize="small" />,
    key: 'group-remove',
    title: pluralized => `Remove selected ${pluralized} from this group`,
    action: ({ onRemoveDevicesFromGroup, selection }) => onRemoveDevicesFromGroup(selection),
    checkRelevance: ({ selectedGroup, userCapabilities: { canWriteDevices } }) => canWriteDevices && selectedGroup && selectedGroup !== UNGROUPED_GROUP.id
  },
  createDeployment: {
    icon: <SyncOutlinedIcon />,
    key: 'create-deployment',
    title: (pluralized, count) => `Create deployment for ${pluralize('this', count)} ${pluralized}`,
    action: ({ onCreateDeployment, selection }) => onCreateDeployment(selection),
    checkRelevance: ({ device, userCapabilities: { canDeploy, canReadReleases } }) =>
      canDeploy && canReadReleases && device && device.status === DEVICE_STATES.accepted && device.attributes?.device_type?.length
  }
};

type ConfirmAction = {
  description: (pluralized: string, selectedDevices: number[]) => string;
  header: (pluralized: string) => string;
};

const confirmActions: Record<'dismiss' | 'reject' | 'default', ConfirmAction> = {
  default: { description: () => '', header: () => '' },
  dismiss: {
    description: (pluralized, selectedDevices) =>
      `Are you sure you want to dismiss ${selectedDevices.length} ${pluralized}? The ${pluralized} will be removed from the UI.`,
    header: pluralized => `Dismiss ${pluralized}`
  },
  reject: {
    description: (pluralized, selectedDevices) =>
      `Are you sure you want to reject ${selectedDevices.length} ${pluralized}? The ${pluralized} will be blocked from communicating with the Mender server.`,
    header: pluralized => `Reject ${pluralized}`
  }
};

export interface DeviceActionCallbacks {
  onAddDevicesToGroup: (devices: Device[]) => void;
  onAuthorizationChange: (devices: Device[], status: Device['status']) => void;
  onCreateDeployment: (devices: Device[]) => void;
  onDeviceDismiss: (devices: Device[]) => void;
  onRemoveDevicesFromGroup: (devices: Device[]) => void;
  onSetTestDevice: (devices: Device[], isTestDevice: boolean) => void;
}

interface DeviceQuickActionsProps {
  actionCallbacks: DeviceActionCallbacks;
  deviceId?: string;
  selectedGroup?: string;
}

export const DeviceQuickActions = ({ actionCallbacks, deviceId, selectedGroup }: DeviceQuickActionsProps) => {
  const dispatch = useAppDispatch();
  const features = useAppSelector(getFeatures);
  const tenantCapabilities = useAppSelector(getTenantCapabilities);
  const userCapabilities = useAppSelector(getUserCapabilities);
  const { isAtLimit: isAtTestDeviceLimit } = useTestDeviceLimit();

  const { selection: selectedRows } = useAppSelector(getDeviceListState);
  const singleDevice = useAppSelector(state => getDeviceById(state, deviceId));
  const devices = useAppSelector(state => getMappedDevicesList(state, 'deviceList'));
  const deviceActionRef = useRef<HTMLDivElement>();
  const deviceActionLabelRef = useRef<HTMLDivElement>(null);
  const deploymentActionRef = useRef<HTMLDivElement>(null);
  const onboardingState = useAppSelector(getOnboardingState);
  const [isInitialized, setIsInitialized] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ key: string; selection: any[] } | null>(null);
  const timer = useRef();

  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIsInitialized(toggle), TIMEOUTS.debounceDefault);
    return () => {
      clearTimeout(timer.current);
    };
  }, []);

  const selectedDevices = deviceId ? [singleDevice] : selectedRows.map(row => devices[row]);
  const pluralized = pluralize('devices', selectedDevices.length);

  const actions: QuickAction[] = Object.values(defaultActions)
    .filter(({ checkRelevance }) =>
      selectedDevices.every(
        device =>
          device &&
          checkRelevance!({
            device,
            features,
            selectedCount: selectedDevices.length,
            selectedGroup,
            tenantCapabilities,
            isAtTestDeviceLimit,
            userCapabilities
          })
      )
    )
    .map(({ action, key, icon, needsConfirmation, title }) => ({
      key,
      icon,
      title: <div ref={key === 'create-deployment' ? deploymentActionRef : undefined}>{title(pluralized, selectedDevices.length)}</div>,
      onClick: () => {
        if (needsConfirmation) {
          setConfirmAction({ key, selection: selectedDevices });
        } else {
          action({ ...actionCallbacks, selection: selectedDevices });
        }
      }
    }));

  const handleToggle = () => dispatch(advanceOnboarding(onboardingSteps.DEVICES_DEPLOY_RELEASE_ONBOARDING));

  let onboardingComponent;
  let anchor;
  if (deviceActionLabelRef.current && deploymentActionRef.current && isInitialized) {
    anchor = {
      left: deploymentActionRef.current.parentElement.offsetLeft + deploymentActionRef.current.parentElement.parentElement.offsetWidth + 45,
      top: deploymentActionRef.current.parentElement.offsetTop + 15
    };
    onboardingComponent = getOnboardingComponentFor(onboardingSteps.DEVICES_DEPLOY_RELEASE_ONBOARDING_STEP_2, onboardingState, { anchor, place: 'left' }, null);
  } else if (deviceActionLabelRef.current && deviceActionRef.current && isInitialized) {
    anchor = {
      left: deviceActionLabelRef.current.offsetLeft - 55,
      top: deviceActionRef.current.offsetHeight - (deviceActionLabelRef.current.offsetHeight + 15) / 2
    };
    onboardingComponent = getOnboardingComponentFor(onboardingSteps.DEVICES_DEPLOY_RELEASE_ONBOARDING, onboardingState, { anchor, place: 'left' }, null);
  }

  const { description, header } = confirmAction?.key ? confirmActions[confirmAction.key] : confirmActions.default;
  const headerText = header(pluralized, selectedDevices);

  return (
    <>
      <BaseQuickActions
        actions={actions}
        ariaLabel="device-actions"
        label={deviceId ? 'Device actions' : `${selectedDevices.length} ${pluralized} selected`}
        onToggle={handleToggle}
        onboardingComponent={onboardingComponent}
        speedDialRef={deviceActionRef}
        titleRef={deviceActionLabelRef}
      />
      <ConfirmModal
        close={() => setConfirmAction(null)}
        confirmButtonText={headerText}
        description={description(pluralized, selectedDevices)}
        header={`${headerText}?`}
        onConfirm={() => {
          if (confirmAction) {
            defaultActions[confirmAction.key].action({ ...actionCallbacks, selection: confirmAction.selection });
          }
          setConfirmAction(null);
        }}
        open={!!confirmAction}
      />
    </>
  );
};

export default DeviceQuickActions;
