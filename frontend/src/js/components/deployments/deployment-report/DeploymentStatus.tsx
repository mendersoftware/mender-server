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

import { Pause as PauseIcon, ArrowDropDownCircleOutlined as ScrollDownIcon } from '@mui/icons-material';
import { alpha, tableCellClasses, tableRowClasses } from '@mui/material';
import { makeStyles } from 'tss-react/mui';

import DetailsTable from '@northern.tech/common-ui/DetailsTable';
import type { ColumnDefinition } from '@northern.tech/common-ui/DetailsTable';
import { Link } from '@northern.tech/common-ui/Link';
import { SynchronizedTwoColumnData } from '@northern.tech/common-ui/TwoColumnData';
import { deploymentDisplayStates, pauseMap } from '@northern.tech/store/constants';
import type { Deployment } from '@northern.tech/store/deploymentsSlice';
import type { DeploymentStats } from '@northern.tech/store/utils';
import { getDeploymentState, groupDeploymentStats, isDarkMode } from '@northern.tech/store/utils';

const useStyles = makeStyles()(theme => ({
  progressStatus: {
    backgroundColor: isDarkMode(theme.palette.mode) ? alpha(theme.palette.grey[300], theme.palette.action.selectedOpacity) : theme.palette.grey[50],
    borderRadius: theme.spacing(0.5)
  },
  statusTable: {
    [`.${tableCellClasses.root}`]: { whiteSpace: 'nowrap' },
    [`.${tableCellClasses.body}`]: { borderBottom: 'none' },
    [`.${tableRowClasses.root}.${tableRowClasses.hover}:hover`]: { backgroundColor: 'transparent' }
  },
  scrollDown: { marginLeft: theme.spacing() }
}));

interface StatusRow {
  deviceCount: number;
  phaseStats: DeploymentStats;
  statusDescription: ReactNode;
}

const phaseStatKeys: (keyof DeploymentStats)[] = ['skipped', 'paused', 'pending', 'inprogress', 'successes', 'failures'];

const statusColumns: ColumnDefinition<StatusRow>[] = [
  { key: 'status', title: 'Status', cellProps: { style: { width: '100%' } }, render: ({ statusDescription }) => statusDescription },
  { key: 'deviceCount', title: '# devices', cellProps: { align: 'right' }, render: ({ deviceCount }) => deviceCount },
  ...phaseStatKeys.map<ColumnDefinition<StatusRow>>(key => ({
    key,
    title: deploymentDisplayStates[key],
    cellProps: { align: 'right' },
    render: ({ phaseStats }) => (phaseStats[key] ?? 0).toLocaleString()
  }))
];

interface DeploymentPhaseNotificationProps {
  className?: string;
  deployment?: Partial<Deployment>;
  onReviewClick?: () => void;
}

export const DeploymentPhaseNotification = ({ className = '', deployment = {}, onReviewClick }: DeploymentPhaseNotificationProps) => {
  const { classes } = useStyles();
  const { paused } = groupDeploymentStats(deployment);
  if (paused === 0) {
    return null;
  }
  return (
    <div
      className={`${classes.progressStatus} flexbox align-items-center margin-bottom clickable ${className}`}
      onClick={onReviewClick}
      style={{ padding: 15 }}
    >
      <PauseIcon />
      <div className="muted">
        Deployment is <span className="uppercased">paused</span>. <Link>Review its status</Link> to continue, retry or abort the deployment{' '}
      </div>
      <ScrollDownIcon fontSize="small" className={`link-color ${classes.scrollDown}`} />
    </div>
  );
};

export const DeploymentStatus = ({ className = '', deployment }: { className?: string; deployment: Deployment }) => {
  const { classes } = useStyles();
  const { device_count = 0, filter, finished, max_devices, retries = 0, status = 'pending' } = deployment;
  const stats: Record<string, number> = deployment.statistics?.status ?? {};
  const phaseStats = groupDeploymentStats(deployment, true);

  let statusDescription = (
    <>
      {deploymentDisplayStates[status]}
      {status === 'pending' ? ' (awaiting devices)' : ''}
    </>
  );
  if (finished) {
    statusDescription = <div>Finished {!!phaseStats.failures && <span className="failures">with failures</span>}</div>;
  } else if (getDeploymentState(deployment) === deploymentDisplayStates.paused) {
    // based on the order of the possible pause states we find the furthest possible and use that as the current pause state - if applicable
    const currentPauseState = Object.keys(pauseMap)
      .reverse()
      .find(key => stats[key] > 0);
    statusDescription = (
      <>
        {deploymentDisplayStates.paused}
        {currentPauseState && ` (${pauseMap[currentPauseState].title})`}
      </>
    );
  }

  const statsBasedDeviceCount = Object.values(phaseStats).reduce<number>((sum, count = 0) => sum + count, 0);

  const maxDevices = filter?.name ? max_devices : max_devices || device_count;

  return (
    <>
      <div className={`padding-medium margin-bottom ${classes.progressStatus} ${className}`}>
        <DetailsTable
          className={`margin-bottom-none ${classes.statusTable}`}
          columns={statusColumns}
          items={[{ deviceCount: statsBasedDeviceCount, phaseStats, statusDescription }]}
        />
      </div>
      <SynchronizedTwoColumnData
        className="margin-bottom"
        data={{ 'Update attempts per device': retries + 1, 'Maximum number of devices': maxDevices ? maxDevices.toLocaleString() : '-' }}
        style={{ gridTemplateColumns: 'max-content 1fr' }}
      />
    </>
  );
};

export default DeploymentStatus;
