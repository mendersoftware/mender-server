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
import type { VirtualDeviceRecord, VirtualDeviceTenant } from '../../virtual-device/config';
import { createVirtualDevice, getVirtualDeviceWindowName, getVirtualDeviceWindowUrl } from '../../virtual-device/config';
import { refreshGetStartedProgress } from './useGetStartedProgress';

// JSPI is what unkernel needs beyond plain WebAssembly; checked here to avoid loading the
// (large) virtual device code into the UI bundle
export const browserSupportsVirtualDevices = () =>
  typeof WebAssembly === 'object' &&
  typeof (WebAssembly as unknown as { Suspending?: unknown }).Suspending === 'function' &&
  typeof (WebAssembly as unknown as { promising?: unknown }).promising === 'function';

export const openDeviceWindow = (device: VirtualDeviceRecord) =>
  window.open(getVirtualDeviceWindowUrl(device), getVirtualDeviceWindowName(device), 'popup,width=1400,height=820');

export const launchVirtualDevice = (tenant: VirtualDeviceTenant) => {
  openDeviceWindow(createVirtualDevice(tenant));
  refreshGetStartedProgress();
};
