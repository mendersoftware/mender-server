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
import type { MouseEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router';

import { Block as BlockIcon, CheckCircle as CheckCircleIcon, Error as ErrorIcon, Refresh as RefreshIcon, SaveAlt as SaveAltIcon } from '@mui/icons-material';
import { Button, Checkbox, FormControlLabel, FormHelperText, Typography } from '@mui/material';

import { EditButton } from '@northern.tech/common-ui/Confirm';
import { ConfirmModal } from '@northern.tech/common-ui/ConfirmModal';
import { ContentSection } from '@northern.tech/common-ui/ContentSection';
import DocsLink from '@northern.tech/common-ui/DocsLink';
import EnterpriseNotification from '@northern.tech/common-ui/EnterpriseNotification';
import { InfoHintContainer } from '@northern.tech/common-ui/InfoHint';
import Loader from '@northern.tech/common-ui/Loader';
import Time from '@northern.tech/common-ui/Time';
import { TwoColumnData } from '@northern.tech/common-ui/TwoColumnData';
import LogDialog from '@northern.tech/common-ui/dialogs/Log';
import type { HelptipProps, InputHelptip } from '@northern.tech/common-ui/forms/KeyValueEditor';
import KeyValueEditor from '@northern.tech/common-ui/forms/KeyValueEditor';
import storeActions from '@northern.tech/store/actions';
import { BENEFITS, DEPLOYMENT_ROUTES, DEPLOYMENT_STATES, DEVICE_STATES, TIMEOUTS } from '@northern.tech/store/constants';
import { getDeviceConfigDeployment, getTenantCapabilities, getUserCapabilities } from '@northern.tech/store/selectors';
import { useAppDispatch, useAppSelector } from '@northern.tech/store/store';
import {
  abortDeployment,
  applyDeviceConfig,
  getDeviceConfig,
  getDeviceLog,
  getSingleDeployment,
  saveGlobalSettings,
  setDeviceConfig
} from '@northern.tech/store/thunks';
import { groupDeploymentDevicesStats, groupDeploymentStats } from '@northern.tech/store/utils';
import type { ManagementApiConfiguration } from '@northern.tech/types/MenderTypes';
import { deepCompare, isEmpty, toggle } from '@northern.tech/utils/helpers';

import Tracking from '../../../tracking';
import { HELPTOOLTIPS } from '../../helptips/HelpTooltips';
import { MenderHelpTooltip } from '../../helptips/MenderTooltip';
import ConfigImportDialog from './ConfigImportDialog';
import type { DeviceTabProps } from './types';

const { setSnackbar } = storeActions;

const defaultReportTimeStamp = '0001-01-01T00:00:00Z';

const maxDeploymentsChecks = 128;

type ConfigStatus = 'idle' | 'editing' | 'updating' | 'failed';

const RaspberryLedTip = ({ className, deviceId }: HelptipProps) => (
  <MenderHelpTooltip className={className} deviceId={deviceId as string} id={HELPTOOLTIPS.configureRaspberryLedTip.id} />
);

const TimezoneTip = ({ className, deviceId }: HelptipProps) => (
  <MenderHelpTooltip className={className} deviceId={deviceId as string} id={HELPTOOLTIPS.configureTimezoneTip.id} />
);

const configHelpTipsMap: Record<string, InputHelptip> = {
  'mender-demo-raspberrypi-led': { position: 'right', component: RaspberryLedTip },
  timezone: { position: 'right', component: TimezoneTip }
};

interface ConfigNoteProps {
  updated_ts?: string;
}

export const ConfigUpToDateNote = ({ updated_ts = defaultReportTimeStamp }: ConfigNoteProps) => (
  <div className="flexbox margin-small align-items-center">
    <CheckCircleIcon className="green margin-right-medium" />
    <div>
      <Typography variant="body2">Configuration Up-To-Date on the device</Typography>
      <Typography color="textSecondary" variant="body2">
        Updated: {<Time value={updated_ts} />}
      </Typography>
    </div>
  </div>
);

export const ConfigEmptyNote = ({ updated_ts = '' }: ConfigNoteProps) => (
  <div className="flexbox column margin-small align-items-center full-width">
    <Typography variant="body1" className="margin-bottom-x-small">
      No configurations were found
    </Typography>
    <Typography variant="body2" className="align-center" style={{ width: '500px' }}>
      The device appears to either have an empty configuration or not to have reported a configuration yet. Updated: {<Time value={updated_ts} />}
    </Typography>
  </div>
);

interface ConfigEditingActionsProps {
  canSetDefault: boolean;
  isSetAsDefault: boolean;
  onCancel: () => void;
  onSetAsDefaultChange: () => void;
  onSubmit: () => void;
}

export const ConfigEditingActions = ({ canSetDefault, isSetAsDefault, onSetAsDefaultChange, onSubmit, onCancel }: ConfigEditingActionsProps) => (
  <div className="flexbox column">
    {canSetDefault && (
      <div className="flexbox column">
        <FormControlLabel
          control={<Checkbox color="primary" checked={isSetAsDefault} onChange={onSetAsDefaultChange} size="small" />}
          label="Save as default configuration"
        />
        <FormHelperText className="margin-top-none" style={{ marginLeft: 30 }}>
          You can import these key value pairs when configuring other devices
        </FormHelperText>
      </div>
    )}
    <div className="margin-top-small">
      <Button variant="contained" onClick={onSubmit}>
        Save and apply to device
      </Button>
      <Button className="margin-left-small" variant="outlined" color="neutral" onClick={onCancel}>
        Cancel changes
      </Button>
    </div>
  </div>
);

interface ConfigUpdateNoteProps {
  isAccepted: boolean;
  isUpdatingConfig: boolean;
}

export const ConfigUpdateNote = ({ isUpdatingConfig, isAccepted }: ConfigUpdateNoteProps) => (
  <div>
    <Typography variant="body2">
      {!isAccepted
        ? 'Configuration will be applied once the device is connected'
        : isUpdatingConfig
          ? 'Updating configuration on device...'
          : 'Configuration could not be updated on device'}
    </Typography>
    <Typography variant="caption">Status: {isUpdatingConfig || !isAccepted ? 'pending' : 'failed'}</Typography>
  </div>
);

interface ConfigUpdateFailureActionsProps {
  hasLog?: boolean;
  onCancel: () => void;
  onSubmit: () => void;
  setShowLog: () => void;
}

export const ConfigUpdateFailureActions = ({ hasLog, onSubmit, onCancel, setShowLog }: ConfigUpdateFailureActionsProps) => (
  <>
    {hasLog && (
      <Button onClick={setShowLog} className="margin-left-medium">
        View log
      </Button>
    )}
    <Button variant="outlined" className="margin-left-medium" onClick={onSubmit} startIcon={<RefreshIcon fontSize="small" />}>
      Retry
    </Button>
    <Button variant="outlined" color="neutral" className="margin-left-medium" onClick={onCancel}>
      Cancel changes
    </Button>
  </>
);

type DeviceConfigurationProps = Pick<DeviceTabProps, 'defaultConfig' | 'device'>;

export const DeviceConfiguration = ({ defaultConfig = {}, device: { id: deviceId } }: DeviceConfigurationProps) => {
  const { device, deviceConfigDeployment: deployment } = useAppSelector(state => getDeviceConfigDeployment(state, deviceId));
  const { hasDeviceConfig } = useAppSelector(getTenantCapabilities);
  const { canManageUsers } = useAppSelector(getUserCapabilities);
  const { config = {}, status } = device;
  const { configured = {}, deployment_id, reported = {}, reported_ts, updated_ts } = config;
  const isRelevantDeployment =
    !!updated_ts && deployment.created > updated_ts && (!reported_ts || (!!deployment.finished && deployment.finished > reported_ts));
  const [changedConfig, setChangedConfig] = useState<ManagementApiConfiguration>();
  const [editableConfig, setEditableConfig] = useState<ManagementApiConfiguration>();
  const [isAborting, setIsAborting] = useState<boolean>(false);
  const [configStatus, setConfigStatus] = useState<ConfigStatus>('idle');
  const [isSetAsDefault, setIsSetAsDefault] = useState<boolean>(false);
  const [showConfigImport, setShowConfigImport] = useState<boolean>(false);
  const [showLog, setShowLog] = useState(false);
  const dispatch = useAppDispatch();
  const deploymentTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const deploymentCheckCount = useRef(0);

  // the editor stays visible while an update is ongoing or failed
  const isEditingConfig = configStatus !== 'idle';
  const isUpdatingConfig = configStatus === 'updating';
  const updateFailed = configStatus === 'failed';
  const deploymentDevice = deployment.devices?.[device.id];

  useEffect(() => {
    if (!deployment_id) {
      return;
    }
    deploymentCheckCount.current = 0;
    deploymentTimer.current = setInterval(() => {
      if (deploymentCheckCount.current > maxDeploymentsChecks) {
        clearInterval(deploymentTimer.current);
        return;
      }
      deploymentCheckCount.current++;
      dispatch(getSingleDeployment(deployment_id));
    }, TIMEOUTS.refreshDefault);
    dispatch(getSingleDeployment(deployment_id));
    return () => clearInterval(deploymentTimer.current);
  }, [deployment_id, dispatch]);

  useEffect(() => {
    if (deployment.status === DEPLOYMENT_STATES.finished) {
      clearInterval(deploymentTimer.current);
    }
  }, [deployment.status]);

  useEffect(() => {
    if (deployment.status === DEPLOYMENT_STATES.finished) {
      // we have to rely on the device stats here as the state change might not have propagated to the deployment status
      // leaving all stats at 0 and giving a false impression of deployment success
      const stats = groupDeploymentStats(deployment);
      const deviceStats = groupDeploymentDevicesStats(deployment);
      const hasFailures = !!((stats.failures || deviceStats.failures) && deployment.device_count);
      setConfigStatus(hasFailures ? 'failed' : 'idle');
      dispatch(getDeviceConfig(device.id));
    } else if (deployment.status) {
      setChangedConfig(configured);
      setEditableConfig(configured);
      // we can't rely on the deployment.status to be !== 'finished' since `deployment` is initialized as an empty object
      // and thus the undefined status would also point to an ongoing update
      setConfigStatus('updating');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(configured), JSON.stringify(deployment.statistics), deployment.created, deployment.status, deployment.finished, isRelevantDeployment]);

  useEffect(() => {
    if (!changedConfig && !isEmpty(config) && (!deployment_id || deployment.status)) {
      // let currentConfig = reported;
      const stats = groupDeploymentStats(deployment);
      if (deployment.status !== DEPLOYMENT_STATES.finished || stats.failures) {
        setEditableConfig(configured);
        setChangedConfig(configured);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch, JSON.stringify(config), deployment.status, !changedConfig, JSON.stringify(deployment), isRelevantDeployment]);

  const onConfigImport = ({ config, importType }: { config: ManagementApiConfiguration | null; importType: string }) => {
    const updatedConfig = (importType === 'default' ? defaultConfig.current : config) ?? undefined;
    setChangedConfig(updatedConfig);
    setEditableConfig(updatedConfig);
    setShowConfigImport(false);
  };

  const onSetSnackbar = useCallback((message: string) => dispatch(setSnackbar(message)), [dispatch]);

  const onSetAsDefaultChange = () => setIsSetAsDefault(toggle);

  const onShowLog = () =>
    dispatch(getDeviceLog({ deploymentId: deployment_id!, deviceId: device.id }))
      .unwrap()
      .then(() => setShowLog(true));

  const onClose = () => {
    setConfigStatus('idle');
    setIsAborting(false);
  };

  const onCancel = () => {
    if (!isEmpty(reported)) {
      setEditableConfig(reported);
      setChangedConfig(reported);
    }
    const requests: Promise<unknown>[] = [];
    if (deployment_id && deployment.status !== DEPLOYMENT_STATES.finished) {
      requests.push(dispatch(abortDeployment(deployment_id)));
    }
    if (deepCompare(reported, changedConfig)) {
      requests.push(Promise.resolve());
    } else {
      requests.push(dispatch(setDeviceConfig({ deviceId: device.id, config: reported })));
      if (isSetAsDefault && canManageUsers) {
        requests.push(dispatch(saveGlobalSettings({ defaultDeviceConfig: { current: defaultConfig.previous } })));
      }
    }
    return Promise.all(requests).then(() => {
      // keep the editor open, unless the deployment finished in the meantime and closed it already
      setConfigStatus(current => (current === 'idle' ? current : 'editing'));
      setIsAborting(false);
    });
  };

  const onSubmit = () => {
    if (!changedConfig) {
      return;
    }
    Tracking.event({ category: 'devices', action: 'apply_configuration' });
    setConfigStatus('updating');
    return dispatch(setDeviceConfig({ deviceId: device.id, config: changedConfig }))
      .unwrap()
      .then(() =>
        dispatch(applyDeviceConfig({ deviceId: device.id, configDeploymentConfiguration: { retries: 0 }, isDefault: isSetAsDefault, config: changedConfig }))
      )
      .catch(() => setConfigStatus('failed'));
  };

  const onStartEdit = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const nextEditableConfig = { ...configured, ...reported };
    setChangedConfig(nextEditableConfig);
    setEditableConfig(nextEditableConfig);
    setConfigStatus('editing');
  };

  const onStartImportClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setShowConfigImport(true);
  };

  const onAbortClick = () => setIsAborting(true);

  const hasDeviceConfiguration = !isEmpty(reported);
  let footer = hasDeviceConfiguration ? <ConfigUpToDateNote updated_ts={reported_ts} /> : <ConfigEmptyNote updated_ts={updated_ts} />;
  if (isEditingConfig) {
    footer = (
      <ConfigEditingActions
        canSetDefault={canManageUsers}
        isSetAsDefault={isSetAsDefault}
        onSetAsDefaultChange={onSetAsDefaultChange}
        onSubmit={onSubmit}
        onCancel={onClose}
      />
    );
  }
  if (isUpdatingConfig || updateFailed) {
    const hasLog = !!(deploymentDevice?.log || deploymentDevice?.logContent);
    footer = (
      <>
        <div className="flexbox align-items-center padding-small">
          {isUpdatingConfig && <Loader show={true} style={{ marginRight: 15, marginTop: -15 }} />}
          {updateFailed && <ErrorIcon className="red margin-right-medium" />}
          <ConfigUpdateNote isUpdatingConfig={isUpdatingConfig} isAccepted={status === DEVICE_STATES.accepted} />
        </div>
        {updateFailed ? (
          <ConfigUpdateFailureActions hasLog={hasLog} setShowLog={onShowLog} onSubmit={onSubmit} onCancel={onCancel} />
        ) : (
          <>
            <Button color="secondary" onClick={onAbortClick} startIcon={<BlockIcon fontSize="small" />} className="margin-left-medium">
              Abort update
            </Button>
            <Button
              component={RouterLink}
              state={{ internal: true }}
              to={`/deployments/${deployment.status || DEPLOYMENT_ROUTES.active.key}?open=true&id=${deployment_id}`}
              className="margin-left-medium"
            >
              View deployment
            </Button>
          </>
        )}
      </>
    );
  }

  const helpTipsMap = Object.entries(configHelpTipsMap).reduce<Record<string, InputHelptip>>((accu, [key, value]) => {
    accu[key] = {
      ...value,
      props: { deviceId: device.id }
    };
    return accu;
  }, {});

  return (
    <ContentSection
      isAddOn
      postTitle={
        <>
          <InfoHintContainer className="flexbox center-aligned">
            <EnterpriseNotification id={BENEFITS.deviceConfiguration.id} />
            <MenderHelpTooltip id={HELPTOOLTIPS.configureAddOnTip.id} small />
          </InfoHintContainer>
          {hasDeviceConfig && !(isEditingConfig || isUpdatingConfig) && <EditButton onClick={onStartEdit} />}
          {isEditingConfig && (
            <Button onClick={onStartImportClick} disabled={isUpdatingConfig} startIcon={<SaveAltIcon />}>
              Import configuration
            </Button>
          )}
        </>
      }
      title="Device configuration"
    >
      <div className="relative">
        {isEditingConfig ? (
          <KeyValueEditor disabled={isUpdatingConfig} initialInput={editableConfig} inputHelpTipsMap={helpTipsMap} onInputChange={setChangedConfig} />
        ) : (
          hasDeviceConfig && <TwoColumnData chipLikeKey data={reported} setSnackbar={onSetSnackbar} />
        )}
        {hasDeviceConfig && <div className="flexbox align-items-center margin-bottom margin-top relative">{footer}</div>}
        {showLog && <LogDialog logData={deploymentDevice?.logContent} onClose={() => setShowLog(false)} type="configUpdateLog" />}
        {showConfigImport && <ConfigImportDialog onCancel={() => setShowConfigImport(false)} onSubmit={onConfigImport} />}
        <ConfirmModal
          open={isAborting}
          close={() => setIsAborting(false)}
          header="Abort update?"
          description="This will abort the update and the device configuration will remain unchanged. Do you want to continue?"
          confirmButtonText="Abort update"
          onConfirm={onCancel}
        />
      </div>
    </ContentSection>
  );
};

export const ConfigurationTab = (props: DeviceConfigurationProps) =>
  props.device.tier === 'system' ? (
    <ContentSection isAddOn title="Device configuration">
      <div className="margin-top flexbox centered align-center">
        <Typography style={{ maxWidth: 500 }}>
          The Configuration Add-on cannot be used with System tier devices. Please <DocsLink path="overview/device-tiers" title="see the documentation" /> to
          learn how to change a device to a different tier.
        </Typography>
      </div>
    </ContentSection>
  ) : (
    <DeviceConfiguration {...props} />
  );

export default ConfigurationTab;
