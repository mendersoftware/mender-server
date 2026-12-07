# Copyright 2024 Northern.tech AS
#
#    Licensed under the Apache License, Version 2.0 (the "License");
#    you may not use this file except in compliance with the License.
#    You may obtain a copy of the License at
#
#        http://www.apache.org/licenses/LICENSE-2.0
#
#    Unless required by applicable law or agreed to in writing, software
#    distributed under the License is distributed on an "AS IS" BASIS,
#    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
#    See the License for the specific language governing permissions and
#    limitations under the License.
from bson.objectid import ObjectId
import pytest
from mender_client import ApiException

from common import (
    clean_db,
    mongo,
    management_api,
    internal_api,
    LIMIT_UNLIMITED
)


@pytest.mark.usefixtures("clean_db")
class TestLimits:
    def test_get_limit_default_limit(self, internal_api):
        limit = internal_api.get_max_devices_limit(str(ObjectId()))
        assert limit.limit == LIMIT_UNLIMITED

    def test_put_limit(self, internal_api):
        max_devs = 100
        internal_api.put_max_devices_limit(str(ObjectId()), max_devs)

    def test_limit(self, internal_api):
        max_devs = 10
        tenant_id = str(ObjectId())
        internal_api.put_max_devices_limit(tenant_id, max_devs)

        limit = internal_api.get_max_devices_limit(tenant_id)
        assert limit.limit == max_devs

    def test_limit_differnt_tenants(self, internal_api):
        max_devs = 10
        internal_api.put_max_devices_limit(str(ObjectId()), max_devs)

        limit = internal_api.get_max_devices_limit(str(ObjectId()))
        assert limit.limit == LIMIT_UNLIMITED

    def test_put_limit_malformed_limit(self, internal_api):
        try:
            response = internal_api.put_max_devices_limit(
                str(ObjectId()), "1", client_side_validation=False
            )
            assert response.status == 400
        except ApiException as e:
            assert e.status == 400
