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

import { AutoAwesomeOutlined as AutoAwesomeIcon, Edit as EditIcon } from '@mui/icons-material';
import { Alert, AlertTitle, Button, Checkbox, FormControlLabel, Typography, outlinedInputClasses } from '@mui/material';
import { makeStyles } from 'tss-react/mui';

import { ConfirmModal } from '@northern.tech/common-ui/ConfirmModal';
import { DOCSTIPS, DocsTextLink } from '@northern.tech/common-ui/DocsLink';
import EnterpriseNotification from '@northern.tech/common-ui/EnterpriseNotification';
import { Link } from '@northern.tech/common-ui/Link';
import { SettingsItem, ToggleSettingsItem, settingsFieldWidths } from '@northern.tech/common-ui/SettingsItem';
import { SettingsSection } from '@northern.tech/common-ui/SettingsSection';
import { SupportLink } from '@northern.tech/common-ui/SupportLink';
import { NumberField } from '@northern.tech/common-ui/forms/NumberField';
import { Select } from '@northern.tech/common-ui/forms/Select';
import { BENEFITS, DEVICE_ONLINE_CUTOFF, TIMEOUTS, alertChannels, settingsKeys } from '@northern.tech/store/constants';
import {
  getDeviceIdentityAttributes,
  getFeatures,
  getGlobalSettings as getGlobalSettingsSelector,
  getIdAttribute,
  getIsPreview,
  getOfflineThresholdSettings,
  getOrganization,
  getTenantCapabilities,
  getUserCapabilities,
  getUserRoles
} from '@northern.tech/store/selectors';
import { useAppDispatch, useAppSelector } from '@northern.tech/store/store';
import { changeNotificationSetting, getDeviceAttributes, getGlobalSettings, saveGlobalSettings } from '@northern.tech/store/thunks';
import type { Scope } from '@northern.tech/types/MenderTypes';
import { useDebounce } from '@northern.tech/utils/debouncehook';

import { maxDeploymentRetries } from '../deployments/constants';
import ArtifactGenerationSettings from './ArtifactGeneration';

const maxOfflineIntervalDays = 1000;

const searchBlogPostLink = (
  <Link href="https://mender.io/blog/simpler-more-predictable-device-search-in-the-mender-ui">Read about the new search and what changed</Link>
);

const useStyles = makeStyles()(() => ({
  formWrapper: { display: 'flex', flexDirection: 'column' },
  offlineThresholdInput: { [`& .${outlinedInputClasses.root}`]: { width: settingsFieldWidths.small } }
}));

type DisplayableAttribute = {
  label: string;
  scope: Scope;
  value: string;
};

interface IdAttributeSelectionProps {
  attributes: DisplayableAttribute[];
  onSave: (attribute: { attribute: string; scope: Scope }) => void;
  selectedAttribute?: string;
}

export const IdAttributeSelection = ({ attributes, onSave, selectedAttribute = '' }: IdAttributeSelectionProps) => {
  const onChangeIdAttribute = ({ target: { value } }: { target: { value: string } }) => {
    const match = attributes.find(attr => attr.value === value);
    if (match) {
      onSave({ attribute: value, scope: match.scope });
    }
  };

  return (
    <SettingsItem
      title="Device identity attribute"
      description={
        <>
          Choose a device identity attribute to represent the devices throughout the UI.{' '}
          <DocsTextLink id={DOCSTIPS.deviceIdentity.id} typographyProps={{ variant: 'body2' }}>
            Learn how to add custom identity attributes.
          </DocsTextLink>
        </>
      }
      secondary={
        <Select
          className="margin-top-x-small"
          labelAttribute="label"
          onChange={onChangeIdAttribute}
          options={attributes}
          selectionAttribute="value"
          value={selectedAttribute}
        />
      }
    />
  );
};

export const GlobalSettings = () => {
  const dispatch = useAppDispatch();
  const attributes = useAppSelector(getDeviceIdentityAttributes) as DisplayableAttribute[];
  const { isAdmin } = useAppSelector(getUserRoles);
  const notificationChannelSettings = useAppSelector(state => state.monitor.settings.global.channels);
  const offlineThresholdSettings = useAppSelector(getOfflineThresholdSettings);
  const { attribute: selectedAttribute } = useAppSelector(getIdAttribute);
  const settings = useAppSelector(getGlobalSettingsSelector);
  const tenantCapabilities = useAppSelector(getTenantCapabilities);
  const userCapabilities = useAppSelector(getUserCapabilities);
  // settings & the deployments API store retries; the UI presents attempts = retries + 1
  const persistedAttempts = Number(settings.retries ?? 0) + 1;
  const [channelSettings, setChannelSettings] = useState(notificationChannelSettings);
  const [currentInterval, setCurrentInterval] = useState<number | null>(offlineThresholdSettings.interval);
  const [currentAttempts, setCurrentAttempts] = useState<number | null>(persistedAttempts);
  const [showDeltaConfig, setShowDeltaConfig] = useState(false);
  const [showSearchConfirmation, setShowSearchConfirmation] = useState(false);
  const debouncedOfflineThreshold = useDebounce(currentInterval, TIMEOUTS.threeSeconds);
  const debouncedAttempts = useDebounce(currentAttempts, TIMEOUTS.threeSeconds);
  const timer = useRef(false);
  const { classes } = useStyles();
  const { aiFeatures = {}, needsDeploymentConfirmation = false, useLegacySearch = false } = settings;
  const { enabled: isAiEnabled, trainingEnabled: isAiTrainingEnabled } = aiFeatures;
  const { hasMonitor, isEnterprise } = tenantCapabilities;
  const { canManageReleases, canManageUsers } = userCapabilities;
  const { trial: isTrial = true } = useAppSelector(getOrganization);
  const { hasDelta: hasDeltaArtifactGeneration } = useAppSelector(state => state.deployments.config) ?? {};
  const { hasAiEnabled, hasMultitenancy, isHosted } = useAppSelector(getFeatures);
  const isPreview = useAppSelector(getIsPreview);
  const canPersistSettings = window.sessionStorage.getItem(settingsKeys.initialized) && timer.current && canManageUsers;

  const isValidInterval = (value: number | null): value is number => value != null && value > 0 && value <= maxOfflineIntervalDays;
  const intervalErrorText = isValidInterval(currentInterval) ? '' : 'Please enter a valid number between 1 and 1000.';
  const dispatchedSaveGlobalSettings = useCallback((...args) => dispatch(saveGlobalSettings(...args)), [dispatch]);

  useEffect(() => {
    setChannelSettings(notificationChannelSettings);
  }, [notificationChannelSettings]);

  useEffect(() => {
    setCurrentInterval(offlineThresholdSettings.interval);
  }, [offlineThresholdSettings.interval]);

  useEffect(() => {
    setCurrentAttempts(persistedAttempts);
  }, [persistedAttempts]);

  useEffect(() => {
    if (!canPersistSettings || !isValidInterval(debouncedOfflineThreshold) || debouncedOfflineThreshold === offlineThresholdSettings.interval) {
      return;
    }
    dispatchedSaveGlobalSettings({ offlineThreshold: { interval: debouncedOfflineThreshold, intervalUnit: DEVICE_ONLINE_CUTOFF.intervalName }, notify: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPersistSettings, debouncedOfflineThreshold, dispatchedSaveGlobalSettings]);

  useEffect(() => {
    if (!canPersistSettings || debouncedAttempts == null || debouncedAttempts < 1 || debouncedAttempts === persistedAttempts) {
      return;
    }
    dispatchedSaveGlobalSettings({ retries: Number(debouncedAttempts) - 1, notify: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPersistSettings, debouncedAttempts, dispatchedSaveGlobalSettings]);

  useEffect(() => {
    dispatch(getGlobalSettings());
    dispatch(getDeviceAttributes());
  }, [dispatch]);

  useEffect(() => {
    const initTimer = setTimeout(() => (timer.current = true), TIMEOUTS.fiveSeconds);
    return () => {
      clearTimeout(initTimer);
    };
  }, []);

  const saveAttributeSetting = idAttribute => dispatchedSaveGlobalSettings({ id_attribute: idAttribute, notify: true });

  const onNotificationSettingsClick = useCallback(
    channel => {
      const checked = channelSettings[channel].enabled;
      setChannelSettings({ ...channelSettings, [channel]: { enabled: !checked } });
      dispatch(changeNotificationSetting({ enabled: !checked, channel }));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(channelSettings), dispatch]
  );

  const onChangeOfflineInterval = (value: number | null) => setCurrentInterval(value);

  const toggleDeploymentConfirmation = () => dispatchedSaveGlobalSettings({ needsDeploymentConfirmation: !needsDeploymentConfirmation });

  const toggleLegacySearch = () => dispatchedSaveGlobalSettings({ useLegacySearch: !useLegacySearch });

  const onConfirmSearchChange = () => {
    toggleLegacySearch();
    setShowSearchConfirmation(false);
  };

  const onEditDeltaClick = () => setShowDeltaConfig(true);

  const onToggleAiClick = current =>
    dispatchedSaveGlobalSettings({ aiFeatures: { ...aiFeatures, enabled: !current, trainingEnabled: aiFeatures.trainingEnabled || !current } });

  const onToggleAiTrainingClick = ({ target: { checked } }) => dispatchedSaveGlobalSettings({ aiFeatures: { ...aiFeatures, trainingEnabled: checked } });

  return (
    <SettingsSection title="Global settings">
      <Typography variant="body2">Global settings are applied organization-wide. Modifying these settings will affect all users.</Typography>
      <div className={classes.formWrapper}>
        <IdAttributeSelection attributes={attributes} onSave={saveAttributeSetting} selectedAttribute={selectedAttribute} />
        {canManageUsers && (
          <ToggleSettingsItem
            title="Deployments confirmation"
            description="Always require confirmation on deployment creation."
            onClick={toggleDeploymentConfirmation}
            checked={needsDeploymentConfirmation}
          />
        )}
        {canManageUsers && (
          <SettingsItem
            title="Default update attempts"
            description="Set the default number of times each device will attempt an update. This can be overridden when creating a new deployment."
            secondary={
              <NumberField
                allowOutOfRange={false}
                min={1}
                max={maxDeploymentRetries}
                className={`margin-top-x-small ${classes.offlineThresholdInput}`}
                onValueChange={setCurrentAttempts}
                showSteps
                value={currentAttempts}
              />
            }
          />
        )}
        {canManageReleases && (
          <SettingsItem
            title={
              <div className="flexbox align-items-center">
                <Typography variant="subtitle1">Delta Artifacts generation</Typography>
                <EnterpriseNotification className="margin-left-small" id={BENEFITS.deltaGeneration.id} />
              </div>
            }
            secondary={
              <Button
                className="margin-top-x-small"
                disabled={!(isEnterprise && hasDeltaArtifactGeneration)}
                onClick={onEditDeltaClick}
                variant="text"
                endIcon={<EditIcon />}
              >
                Edit configuration
              </Button>
            }
            notification={
              !isEnterprise &&
              (isHosted ? (
                <Typography className="margin-top-small" variant="body2">
                  Automatic delta artifacts generation is not enabled in your account. If you want to start using this feature,{' '}
                  <SupportLink variant="ourTeam" />
                  {hasMultitenancy && (
                    <>
                      {' '}
                      or <Link to="/subscription">upgrade</Link>
                      {isTrial ? '' : ' to Mender Enterprise'}
                    </>
                  )}
                  .
                </Typography>
              ) : (
                <Typography className="margin-top-small" variant="body2">
                  Automatic delta artifacts generation is not enabled. If you want to start using this feature, <SupportLink variant="salesTeam" />.
                </Typography>
              ))
            }
          />
        )}
        {isAdmin &&
          hasMonitor &&
          Object.keys(alertChannels).map(channel => (
            <ToggleSettingsItem
              key={channel}
              checked={channelSettings[channel].enabled}
              onClick={() => onNotificationSettingsClick(channel)}
              title={`${channel} notifications`}
              description={`${channel} notifications for deployment and monitoring issues for all users.`}
            />
          ))}
        <SettingsItem
          title="Offline threshold"
          description='Choose how long (days) a device can go without reporting to the server before it is considered "offline".'
          secondary={
            <NumberField
              min={1}
              max={maxOfflineIntervalDays}
              className={classes.offlineThresholdInput}
              onValueChange={onChangeOfflineInterval}
              showSteps
              error={!!intervalErrorText}
              value={currentInterval}
              helperText={intervalErrorText}
            />
          }
        />
        {(isPreview || hasAiEnabled) && (
          <ToggleSettingsItem
            checked={isAiEnabled}
            onClick={() => onToggleAiClick(isAiEnabled)}
            title={
              <div className="flexbox align-items-center">
                <AutoAwesomeIcon className="margin-right-x-small" fontSize="small" color={isAiEnabled ? 'secondary' : 'inherit'} />
                <Typography variant="subtitle1">AI features (experimental)</Typography>
              </div>
            }
            description="Enable AI features for all users. We'll try to remove any sensitive details, such as URLs and timestamps, before sending your data for AI analysis. AI features are rate limited to 10 requests per day."
            secondary={
              <>
                <FormControlLabel
                  control={
                    <Checkbox
                      key={`aiEnabled-${isAiTrainingEnabled}`}
                      disabled={!isAiEnabled}
                      checked={isAiTrainingEnabled}
                      onChange={onToggleAiTrainingClick}
                    />
                  }
                  label="Allow us to use data for training"
                />
                <Typography variant="body2">This allows us to enhance the responses you get, collect your feedback, and refine the AI model.</Typography>
              </>
            }
          />
        )}
        <ToggleSettingsItem
          title="Use legacy search"
          description={
            <div className="flexbox column gap-x-small">
              {useLegacySearch && (
                <Alert severity="warning">
                  Legacy search is currently <b>enabled</b> for all users in your organization.
                </Alert>
              )}
              Switch device search back to the previous search engine for everyone in your organization. Legacy search is less accurate and will be removed in a
              future release.
              {searchBlogPostLink}
            </div>
          }
          onClick={() => setShowSearchConfirmation(true)}
          checked={useLegacySearch}
        />
        <ConfirmModal
          header={useLegacySearch ? 'Switch back to the new search?' : 'Switch to legacy search for everyone?'}
          maxWidth="sm"
          description={
            <div className="flexbox column gap-small">
              {useLegacySearch ? (
                <Typography variant="body1">Everyone in your organization will use the new device search based on device identity attributes.</Typography>
              ) : (
                <>
                  <Typography variant="body1">
                    This changes device search for every user in your organization, not just you. Do you want to continue?
                  </Typography>
                  <Alert severity="warning">
                    <AlertTitle>Legacy search is being phased out</AlertTitle>
                    It&apos;s less accurate than the new search and can return incomplete or incorrect results, but it may have been part of your previous
                    workflows. Use it for now if the new search doesn&apos;t cover them yet. It will be removed in a future release.
                  </Alert>
                </>
              )}
              {searchBlogPostLink}
            </div>
          }
          confirmButtonText={`Switch to ${useLegacySearch ? 'new' : 'legacy'} search`}
          isDanger={false}
          open={showSearchConfirmation}
          close={() => setShowSearchConfirmation(false)}
          onConfirm={onConfirmSearchChange}
        />
      </div>
      <ArtifactGenerationSettings open={showDeltaConfig} onClose={() => setShowDeltaConfig(false)} />
    </SettingsSection>
  );
};
