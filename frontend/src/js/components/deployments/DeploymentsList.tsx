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
import type { ComponentType, RefObject } from 'react';

import { Typography, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { makeStyles } from 'tss-react/mui';

import Loader from '@northern.tech/common-ui/Loader';
import Pagination from '@northern.tech/common-ui/Pagination';
import { DEPLOYMENT_STATES } from '@northern.tech/store/constants';
import type { Deployment } from '@northern.tech/store/deploymentsSlice';

import type { DeploymentItemProps } from './DeploymentItem';
import DeploymentItem, { DeploymentDeviceCount, DeploymentDeviceGroup, DeploymentEndTime, DeploymentRelease, DeploymentStartTime } from './DeploymentItem';
import { DeploymentProgress } from './progress/DeploymentProgress';

export interface ColumnHeader {
  class?: string;
  props?: Record<string, unknown>;
  renderer: ComponentType<any>;
  title: string;
}

export const defaultHeaders: ColumnHeader[] = [
  { title: 'Release', renderer: DeploymentRelease },
  { title: 'Target device(s)', class: 'text-overflow', renderer: DeploymentDeviceGroup },
  { title: 'Start time', class: 'align-right', renderer: DeploymentStartTime },
  { title: `End time`, class: 'align-right', renderer: DeploymentEndTime },
  { title: '# devices', class: 'align-right', renderer: DeploymentDeviceCount },
  { title: 'Status', renderer: DeploymentProgress, props: { variant: 'list' } }
];

const defaultRowsPerPage = 20;

const deploymentTypeCommonColumns = '2fr 2fr 1.5fr 1.5fr 1fr';

const useStyles = makeStyles()(theme => ({
  row: {
    alignItems: 'center',
    borderBottom: `1px solid ${theme.palette.divider}`,
    ':hover': {
      backgroundColor: theme.palette.action.hover
    },
    ':focus-visible': {
      backgroundColor: theme.palette.action.hover,
      outline: `2px solid ${theme.palette.primary.main}`,
      outlineOffset: -2
    }
  },
  rowHeader: {
    fontWeight: theme.typography.fontWeightBold,
    ':hover': {
      backgroundColor: 'initial'
    }
  },
  rowState: {
    display: 'grid',
    gridColumnGap: theme.spacing(3),
    minWidth: 1300,
    [`&.${DEPLOYMENT_STATES.inprogress}-item`]: {
      gridTemplateColumns: `${deploymentTypeCommonColumns} 4fr`
    },
    [`&.${DEPLOYMENT_STATES.pending}-item`]: {
      gridTemplateColumns: `${deploymentTypeCommonColumns} 2fr`
    },
    [`&.${DEPLOYMENT_STATES.scheduled}-item`]: {
      gridTemplateColumns: `${deploymentTypeCommonColumns} 1fr`
    },
    [`&.${DEPLOYMENT_STATES.finished}-item`]: {
      gridTemplateColumns: `${deploymentTypeCommonColumns} 2.5fr 1.25fr`
    }
  }
}));

export interface DeploymentsViewProps extends Pick<DeploymentItemProps, 'openReport'> {
  createClick: () => void;
  isShowingDetails?: boolean;
}

interface DeploymentsListProps extends Pick<DeploymentItemProps, 'devices' | 'idAttribute' | 'isEnterprise' | 'openReport' | 'type'> {
  count: number;
  headers?: ColumnHeader[];
  items: Deployment[];
  loading?: boolean;
  onChangePage: (page: number) => void;
  onChangeRowsPerPage: (perPage: number) => void;
  page?: number;
  pageSize?: number;
  rootRef?: RefObject<HTMLDivElement | null>;
  showPagination?: boolean;
}

export const DeploymentsList = ({
  count,
  devices,
  headers = defaultHeaders,
  idAttribute,
  isEnterprise,
  items,
  loading = false,
  openReport,
  onChangePage,
  onChangeRowsPerPage,
  page,
  pageSize = defaultRowsPerPage,
  rootRef,
  showPagination,
  type
}: DeploymentsListProps) => {
  const { classes } = useStyles();
  const theme = useTheme();
  const isCompact = useMediaQuery(theme.breakpoints.down(1600));

  if (!items.length) {
    return null;
  }

  return (
    <div className="fadeIn" ref={rootRef}>
      {!isCompact && (
        <div className={`padding-small ${classes.row} ${classes.rowState} ${classes.rowHeader} ${type}-item`}>
          {headers.map((item, index) => (
            <Typography key={`${item.title}-${index}`} className={item.class || ''}>
              {item.title}
            </Typography>
          ))}
        </div>
      )}
      {items.map(deployment => (
        <DeploymentItem
          className={isCompact ? `${classes.row} deployment-list-item` : `${classes.row} ${classes.rowState} ${type}-item deployment-list-item`}
          columnHeaders={headers}
          deployment={deployment}
          devices={devices}
          key={deployment.id}
          idAttribute={idAttribute}
          isCompact={isCompact}
          isEnterprise={isEnterprise}
          openReport={openReport}
          type={type}
        />
      ))}
      <div className="flexbox">
        {(count > items.length || items.length > defaultRowsPerPage || showPagination) && (
          <Pagination
            classes={{ toolbar: 'padding-left-none' }}
            className="margin-top-none"
            count={count}
            rowsPerPage={pageSize}
            onChangeRowsPerPage={onChangeRowsPerPage}
            page={page}
            onChangePage={onChangePage}
          />
        )}
        <Loader show={loading} small />
      </div>
    </div>
  );
};

export default DeploymentsList;
