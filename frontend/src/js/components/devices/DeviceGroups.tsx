// Copyright 2018 Northern.tech AS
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
import { useLocation, useParams } from 'react-router';

import { Alert, Button, Chip, Typography } from '@mui/material';
import { makeStyles } from 'tss-react/mui';

import { ConfirmModal } from '@northern.tech/common-ui/ConfirmModal';
import { getDeviceIdentityText } from '@northern.tech/common-ui/DeviceIdentity';
import Link from '@northern.tech/common-ui/Link';
import PageTitle from '@northern.tech/common-ui/PageTitle';
import storeActions from '@northern.tech/store/actions';
import {
  ALL_DEVICES,
  ALL_DEVICE_STATES,
  DEVICE_FILTERING_OPTIONS,
  DEVICE_STATES,
  SORTING_OPTIONS,
  TIMEOUTS,
  UNGROUPED_GROUP,
  emptyFilter,
  onboardingSteps
} from '@northern.tech/store/constants';
import { useLocationParams } from '@northern.tech/store/liststatehook';
import {
  getDeviceById,
  getDeviceCountsByStatus,
  getDeviceFilters,
  getDeviceListState,
  getGroups as getGroupsSelector,
  getIdAttribute,
  getIsEnterprise,
  getOnboardingState,
  getSelectedGroupInfo,
  getSortedFilteringAttributes,
  getTenantCapabilities,
  getUserCapabilities
} from '@northern.tech/store/selectors';
import { useAppDispatch, useAppSelector } from '@northern.tech/store/store';
import {
  addDynamicGroup,
  addStaticGroup,
  getDynamicGroup,
  getTestDeviceCount,
  removeDevicesFromGroup,
  removeDynamicGroup,
  removeStaticGroup,
  selectGroup,
  setDeviceListState,
  setOfflineThreshold,
  updateDynamicGroup
} from '@northern.tech/store/thunks';
import { ATTRIBUTE_SCOPES } from '@northern.tech/utils/constants';
import { toggle } from '@northern.tech/utils/helpers';

import { getOnboardingComponentFor } from '../../utils/onboardingManager';
import AuthorizedDevices from './AuthorizedDevices';
import DeviceStatusNotification from './DeviceStatusNotification';
import Groups from './Groups';
import { DeviceIdentityDialog } from './dialogs/DeviceIdentityDialog';
import PreauthDialog, { DeviceLimitWarning } from './dialogs/PreauthDialog';
import CreateDynamicGroup from './group-management/CreateDynamicGroup';
import CreateGroup from './group-management/CreateGroup';
import CreateGroupExplainer from './group-management/CreateGroupExplainer';
import DeviceAdditionWidget from './widgets/DeviceAdditionWidget';

const { setDeviceFilters, setShowConnectingDialog, setSnackbar } = storeActions;

const deviceStateTitles = {
  [ALL_DEVICE_STATES]: 'All',
  [DEVICE_STATES.accepted]: 'Accepted',
  [DEVICE_STATES.pending]: 'Pending',
  [DEVICE_STATES.preauth]: 'Preauthorized',
  [DEVICE_STATES.rejected]: 'Rejected'
};

const useStyles = makeStyles()(theme => ({
  container: {
    '&.tab-container': {
      marginLeft: theme.spacing(-4),
      marginTop: theme.spacing(-4),
      height: `calc(100% + ${theme.spacing(4)})`,
      paddingTop: 0,
      [theme.breakpoints.up('xl')]: {
        marginLeft: 'inherit'
      }
    }
  },
  header: {
    display: 'grid',
    gridTemplateColumns: '1fr max-content',
    alignItems: 'center',
    columnGap: theme.spacing(2),
    marginBottom: theme.spacing(3)
  }
}));

export const DeviceGroups = () => {
  const [createGroupExplanation, setCreateGroupExplanation] = useState(false);
  const [fromFilters, setFromFilters] = useState(false);
  const [showGroupDialog, setShowGroupDialog] = useState(false);
  const [openIdDialog, setOpenIdDialog] = useState(false);
  const [openPreauth, setOpenPreauth] = useState(false);
  const [removeGroup, setRemoveGroup] = useState('');
  const [groupRemoved, setGroupRemoved] = useState('');
  const [tmpDevices, setTmpDevices] = useState([]);
  const deviceConnectionRef = useRef();
  const { status: statusParam } = useParams();

  const { groupCount, selectedGroup, groupFilters = [] } = useAppSelector(getSelectedGroupInfo);
  const filteringAttributes = useAppSelector(getSortedFilteringAttributes);
  const userCapabilities = useAppSelector(getUserCapabilities);
  const tenantCapabilities = useAppSelector(getTenantCapabilities);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { groupNames, ...groupsByType } = useAppSelector(getGroupsSelector);
  const deviceListState = useAppSelector(getDeviceListState);
  const filters = useAppSelector(getDeviceFilters);
  const { accepted: acceptedCount, pending: pendingCount } = useAppSelector(getDeviceCountsByStatus);
  const showDeviceConnectionDialog = useAppSelector(state => state.users.showConnectDeviceDialog);
  const onboardingState = useAppSelector(getOnboardingState);
  const isEnterprise = useAppSelector(getIsEnterprise);
  const dispatch = useAppDispatch();
  const isInitialized = useRef(false);
  const location = useLocation();
  const { classes } = useStyles();
  const { canManageDevices } = userCapabilities;

  const [locationParams, setLocationParams, { shouldInitializeFromUrl }] = useLocationParams('devices', {
    filteringAttributes,
    filters,
    defaults: { sort: { direction: SORTING_OPTIONS.desc } }
  });

  const { refreshTrigger, selectedId, state: selectedState } = deviceListState;
  const selectedDevice = useAppSelector(state => getDeviceById(state, selectedId));
  const idAttribute = useAppSelector(getIdAttribute);

  useEffect(() => {
    dispatch(getTestDeviceCount());
  }, [dispatch]);

  useEffect(() => {
    if (!isInitialized.current) {
      return;
    }
    setLocationParams({ pageState: deviceListState, filters, selectedGroup });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    deviceListState.detailsTab,
    deviceListState.page,
    deviceListState.perPage,
    deviceListState.selectedIssues,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    JSON.stringify(deviceListState.sort),
    selectedId,
    filters,
    selectedGroup,
    selectedState,
    setLocationParams
  ]);

  useEffect(() => {
    if (shouldInitializeFromUrl) {
      // set isInitialized ref to false when location changes, otherwise when you go back setLocationParams will be set with a duplicate item
      isInitialized.current = false;
    }
  }, [shouldInitializeFromUrl, location.key]);

  useEffect(() => {
    if (!locationParams.groupId) {
      return;
    }
    dispatch(getDynamicGroup(locationParams.groupId))
      .unwrap()
      .catch(error => {
        if (error.message && error.message.includes('404')) {
          // Remove group selection in case group is removed / modified
          dispatch(selectGroup({ group: locationParams.groupId }));
          setGroupRemoved(locationParams.groupName);
        }
      });
  }, [locationParams.groupId, dispatch, locationParams.groupName]);

  useEffect(() => {
    if (!location.state?.internal && (isInitialized.current || !shouldInitializeFromUrl)) {
      isInitialized.current = true;
    }
    const { groupName, filters = [], id = [], ...remainder } = locationParams;
    const { hasFullFiltering } = tenantCapabilities;
    if (groupName) {
      if (groupName != selectedGroup) {
        dispatch(selectGroup({ group: groupName, filters }));
      }
    } else if (filters.length) {
      // dispatch setDeviceFilters even when filters are empty, otherwise filter will not be reset
      dispatch(setDeviceFilters(filters));
    } else if (selectedGroup) {
      dispatch(selectGroup({ group: '' }));
    }
    // preset selectedIssues and selectedId with empty values, in case if remain properties are missing them
    const listState = { ...remainder };
    if (statusParam && (Object.values(DEVICE_STATES).some(state => state === statusParam) || statusParam === 'any')) {
      listState.state = statusParam;
    }

    if (id.length === 1 && Boolean(locationParams.open)) {
      listState.selectedId = id[0];
    } else if (id.length && hasFullFiltering) {
      dispatch(
        setDeviceFilters([...filters, { ...emptyFilter, key: 'id', operator: DEVICE_FILTERING_OPTIONS.$in.key, scope: ATTRIBUTE_SCOPES.inventory, value: id }])
      );
    }
    dispatch(setDeviceListState(listState)).then(() => {
      if (isInitialized.current) {
        return;
      }
      isInitialized.current = true;
      dispatch(setDeviceListState({ shouldSelectDevices: true, forceRefresh: true }));
      dispatch(setOfflineThreshold());
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch, JSON.stringify(tenantCapabilities), JSON.stringify(locationParams), statusParam, shouldInitializeFromUrl, location.state?.internal]);

  /*
   * Groups
   */
  const removeCurrentGroup = () => {
    const isDynamic = groupsByType.dynamic.some(({ groupId }) => groupId === removeGroup);
    const request = isDynamic ? dispatch(removeDynamicGroup(removeGroup)) : dispatch(removeStaticGroup(removeGroup));
    return request.catch(console.log);
  };

  // Edit groups from device selection
  const addDevicesToGroup = tmpDevices => {
    // (save selected devices in state, open dialog)
    setTmpDevices(tmpDevices);
    setShowGroupDialog(true);
  };

  const createGroupFromDialog = (devices, group) => {
    const request = fromFilters ? dispatch(addDynamicGroup({ groupName: group, filterPredicates: filters })) : dispatch(addStaticGroup({ group, devices }));
    return request.unwrap().then(() => {
      const successMessage = 'The group was updated successfully';
      if (group === selectedGroup) {
        dispatch(setSnackbar(successMessage));
      } else {
        dispatch(
          setSnackbar({
            action: (
              <Button component={Link} to={`/devices?inventory=group:eq:${group}`}>
                View group
              </Button>
            ),
            autoHideDuration: TIMEOUTS.fiveSeconds,
            message: successMessage,
            preventClickToCopy: true
          })
        );
      }
      // reached end of list
      setCreateGroupExplanation(false);
      setShowGroupDialog(false);
      setFromFilters(false);
    });
  };

  const updateGroupFromDialog = (groupName, filters) => dispatch(updateDynamicGroup({ groupName, filterPredicates: filters })).unwrap();

  const onGroupClick = ({ asNewGroup = false } = {}) => {
    setShowGroupDialog(true);
    setFromFilters(asNewGroup);
    setTmpDevices([]);
  };

  const onRemoveDevicesFromGroup = devices => {
    const isGroupRemoval = devices.length >= groupCount;
    let request;
    if (isGroupRemoval) {
      request = dispatch(removeStaticGroup(selectedGroup));
    } else {
      request = dispatch(removeDevicesFromGroup({ group: selectedGroup, deviceIds: devices }));
    }
    return request.catch(console.log);
  };

  const openSettingsDialog = () => setOpenIdDialog(toggle);

  const onCreateGroupClose = () => {
    setShowGroupDialog(false);
    setFromFilters(false);
    setTmpDevices([]);
  };

  const onPreauthSaved = addMore => {
    setOpenPreauth(!addMore);
    dispatch(setDeviceListState({ page: 1, refreshTrigger: !refreshTrigger }));
  };

  const onShowDeviceStateClick = state => {
    dispatch(selectGroup());
    dispatch(setDeviceListState({ state, page: 1, filterSelection: undefined }));
  };

  const onGroupSelect = groupName => {
    setGroupRemoved('');
    dispatch(selectGroup({ group: groupName }));
    dispatch(setDeviceListState({ page: 1, refreshTrigger: !refreshTrigger, selection: [], filterSelection: undefined }));
  };

  const changeLocation = useCallback(
    (newLocation: string) => {
      isInitialized.current = false;
      setLocationParams({ pageState: { ...deviceListState, state: newLocation }, filters, selectedGroup });
    },
    [setLocationParams, deviceListState, filters, selectedGroup]
  );

  let onboardingComponent;
  if (deviceConnectionRef.current && !(pendingCount || acceptedCount)) {
    const anchor = { top: deviceConnectionRef.current.offsetTop + deviceConnectionRef.current.offsetHeight / 2, left: deviceConnectionRef.current.offsetLeft };
    onboardingComponent = getOnboardingComponentFor(
      onboardingSteps.DEVICES_DELAYED_ONBOARDING,
      onboardingState,
      { anchor, place: 'left' },
      onboardingComponent
    );
  }
  const groupTitle = selectedGroup === UNGROUPED_GROUP.id ? UNGROUPED_GROUP.name : selectedGroup && decodeURIComponent(selectedGroup);
  const pageTitleSegments = [deviceStateTitles[selectedState], groupTitle, 'Devices'];
  let deviceIdentifier = getDeviceIdentityText({ device: selectedDevice, idAttribute });
  if (selectedDevice.id && deviceIdentifier === '-') {
    deviceIdentifier = `${selectedDevice.id.substring(0, 6)}...`;
  }
  return (
    <>
      <PageTitle segments={selectedDevice.id ? [deviceIdentifier, ...pageTitleSegments] : pageTitleSegments} />
      <div className={`tab-container with-sub-panels ${classes.container}`}>
        <div className="leftFixed">
          <div className={`${classes.header} margin-top margin-left-small`}>
            <Typography variant="h5">Devices</Typography>
          </div>
          <Groups
            acceptedCount={acceptedCount}
            changeGroup={onGroupSelect}
            groups={groupsByType}
            canRemoveGroups={canManageDevices}
            onRemoveGroup={setRemoveGroup}
            openGroupDialog={setCreateGroupExplanation}
            selectedGroup={selectedGroup}
          />
        </div>
        <div className="rightFluid relative">
          {!!pendingCount && !selectedGroup && selectedState !== DEVICE_STATES.pending && !groupRemoved ? (
            <DeviceStatusNotification deviceCount={pendingCount} state={DEVICE_STATES.pending} onClick={onShowDeviceStateClick} />
          ) : groupRemoved ? (
            <Alert className="margin-bottom-small" severity="warning">
              Group <i>{groupRemoved}</i> was removed or changed
            </Alert>
          ) : (
            <div />
          )}
          <div className={classes.header}>
            <div className="flexbox align-items-center">
              <Typography variant="h6">{groupTitle || ALL_DEVICES}</Typography>
              {selectedGroup && selectedGroup !== UNGROUPED_GROUP.id && (
                <Chip className="margin-left-small" label={groupFilters.length ? 'Dynamic' : 'Static'} size="small" />
              )}
            </div>
            {canManageDevices && (
              <DeviceAdditionWidget
                onConnectClick={() => dispatch(setShowConnectingDialog(true))}
                onPreauthClick={setOpenPreauth}
                userCapabilities={userCapabilities}
                innerRef={deviceConnectionRef}
              />
            )}
            {onboardingComponent}
          </div>
          <DeviceLimitWarning />
          <AuthorizedDevices
            changeLocation={changeLocation}
            addDevicesToGroup={addDevicesToGroup}
            onGroupClick={onGroupClick}
            onPreauthClick={setOpenPreauth}
            openSettingsDialog={openSettingsDialog}
            removeDevicesFromGroup={onRemoveDevicesFromGroup}
            showsDialog={showDeviceConnectionDialog || !!removeGroup || showGroupDialog || createGroupExplanation || openIdDialog || openPreauth}
          />
        </div>
        <ConfirmModal
          open={!!removeGroup}
          close={() => setRemoveGroup('')}
          header="Delete group?"
          description={
            <>
              <Typography>
                The device group <b>{removeGroup}</b> will be deleted from the list for all users. This will not affect any active or scheduled deployments to
                the devices in this group.
              </Typography>
              <Typography className="margin-top-small">
                The devices will remain connected and visible under <b>All devices</b>. Are you sure you want to continue?
              </Typography>
            </>
          }
          confirmButtonText="Delete group"
          onConfirm={removeCurrentGroup}
        />
        {showGroupDialog && (
          <>
            {tmpDevices.length ? (
              <CreateGroup addListOfDevices={createGroupFromDialog} selectedDevices={tmpDevices} onClose={onCreateGroupClose} />
            ) : fromFilters ? (
              <CreateDynamicGroup onClose={onCreateGroupClose} onCreate={group => createGroupFromDialog(tmpDevices, group)} />
            ) : (
              <ConfirmModal
                open
                close={onCreateGroupClose}
                onConfirm={() => updateGroupFromDialog(selectedGroup, filters)}
                header="Save the changes?"
                isDanger={false}
                description={
                  <>
                    Updated filter rules apply to <b>new deployments only</b>. Active deployments won&apos;t change. Do you want to continue?
                  </>
                }
              />
            )}
          </>
        )}
        {createGroupExplanation && <CreateGroupExplainer isEnterprise={isEnterprise} onClose={() => setCreateGroupExplanation(false)} />}
        <DeviceIdentityDialog open={openIdDialog} onClose={openSettingsDialog} />
        {openPreauth && <PreauthDialog onSubmit={onPreauthSaved} onCancel={() => setOpenPreauth(false)} />}
      </div>
    </>
  );
};

export default DeviceGroups;
