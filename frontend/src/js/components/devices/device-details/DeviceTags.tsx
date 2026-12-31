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
import { useState } from 'react';

import { Button, Typography } from '@mui/material';

import { EditButton } from '@northern.tech/common-ui/Confirm';
import { ContentSection } from '@northern.tech/common-ui/ContentSection';
import { TwoColumnData } from '@northern.tech/common-ui/TwoColumnData';
import type { HelptipProps, InputHelptip, KeyValuePairs } from '@northern.tech/common-ui/forms/KeyValueEditor';
import KeyValueEditor from '@northern.tech/common-ui/forms/KeyValueEditor';
import { useAppDispatch } from '@northern.tech/store/store';
import { getDeviceAttributes, setDeviceTags } from '@northern.tech/store/thunks';

import Tracking from '../../../tracking';
import { HELPTOOLTIPS } from '../../helptips/HelpTooltips';
import { MenderHelpTooltip } from '../../helptips/MenderTooltip';
import type { DeviceTabProps } from './types';

const NameTipComponent = ({ className }: HelptipProps) => <MenderHelpTooltip className={className} id={HELPTOOLTIPS.nameTagTip.id} />;

const configHelpTipsMap: Record<string, InputHelptip> = {
  name: { component: NameTipComponent }
};

type DeviceTagsProps = Pick<DeviceTabProps, 'device' | 'setSnackbar' | 'userCapabilities'>;

export const DeviceTags = ({ device, setSnackbar, userCapabilities }: DeviceTagsProps) => {
  const { canWriteDevices } = userCapabilities;
  const [changedTags, setChangedTags] = useState<KeyValuePairs>({});
  const [editableTags, setEditableTags] = useState<KeyValuePairs>();
  const [isEditDisabled, setIsEditDisabled] = useState(!canWriteDevices);
  const [isEditing, setIsEditing] = useState(false);
  const dispatch = useAppDispatch();

  const { tags = {} } = device;
  const hasTags = !!Object.keys(tags).length;

  const onCancel = () => {
    setIsEditing(false);
    setChangedTags(tags);
  };

  const onStartEdit = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setEditableTags(tags);
    setChangedTags(tags);
    setIsEditing(true);
  };

  const onSubmit = () => {
    Tracking.event({ category: 'devices', action: 'modify_tags' });
    setIsEditDisabled(true);
    return dispatch(setDeviceTags({ deviceId: device.id, tags: changedTags }))
      .then(() => {
        dispatch(getDeviceAttributes());
        setIsEditing(false);
      })
      .finally(() => setIsEditDisabled(false));
  };

  const isFullyDefined = Object.entries(changedTags).every(([key, value]) => !!key && !!value);

  return (
    <ContentSection postTitle={!isEditing && canWriteDevices && <EditButton onClick={onStartEdit} />} title="Tags">
      <div className="relative" style={{ maxWidth: 700 }}>
        {isEditing ? (
          <>
            <KeyValueEditor disabled={isEditDisabled} initialInput={editableTags} inputHelpTipsMap={configHelpTipsMap} onInputChange={setChangedTags} />
            <div className="flexbox align-items-center margin-bottom-small margin-top">
              <Button className="margin-right-small" disabled={!isFullyDefined} onClick={onSubmit} variant="contained">
                Save
              </Button>
              <Button onClick={onCancel}>Cancel</Button>
            </div>
          </>
        ) : hasTags ? (
          <TwoColumnData className="margin-left" chipLikeKey data={tags} setSnackbar={setSnackbar} />
        ) : (
          <Typography variant="subtitle2">No tags have been set for this device.</Typography>
        )}
      </div>
    </ContentSection>
  );
};

export default DeviceTags;
