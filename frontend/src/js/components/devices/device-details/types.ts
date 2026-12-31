// Copyright 2026 Northern.tech AS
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
import type { Device } from '@northern.tech/store/devicesSlice';
import type { UserCapabilities } from '@northern.tech/store/selectors';
import type { Integration, ManagementApiConfiguration } from '@northern.tech/types/MenderTypes';

// the props every tab in the device details gets passed, each tab picks the ones it relies on
export interface DeviceTabProps {
  defaultConfig?: { current?: ManagementApiConfiguration; previous?: ManagementApiConfiguration };
  device: Device;
  integrations: Integration[];
  onDecommissionDevice: (deviceId: string) => void;
  setDetailsTab: (tab: string) => void;
  setSnackbar: (message: string) => void;
  userCapabilities: UserCapabilities;
}
