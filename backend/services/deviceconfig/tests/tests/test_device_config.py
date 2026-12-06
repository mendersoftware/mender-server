# Copyright 2021 Northern.tech AS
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

import uuid
import pytest

from common import devices_api_with_params, devices_api_report_config_raw
from common import management_api_with_params
from mender_client import ApiException as DevicesApiException
from common import InternalAPIClient


@pytest.fixture
def device_id():
    client = InternalAPIClient()
    device_id = str(uuid.uuid4())
    new_device = {"device_id": device_id}
    r = client.provision_device_with_http_info(
        tenant_id="123456789012345678901234", new_device=new_device
    )
    assert r.status_code == 201
    yield device_id
    r = client.decommission_device_with_http_info(
        tenant_id="123456789012345678901234", device_id=device_id
    )
    assert r.status_code == 204


class TestDeviceConfig:
    def test_config_device_get(self, device_id):
        user_id = str(uuid.uuid4())
        management_client = management_api_with_params(
            user_id=user_id, tenant_id="123456789012345678901234"
        )
        client = devices_api_with_params(
            device_id=device_id, tenant_id="123456789012345678901234"
        )
        #
        # set the initial configuration
        configuration = {
            "key": "value",
            "another-key": "another-value",
            "dollar-key": "$",
        }
        r = management_client.set_device_configuration_with_http_info(
            device_id, request_body=configuration
        )
        assert r.status_code == 204
        #
        # get the configuration
        data = client.get_device_configuration()
        assert data == {
            "key": "value",
            "another-key": "another-value",
            "dollar-key": "$",
        }

    def test_config_device_set_get_remove(self, device_id):
        user_id = str(uuid.uuid4())
        management_client = management_api_with_params(
            user_id=user_id, tenant_id="123456789012345678901234"
        )
        client = devices_api_with_params(
            device_id=device_id, tenant_id="123456789012345678901234"
        )
        #
        # get the configuration (empty)
        r = management_client.get_device_configuration(device_id)
        data = r.to_dict()
        assert {"id": device_id, "reported": {}, "configured": {}} == {
            k: (str(data[k]) if k == "id" else data[k])
            for k in ("id", "reported", "configured")
        }
        assert "updated_ts" in data.keys()
        #
        # set the initial configuration
        configuration = {
            "key": "value",
            "another-key": "another-value",
            "dollar-key": "$",
        }
        r = client.report_device_configuration_with_http_info(
            request_body=configuration
        )
        assert r.status_code == 204
        #
        # get the configuration
        r = management_client.get_device_configuration(device_id)
        data = r.to_dict()
        assert {
            "id": device_id,
            "configured": {},
            "reported": {
                "key": "value",
                "another-key": "another-value",
                "dollar-key": "$",
            },
        } == {
            k: (str(data[k]) if k == "id" else data[k])
            for k in ("id", "reported", "configured")
        }
        assert "reported_ts" in data.keys()
        #
        # replace the configuration
        configuration = {
            "key": "update-value",
            "additional-key": "",
        }
        r = client.report_device_configuration_with_http_info(
            request_body=configuration
        )
        assert r.status_code == 204
        #
        # get the configuration
        r = management_client.get_device_configuration(device_id)
        data = r.to_dict()
        assert {
            "id": device_id,
            "configured": {},
            "reported": {"key": "update-value", "additional-key": ""},
        } == {
            k: (str(data[k]) if k == "id" else data[k])
            for k in ("id", "reported", "configured")
        }
        assert "reported_ts" in data.keys()
        #
        # remove the configuration
        configuration = {}
        r = client.report_device_configuration_with_http_info(
            request_body=configuration
        )
        assert r.status_code == 204
        #
        # get the configuration
        r = management_client.get_device_configuration(device_id)
        data = r.to_dict()
        assert {"id": device_id, "reported": {}, "configured": {}} == {
            k: (str(data[k]) if k == "id" else data[k])
            for k in ("id", "reported", "configured")
        }
        assert "reported_ts" in data.keys()

    def test_config_device_replace_key_with_empty_value(self, device_id):
        user_id = str(uuid.uuid4())
        management_client = management_api_with_params(
            user_id=user_id, tenant_id="123456789012345678901234"
        )
        client = devices_api_with_params(
            device_id=device_id, tenant_id="123456789012345678901234"
        )
        #
        # get the configuration (empty)
        r = management_client.get_device_configuration(device_id)
        data = r.to_dict()
        assert {"id": device_id, "reported": {}, "configured": {}} == {
            k: (str(data[k]) if k == "id" else data[k])
            for k in ("id", "reported", "configured")
        }
        assert "updated_ts" in data.keys()
        #
        # set the initial configuration
        configuration = {
            "key": "value",
            "another-key": "another-value",
        }
        r = client.report_device_configuration_with_http_info(
            request_body=configuration
        )
        assert r.status_code == 204
        #
        # get the configuration
        r = management_client.get_device_configuration(device_id)
        data = r.to_dict()
        assert {
            "id": device_id,
            "configured": {},
            "reported": {"key": "value", "another-key": "another-value"},
        } == {
            k: (str(data[k]) if k == "id" else data[k])
            for k in ("id", "reported", "configured")
        }
        assert "reported_ts" in data.keys()
        #
        # replace the configuration
        configuration = {
            "key": "value",
            "another-key": "",
        }
        r = client.report_device_configuration_with_http_info(
            request_body=configuration
        )
        assert r.status_code == 204
        #
        # get the configuration
        r = management_client.get_device_configuration(device_id)
        data = r.to_dict()
        assert {
            "id": device_id,
            "configured": {},
            "reported": {"key": "value", "another-key": ""},
        } == {
            k: (str(data[k]) if k == "id" else data[k])
            for k in ("id", "reported", "configured")
        }
        assert "reported_ts" in data.keys()

    def test_config_device_value_number(self, device_id):
        configuration = {"key": "value", "another-key": 1234}
        response = devices_api_report_config_raw(
            device_id, "123456789012345678901234", configuration
        )
        assert response.status == 400

    def test_config_device_value_none(self, device_id):
        configuration = {"key": "value", "another-key": None}
        response = devices_api_report_config_raw(
            device_id, "123456789012345678901234", configuration
        )
        assert response.status == 400

    def test_config_device_value_boolean(self, device_id):
        configuration = {"key": "value", "another-key": False}
        response = devices_api_report_config_raw(
            device_id, "123456789012345678901234", configuration
        )
        assert response.status == 400

    def test_config_device_value_dict(self, device_id):
        configuration = {"key": "value", "another-key": {}}
        response = devices_api_report_config_raw(
            device_id, "123456789012345678901234", configuration
        )
        assert response.status == 400

    def test_config_device_value_list(self, device_id):
        configuration = {"key": "value", "another-key": []}
        response = devices_api_report_config_raw(
            device_id, "123456789012345678901234", configuration
        )
        assert response.status == 400

    def test_config_device_key_too_long(self, device_id):
        configuration = {"k" * 4097: "value"}
        response = devices_api_report_config_raw(
            device_id, "123456789012345678901234", configuration
        )
        assert response.status == 400
