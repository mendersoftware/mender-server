// Copyright 2020 Northern.tech AS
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
import { ContentSection } from '@northern.tech/common-ui/ContentSection';
import { InventoryTable } from '@northern.tech/common-ui/InventoryTable';
import { LastChangedNote } from '@northern.tech/common-ui/LastChangedNote';
import { Link } from '@northern.tech/common-ui/Link';
import { extractSoftware } from '@northern.tech/utils/helpers';

import DeviceInventoryLoader from './DeviceInventoryLoader';
import { SystemComponentNote, getSystemComponentId } from './DeviceSystem';
import type { DeviceTabProps } from './types';

type DeviceInventoryProps = Pick<DeviceTabProps, 'device' | 'setDetailsTab' | 'setSnackbar'>;

export const DeviceInventory = ({ device, setDetailsTab, setSnackbar }: DeviceInventoryProps) => {
  const { attributes = {}, components, updated_ts: updateTime } = device;
  const { nonSoftware } = extractSoftware(attributes);
  const deviceInventory = nonSoftware.reduce<Record<string, string>>((accu, [key, value]) => {
    accu[key] = String(value);
    return accu;
  }, {});

  const onShowSystemTab = () => setDetailsTab('system');

  const systemComponentId = getSystemComponentId(components);
  const waiting = !Object.values(attributes).some(i => i);
  return (
    <ContentSection
      postTitle={<LastChangedNote updateTime={updateTime} />}
      title="Device inventory"
      titleEnd={systemComponentId && <Link onClick={onShowSystemTab}>View all components</Link>}
    >
      {systemComponentId && <SystemComponentNote componentId={systemComponentId} onShowSystemTab={onShowSystemTab} variant="inventory" />}
      {waiting ? <DeviceInventoryLoader /> : <InventoryTable config={deviceInventory} setSnackbar={setSnackbar} />}
    </ContentSection>
  );
};

export default DeviceInventory;
