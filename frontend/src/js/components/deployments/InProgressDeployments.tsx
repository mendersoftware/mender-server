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
import { useCallback, useEffect, useRef, useState } from 'react';

import { Paper, Typography } from '@mui/material';

import { Link } from '@northern.tech/common-ui/Link';
import Loader from '@northern.tech/common-ui/Loader';
import { DEPLOYMENT_STATES, onboardingSteps } from '@northern.tech/store/constants';
import type { DeploymentByStatusKey } from '@northern.tech/store/deploymentsSlice';
import {
  getDeploymentsByStatus as getDeploymentsByStatusSelector,
  getDeploymentsSelectionState,
  getDevicesById,
  getIdAttribute,
  getIsEnterprise,
  getMappedDeploymentSelection,
  getOnboardingState,
  getUserCapabilities
} from '@northern.tech/store/selectors';
import { useAppDispatch, useAppSelector } from '@northern.tech/store/store';
import { getDeploymentsByStatus, setDeploymentsState } from '@northern.tech/store/thunks';
import { useWindowSize } from '@northern.tech/utils/resizehook';

import { getOnboardingComponentFor } from '../../utils/onboardingManager';
import DeploymentsList from './DeploymentsList';
import { defaultRefreshDeploymentsLength as refreshDeploymentsLength } from './constants';

export const minimalRefreshDeploymentsLength = 2000;

interface ProgressProps {
  createClick: () => void;
  isShowingDetails?: boolean;
  openReport: (type: string, id: string) => void;
}

export const Progress = ({ createClick, ...remainder }: ProgressProps) => {
  const { canDeploy } = useAppSelector(getUserCapabilities);
  const idAttribute = useAppSelector(getIdAttribute);
  const onboardingState = useAppSelector(getOnboardingState);
  const isEnterprise = useAppSelector(getIsEnterprise);
  const {
    finished: { total: pastDeploymentsCount },
    pending: { total: pendingCount },
    inprogress: { total: progressCount }
  } = useAppSelector(getDeploymentsByStatusSelector);
  const progress = useAppSelector(state => getMappedDeploymentSelection(state, DEPLOYMENT_STATES.inprogress));
  const pending = useAppSelector(state => getMappedDeploymentSelection(state, DEPLOYMENT_STATES.pending));
  const selectionState = useAppSelector(getDeploymentsSelectionState);
  const devices = useAppSelector(getDevicesById);
  const dispatch = useAppDispatch();

  const { page: progressPage, perPage: progressPerPage } = selectionState.inprogress;
  const { page: pendingPage, perPage: pendingPerPage } = selectionState.pending;

  const [doneLoading, setDoneLoading] = useState(!!(progressCount || pendingCount));
  // re-render on resize to reposition the onboarding tooltip anchored to the list
  useWindowSize();

  const currentRefreshDeploymentLength = useRef(refreshDeploymentsLength);
  const inprogressRef = useRef<HTMLDivElement>(null);
  const dynamicTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // deploymentStatus = <inprogress|pending>
  const refreshDeployments = useCallback(
    (deploymentStatus: DeploymentByStatusKey): Promise<void> => {
      const { page, perPage } = selectionState[deploymentStatus];
      return (
        dispatch(getDeploymentsByStatus({ status: deploymentStatus, page, perPage }))
          .unwrap()
          .then(({ total, deploymentIds }) => {
            if (total && !deploymentIds.length) {
              return refreshDeployments(deploymentStatus);
            }
          })
          // the store already notifies about the error, ignoring it here keeps the refresh cycle going
          .catch(() => undefined)
          .finally(() => setDoneLoading(true))
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dispatch, pendingPage, pendingPerPage, progressPage, progressPerPage]
  );

  const setupDeploymentsRefresh = useCallback(
    (refreshLength = currentRefreshDeploymentLength.current) => {
      const tasks = [refreshDeployments(DEPLOYMENT_STATES.inprogress), refreshDeployments(DEPLOYMENT_STATES.pending)];
      if (!onboardingState.complete && !pastDeploymentsCount) {
        // retrieve past deployments outside of the regular refresh cycle to not change the selection state for past deployments
        dispatch(getDeploymentsByStatus({ status: DEPLOYMENT_STATES.finished, page: 1, perPage: 1, shouldSelect: false }));
      }
      return Promise.all(tasks)
        .then(() => {
          currentRefreshDeploymentLength.current = Math.min(refreshDeploymentsLength, refreshLength * 2);
          clearTimeout(dynamicTimer.current);
          dynamicTimer.current = setTimeout(setupDeploymentsRefresh, currentRefreshDeploymentLength.current);
        })
        .finally(() => setDoneLoading(true));
    },
    [dispatch, onboardingState.complete, pastDeploymentsCount, refreshDeployments]
  );

  useEffect(
    () => () => {
      clearTimeout(dynamicTimer.current);
    },
    []
  );

  useEffect(() => {
    clearTimeout(dynamicTimer.current);
    setupDeploymentsRefresh(minimalRefreshDeploymentsLength);
    return () => {
      clearTimeout(dynamicTimer.current);
    };
  }, [pendingCount, setupDeploymentsRefresh]);

  useEffect(() => {
    clearTimeout(dynamicTimer.current);
    setupDeploymentsRefresh();
    return () => {
      clearTimeout(dynamicTimer.current);
    };
  }, [progressPage, progressPerPage, pendingPage, pendingPerPage, setupDeploymentsRefresh]);

  const onChangePage = (state: DeploymentByStatusKey) => (page: number) => dispatch(setDeploymentsState({ [state]: { page } }));
  const onChangeRowsPerPage = (state: DeploymentByStatusKey) => (perPage: number) => dispatch(setDeploymentsState({ [state]: { page: 1, perPage } }));

  let onboardingComponent = null;
  if (!onboardingState.complete && inprogressRef.current) {
    const anchor = {
      left: inprogressRef.current.offsetLeft + (inprogressRef.current.offsetWidth / 100) * 90,
      top: inprogressRef.current.offsetTop + inprogressRef.current.offsetHeight
    };
    onboardingComponent = getOnboardingComponentFor(onboardingSteps.DEPLOYMENTS_INPROGRESS, onboardingState, { anchor });
  }
  const props = { ...remainder, devices, idAttribute, isEnterprise };
  return doneLoading ? (
    <div className="fadeIn">
      {!!progress.length && (
        <div className="margin-top margin-bottom-large">
          <Typography className="margin-bottom" variant="subtitle1">
            In progress now
          </Typography>
          <DeploymentsList
            {...props}
            count={progressCount}
            items={progress}
            page={progressPage}
            pageSize={progressPerPage}
            rootRef={inprogressRef}
            onChangeRowsPerPage={onChangeRowsPerPage(DEPLOYMENT_STATES.inprogress)}
            onChangePage={onChangePage(DEPLOYMENT_STATES.inprogress)}
            type={DEPLOYMENT_STATES.inprogress}
          />
        </div>
      )}
      {!!onboardingComponent && onboardingComponent}
      {!!pending.length && (
        <Paper variant="outlined" className="margin-top margin-bottom-large padding">
          <Typography variant="subtitle1">Pending</Typography>
          <DeploymentsList
            {...props}
            count={pendingCount}
            items={pending}
            page={pendingPage}
            pageSize={pendingPerPage}
            onChangeRowsPerPage={onChangeRowsPerPage(DEPLOYMENT_STATES.pending)}
            onChangePage={onChangePage(DEPLOYMENT_STATES.pending)}
            type={DEPLOYMENT_STATES.pending}
          />
        </Paper>
      )}
      {!(progressCount || pendingCount) && (
        <div className="dashboard-placeholder">
          <Typography>Pending and ongoing deployments will appear here.</Typography>
          {canDeploy && (
            <Typography>
              <Link component="span" className="clickable" onClick={createClick}>
                Create a deployment
              </Link>{' '}
              to get started
            </Typography>
          )}
        </div>
      )}
    </div>
  ) : (
    <Loader show={doneLoading} />
  );
};

export default Progress;
