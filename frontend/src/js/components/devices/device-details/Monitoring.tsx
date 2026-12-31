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
import type { CSSProperties, ComponentType } from 'react';
import { useEffect, useState } from 'react';

import { CheckCircle as CheckIcon, Cancel as ErrorIcon, Help as HelpIcon, Warning as WarningIcon } from '@mui/icons-material';
import { Table, TableBody, TableCell, TableRow, Typography, tableCellClasses } from '@mui/material';
import { makeStyles } from 'tss-react/mui';

import { ContentSection } from '@northern.tech/common-ui/ContentSection';
import DocsLink from '@northern.tech/common-ui/DocsLink';
import EnterpriseNotification from '@northern.tech/common-ui/EnterpriseNotification';
import { Link } from '@northern.tech/common-ui/Link';
import Pagination from '@northern.tech/common-ui/Pagination';
import Time from '@northern.tech/common-ui/Time';
import storeActions from '@northern.tech/store/actions';
import { BENEFITS, DEVICE_LIST_DEFAULTS } from '@northern.tech/store/constants';
import type { Device } from '@northern.tech/store/devicesSlice';
import { getAlertListState, getAlertsByDeviceId, getOfflineThresholdSettings, getTenantCapabilities } from '@northern.tech/store/selectors';
import { useAppDispatch, useAppSelector } from '@northern.tech/store/store';
import { getDeviceAlerts } from '@northern.tech/store/thunks';
import type { Alert } from '@northern.tech/types/MenderTypes';

import MonitorDetailsDialog from '../dialogs/MonitorDetailsDialog';
import { SystemDeviceAddonNotice } from './DeviceSystem';
import { DeviceOfflineHeaderNotification } from './Notifications';

const errorIcon = <ErrorIcon className="red" />;
const successIcon = <CheckIcon className="green" />;
const questionIcon = <HelpIcon />;
const warningIcon = <WarningIcon />;

const monitoringSeverities = {
  CRITICAL: 'CRITICAL',
  CRITICAL_FLAPPING: 'CRITICAL_FLAPPING',
  OK: 'OK',
  WARNING: 'WARNING',
  UNKNOWN: 'UNKNOWN'
};

const severityMap = {
  [monitoringSeverities.CRITICAL]: { className: 'red', icon: errorIcon, label: 'Critical' },
  [monitoringSeverities.CRITICAL_FLAPPING]: { className: '', icon: errorIcon, label: 'Critical flapping' },
  [monitoringSeverities.OK]: { className: '', icon: successIcon, label: 'OK' },
  [monitoringSeverities.UNKNOWN]: { className: '', icon: questionIcon, label: 'Unknown' },
  [monitoringSeverities.WARNING]: { className: '', icon: warningIcon, label: 'Warning' }
};

const useStyles = makeStyles()(() => ({
  table: {
    width: 'auto',
    maxWidth: 900,
    [`.${tableCellClasses.root}`]: { borderBottom: 'none', whiteSpace: 'nowrap' }
  },
  mutedIcon: { opacity: 0.5 }
}));

const { setAlertListState } = storeActions;

const { page: defaultPage, perPage: defaultPerPage } = DEVICE_LIST_DEFAULTS;

export const DeviceMonitorsMissingNote = () => (
  <Typography className="align-center full-width margin-top-large">
    No alert monitor is currently configured for this device.
    <br />
    Please <DocsLink path="add-ons/monitor" title="see the documentation" /> for a description on how to configure different kinds of monitors.
  </Typography>
);

interface ColumnProps {
  alert: Alert;
  onDetailsClick: (alert: Alert) => void;
}

const columns: { Component: ComponentType<ColumnProps>; key: string; style?: CSSProperties }[] = [
  { key: 'icon', Component: ({ alert }) => (severityMap[alert.level] ?? severityMap[monitoringSeverities.UNKNOWN]).icon },
  { key: 'name', Component: ({ alert }) => alert.name, style: { width: '100%', whiteSpace: 'normal' } },
  { key: 'level', Component: ({ alert }) => (severityMap[alert.level] ?? severityMap[monitoringSeverities.UNKNOWN]).label },
  { key: 'time', Component: ({ alert }) => <Time value={alert.timestamp} /> },
  {
    key: 'details',
    Component: ({ alert, onDetailsClick }) => {
      const { description, lines_before = [], lines_after = [], line_matching } = alert.subject.details ?? {};
      const lines = [...lines_before, line_matching, ...lines_after].filter(i => i);
      return (lines.length || description) && <Link onClick={() => onDetailsClick(alert)}>view {lines.length ? 'log' : 'details'}</Link>;
    }
  }
];

interface MonitoringAlertsProps {
  alerts: Alert[];
  muted?: boolean;
  onDetailsClick: (alert: Alert) => void;
}

const MonitoringAlerts = ({ alerts, onDetailsClick, muted = false }: MonitoringAlertsProps) => {
  const { classes } = useStyles();
  return (
    <Table className={classes.table} size="small">
      <TableBody>
        {alerts.map(alert => (
          <TableRow key={alert.id}>
            {columns.map(({ key, Component, style }) => (
              <TableCell key={key} className={muted && key === 'icon' ? classes.mutedIcon : undefined} style={style}>
                <Component alert={alert} onDetailsClick={onDetailsClick} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

const paginationCutoff = defaultPerPage;

interface DeviceMonitoringProps {
  device: Device;
  onDetailsClick: (alert: Alert) => void;
}

export const DeviceMonitoring = ({ device, onDetailsClick }: DeviceMonitoringProps) => {
  const { hasMonitor } = useAppSelector(getTenantCapabilities);
  const { alerts = [], latest: latestAlerts = [] } = useAppSelector(state => getAlertsByDeviceId(state, device.id)) ?? {};
  const alertListState = useAppSelector(getAlertListState) ?? {};
  const offlineThresholdSettings = useAppSelector(getOfflineThresholdSettings);
  const dispatch = useAppDispatch();
  const { page: pageNo = defaultPage, perPage: pageLength = defaultPerPage, total: alertCount } = alertListState;

  useEffect(() => {
    if (hasMonitor) {
      dispatch(getDeviceAlerts({ id: device.id, config: alertListState }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device.id, dispatch, hasMonitor, pageNo, pageLength]);

  const onChangePage = (page: number) => dispatch(setAlertListState({ page }));

  const onChangeRowsPerPage = (perPage: number) => dispatch(setAlertListState({ page: 1, perPage }));

  const { monitors = [], isOffline, updated_ts = '' } = device;
  const hasMonitorsDefined = !!(monitors.length || alerts.length || latestAlerts.length);

  return (
    <ContentSection
      isAddOn
      postTitle={
        <>
          {!!monitors.length && (
            <Typography variant="body2" component="span">
              Latest update: <Time value={updated_ts} />{' '}
            </Typography>
          )}
          <EnterpriseNotification id={BENEFITS.deviceMonitor.id} />
        </>
      }
      title="Monitoring"
    >
      {hasMonitorsDefined || isOffline ? (
        <>
          {hasMonitorsDefined && !latestAlerts.length && (
            <div className="flexbox align-items-center">
              <CheckIcon className="green" />
              <Typography variant="subtitle1" className="margin-left-x-small">
                No reported issues
              </Typography>
            </div>
          )}
          {!!latestAlerts.length && <MonitoringAlerts alerts={latestAlerts} onDetailsClick={onDetailsClick} />}
          {isOffline && <DeviceOfflineHeaderNotification offlineThresholdSettings={offlineThresholdSettings} />}
        </>
      ) : (
        hasMonitor && <DeviceMonitorsMissingNote />
      )}
      {alerts.length ? (
        <>
          <div className="margin-top-large">
            <Typography className="margin-bottom-small" variant="subtitle1">
              Alert history
            </Typography>
            <MonitoringAlerts alerts={alerts} onDetailsClick={onDetailsClick} muted />
          </div>
          <div className="flexbox margin-top">
            {alertCount > paginationCutoff && (
              <Pagination
                className="margin-top-none"
                count={alertCount}
                rowsPerPage={pageLength}
                onChangeRowsPerPage={onChangeRowsPerPage}
                page={pageNo}
                onChangePage={onChangePage}
              />
            )}
          </div>
        </>
      ) : (
        hasMonitorsDefined && <Typography className="margin-left-large">There are currently no issues reported</Typography>
      )}
    </ContentSection>
  );
};

export const MonitoringTab = ({ device }: { device: Device }) => {
  const [monitorDetails, setMonitorDetails] = useState<Alert | null>(null);

  return (
    <>
      <SystemDeviceAddonNotice device={device} />
      <DeviceMonitoring device={device} onDetailsClick={setMonitorDetails} />
      <MonitorDetailsDialog alert={monitorDetails} onClose={() => setMonitorDetails(null)} />
    </>
  );
};

export default MonitoringTab;
