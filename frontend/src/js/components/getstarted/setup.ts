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
import { useEffect } from 'react';
import { useSelector } from 'react-redux';

import type { getUserCapabilities } from '@northern.tech/store/selectors';
import { getFeatures, getOrganization } from '@northern.tech/store/selectors';
import { useAppDispatch } from '@northern.tech/store/store';
import { getTenantToken } from '@northern.tech/store/thunks';

import type { VirtualDeviceTenant } from '../../virtual-device/config';
import { getVirtualDeviceEnvironment } from '../../virtual-device/config';
import { setGetStartedTenant } from './useGetStartedProgress';

// the onboarding with virtual devices needs the deployment to provide their assets and relay
type Capabilities = Pick<ReturnType<typeof getUserCapabilities>, 'canDeploy' | 'canReadDevices' | 'canUploadReleases' | 'SPTenant'>;

export const canGetStarted = ({ canDeploy, canReadDevices, canUploadReleases, SPTenant }: Capabilities) =>
  !!getVirtualDeviceEnvironment() && canReadDevices && canDeploy && canUploadReleases && !SPTenant;

// what the "Get started" views need from the store: the tenant new devices join (the logged in user's
// organization - devices of other tenants started in this browser are left out)
export const useGetStartedSetup = () => {
  const dispatch = useAppDispatch();
  const { hasMultitenancy, isHosted } = useSelector(getFeatures);
  const { id: organizationId = '', tenant_token: tenantToken = '' } = useSelector(getOrganization);
  const isMultitenant = hasMultitenancy || isHosted;
  // single tenant servers have no tenant (token); multitenant ones need both before a device can join
  const tenantReady = !isMultitenant || (!!organizationId && !!tenantToken);
  const tenant: VirtualDeviceTenant = isMultitenant ? { id: organizationId, token: tenantToken } : { id: '', token: '' };

  useEffect(() => {
    if (isMultitenant && !tenantToken) {
      dispatch(getTenantToken());
    }
  }, [dispatch, isMultitenant, tenantToken]);

  useEffect(() => setGetStartedTenant(tenantReady ? tenant.id : undefined), [tenant.id, tenantReady]);

  return { tenant, tenantReady };
};
