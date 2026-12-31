// Copyright 2015 Northern.tech AS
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
import { useCallback, useEffect, useRef, useState } from 'react';

// material ui
import { Block as BlockIcon, CheckCircleOutlined as CheckCircleOutlineIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import type { AlertColor } from '@mui/material';
import { Alert, Button, Tooltip, Typography } from '@mui/material';

import BaseDrawer from '@northern.tech/common-ui/BaseDrawer';
import { ConfirmModal } from '@northern.tech/common-ui/ConfirmModal';
import LinedHeader from '@northern.tech/common-ui/LinedHeader';
import Time from '@northern.tech/common-ui/Time';
import { ColumnWidthProvider, TwoColumnData } from '@northern.tech/common-ui/TwoColumnData';
import LogDialog from '@northern.tech/common-ui/dialogs/Log';
import storeActions from '@northern.tech/store/actions';
import { AUDIT_LOGS_TYPES, DEPLOYMENT_STATES, DEPLOYMENT_TYPES, TIMEOUTS, deploymentStatesToSubstates, onboardingSteps } from '@northern.tech/store/constants';
import type { Deployment } from '@northern.tech/store/deploymentsSlice';
import {
  getDevicesById,
  getFeatures,
  getIdAttribute,
  getIsPreview,
  getOnboardingState,
  getSelectedDeploymentCreator,
  getSelectedDeploymentData,
  getSoftwareById,
  getTenantCapabilities,
  getUserCapabilities
} from '@northern.tech/store/selectors';
import { useAppDispatch, useAppSelector } from '@northern.tech/store/store';
import { getAuditLogs, getDeploymentDevices, getDeviceLog, getSingleDeployment, getSoftware, updateDeploymentControlMap } from '@northern.tech/store/thunks';
import { getDeploymentState, groupDeploymentStats, statCollector } from '@northern.tech/store/utils';
import type { UpdateControlMap } from '@northern.tech/types/MenderTypes';
import { formatTime } from '@northern.tech/utils/helpers';
import copy from 'copy-to-clipboard';
import pluralize from 'pluralize';

import { getOnboardingComponentFor } from '../../utils/onboardingManager';
import { AiLogAnalysis } from './deployment-report/AiLogAnalysis';
import DeploymentStatus, { DeploymentPhaseNotification } from './deployment-report/DeploymentStatus';
import DeviceList from './deployment-report/DeviceList';
import DeploymentOverview from './deployment-report/Overview';
import RolloutSchedule from './deployment-report/RolloutSchedule';

const { setSnackbar } = storeActions;

interface DeploymentAbortButtonProps {
  deployment: Deployment;
  setAborting: (aborting: boolean) => void;
}

export const DeploymentAbortButton = ({ deployment, setAborting }: DeploymentAbortButtonProps) => (
  <Tooltip
    title="Devices that have not yet started the deployment will not start the deployment.&#10;Devices that have already completed the deployment are not affected by the abort.&#10;Devices that are in the middle of the deployment at the time of abort will finish deployment normally, but will perform a rollback."
    placement="bottom"
  >
    <Button color="error" startIcon={<BlockIcon />} onClick={() => setAborting(true)} variant="outlined">
      {deployment.filter?.id ? 'Stop' : 'Abort'} deployment
    </Button>
  </Tooltip>
);

interface DeploymentStateNotificationProps {
  deployment: Deployment;
  totalDeviceCount: number;
}

export const DeploymentStateNotification = ({ deployment, totalDeviceCount }: DeploymentStateNotificationProps) => {
  const finished = deployment.finished || deployment.status === DEPLOYMENT_STATES.finished;
  const { failures, skipped, successes } = groupDeploymentStats(deployment, true);
  let content = getDeploymentState(deployment);
  let color: AlertColor = 'info';
  if (finished) {
    const skippedNote = `${skipped} ${pluralize('devices', skipped)} skipped`;
    if (failures) {
      content = `${failures} ${pluralize('devices', failures)} failed to update`;
      color = 'error';
    } else if (successes) {
      const prefix = successes === totalDeviceCount && totalDeviceCount > 1 ? 'All ' : '';
      content = `${prefix}${successes} ${pluralize('devices', successes)} updated successfully${skipped ? `, ${skippedNote}` : ''}`;
      color = 'success';
    } else if (skipped) {
      content = skippedNote;
      color = 'warning';
    }
  }
  return (
    <Alert severity={color} slotProps={{ message: { className: 'capitalized-start' } }}>
      {content}
    </Alert>
  );
};

interface DeploymentReportProps {
  abort: (id: string) => void;
  onClose: () => void;
  open: boolean;
  past?: boolean;
  retry: (deployment: Deployment, deviceIds: string[]) => void;
  type?: string | null;
}

export const DeploymentReport = ({ abort, onClose, past, retry, type, open }: DeploymentReportProps) => {
  const [aborting, setAborting] = useState(false);
  const [deviceId, setDeviceId] = useState('');
  const rolloutSchedule = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onboardingTooltipAnchor = useRef<HTMLDivElement>(null);
  const dispatch = useAppDispatch();
  const { deployment, selectedDevices } = useAppSelector(getSelectedDeploymentData);
  const devicesById = useAppSelector(getDevicesById);
  const idAttribute = useAppSelector(getIdAttribute);
  const softwareById = useAppSelector(getSoftwareById);
  const software = softwareById[deployment.artifact_name] || {};
  const { hasAiEnabled, isHosted } = useAppSelector(getFeatures);
  const isPreview = useAppSelector(getIsPreview);
  const tenantCapabilities = useAppSelector(getTenantCapabilities);
  const userCapabilities = useAppSelector(getUserCapabilities);
  const onboardingState = useAppSelector(getOnboardingState);
  // relies on the deployment creation event being part of the auditlog retrieval on report open, otherwise no creator will be shown
  const creator = useAppSelector(getSelectedDeploymentCreator);

  const { canAuditlog } = userCapabilities;
  const { hasAuditlogs } = tenantCapabilities;
  const { devices = {}, device_count = 0, totalDeviceCount: totalDevices, type: deploymentType } = deployment;
  const stats: Record<string, number> = deployment.statistics?.status ?? {};
  const totalDeviceCount = totalDevices ?? device_count;
  const canAi = isHosted && (isPreview || hasAiEnabled);

  const refreshDeployment = useCallback(() => {
    if (!deployment.id) {
      return;
    }
    return dispatch(getSingleDeployment(deployment.id));
  }, [deployment.id, dispatch]);

  useEffect(() => {
    if (!deployment.id) {
      return;
    }
    clearInterval(timer.current);
    const now = new Date();
    now.setSeconds(now.getSeconds() + TIMEOUTS.refreshDefault / TIMEOUTS.oneSecond);
    if (!deployment.finished || new Date(deployment.finished) > now) {
      timer.current = past ? undefined : setInterval(refreshDeployment, TIMEOUTS.fiveSeconds);
    }
    if ((deployment.type === DEPLOYMENT_TYPES.software || !software.compatible_types?.length) && deployment.artifact_name) {
      dispatch(getSoftware({ name: deployment.artifact_name, page: 1, perPage: 1 }));
    }
    if (hasAuditlogs && canAuditlog) {
      dispatch(
        getAuditLogs({
          page: 1,
          perPage: 100,
          startDate: undefined,
          endDate: undefined,
          user: undefined,
          type: AUDIT_LOGS_TYPES.find(item => item.value === 'deployment'),
          detail: deployment.name
        })
      );
    }
    return () => {
      clearInterval(timer.current);
    };
  }, [
    canAuditlog,
    deployment.artifact_name,
    deployment.finished,
    deployment.id,
    deployment.name,
    deployment.status,
    deployment.type,
    dispatch,
    hasAuditlogs,
    past,
    refreshDeployment,
    software.compatible_types?.length
  ]);

  useEffect(() => {
    const progressCount =
      statCollector(deploymentStatesToSubstates.paused, stats) +
      statCollector(deploymentStatesToSubstates.pending, stats) +
      statCollector(deploymentStatesToSubstates.inprogress, stats);

    if (!!device_count && progressCount <= 0 && timer.current) {
      // if no more devices in "progress" statuses, deployment has finished, stop counter
      clearInterval(timer.current);
      timer.current = setTimeout(refreshDeployment, TIMEOUTS.oneSecond);
      return () => {
        clearTimeout(timer.current);
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deployment.id, device_count, JSON.stringify(stats), refreshDeployment]);

  const scrollToBottom = () => rolloutSchedule.current?.scrollIntoView({ behavior: 'smooth' });

  const viewLog = useCallback(
    (id: string) => dispatch(getDeviceLog({ deploymentId: deployment.id, deviceId: id })).then(() => setDeviceId(id)),
    [deployment.id, dispatch]
  );

  const copyLinkToClipboard = () => {
    const location = window.location.href.substring(0, window.location.href.indexOf('/deployments') + '/deployments'.length);
    copy(`${location}?open=true&id=${deployment.id}`);
    dispatch(setSnackbar('Link copied to clipboard'));
  };

  const finished = deployment.finished || deployment.status === DEPLOYMENT_STATES.finished;
  const isConfigurationDeployment = deploymentType === DEPLOYMENT_TYPES.configuration;
  let config = {};
  if (isConfigurationDeployment && deployment.configuration) {
    try {
      config = JSON.parse(atob(deployment.configuration));
    } catch {
      config = {};
    }
  }

  const onUpdateControlChange = (updatedMap: UpdateControlMap) => {
    const { id, update_control_map = {} } = deployment;
    const { states } = update_control_map;
    const { states: updatedStates } = updatedMap;
    dispatch(updateDeploymentControlMap({ deploymentId: id, updateControlMap: { states: { ...states, ...updatedStates } } }));
  };

  const props = {
    canAi,
    deployment,
    getDeploymentDevices: useCallback((options: Parameters<typeof getDeploymentDevices>[0]) => dispatch(getDeploymentDevices(options)), [dispatch]),
    idAttribute,
    selectedDevices,
    userCapabilities,
    totalDeviceCount,
    viewLog
  };
  let onboardingComponent: ReactNode = null;
  if (!onboardingState.complete && onboardingTooltipAnchor.current && finished) {
    const anchor = {
      left: onboardingTooltipAnchor.current.offsetLeft + onboardingTooltipAnchor.current.offsetWidth + 55,
      top: onboardingTooltipAnchor.current.offsetTop + onboardingTooltipAnchor.current.offsetHeight / 2 + 15
    };
    onboardingComponent = getOnboardingComponentFor(onboardingSteps.DEPLOYMENTS_COMPLETED, onboardingState, { anchor });
  }

  return (
    <BaseDrawer
      open={open}
      onClose={onClose}
      size="xl"
      slotProps={{
        header: {
          title: (
            <>
              Deployment {type !== DEPLOYMENT_STATES.scheduled ? 'details' : 'report'}
              <div className="margin-left-x-small">ID: {deployment.id}</div>
            </>
          ),
          onLinkCopy: copyLinkToClipboard,
          preCloser: !finished ? (
            <DeploymentAbortButton setAborting={setAborting} deployment={deployment} />
          ) : (stats.failure || stats.aborted) && !isConfigurationDeployment ? (
            <Tooltip
              title="This will create a new deployment with the same device group and Release.&#10;Devices with this Release already installed will be skipped, all others will be updated."
              placement="bottom"
            >
              <Button startIcon={<RefreshIcon fontSize="small" />} onClick={() => retry(deployment, Object.keys(devices))} variant="outlined">
                Recreate deployment?
              </Button>
            </Tooltip>
          ) : (
            <div className="flexbox centered margin-right" ref={onboardingTooltipAnchor}>
              <CheckCircleOutlineIcon fontSize="small" className="green margin-right-small" />
              <Typography variant="body2">
                Finished at: <Time value={formatTime(deployment.finished)} />
              </Typography>
            </div>
          )
        }
      }}
      notification={<DeploymentStateNotification deployment={deployment} totalDeviceCount={totalDeviceCount} />}
    >
      {!!onboardingComponent && onboardingComponent}
      <ConfirmModal
        open={aborting}
        close={() => setAborting(false)}
        header="Abort Deployment?"
        description="This will end the deployment immediately. Any devices which have already updated will not roll back, but no additional devices will start the update. Are you sure you want to continue?"
        confirmButtonText="Abort Deployment"
        isCritical
        onConfirm={() => abort(deployment.id)}
      />

      <div>
        <ColumnWidthProvider>
          <DeploymentPhaseNotification deployment={deployment} onReviewClick={scrollToBottom} />
          <DeploymentOverview
            creator={creator}
            deployment={deployment}
            devicesById={devicesById}
            idAttribute={idAttribute}
            onScheduleClick={scrollToBottom}
            software={software}
          />
          {isConfigurationDeployment && (
            <>
              <LinedHeader heading="Configuration" />
              <TwoColumnData chipLikeKey className="margin-top-small margin-bottom-large" data={config} />
            </>
          )}
          <LinedHeader heading="Status" />
          <DeploymentStatus deployment={deployment} />
          {!!totalDeviceCount && (
            <>
              <LinedHeader heading="Devices" />
              <DeviceList {...props} viewLog={viewLog} />
            </>
          )}
          <RolloutSchedule deployment={deployment} onUpdateControlChange={onUpdateControlChange} onAbort={abort} innerRef={rolloutSchedule} />
        </ColumnWidthProvider>
        {Boolean(deviceId.length) && (
          <LogDialog
            context={{ device: deviceId, releaseName: deployment.artifact_name, date: deployment.finished }}
            logData={devices[deviceId]?.logContent}
            onClose={() => setDeviceId('')}
          >
            {canAi && <AiLogAnalysis deployment={deployment} deviceId={deviceId} />}
          </LogDialog>
        )}
      </div>
    </BaseDrawer>
  );
};
export default DeploymentReport;
