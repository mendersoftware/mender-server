// Copyright 2026 Northern.tech AS
//
//	Licensed under the Apache License, Version 2.0 (the "License");
//	you may not use this file except in compliance with the License.
//	You may obtain a copy of the License at
//
//	    http://www.apache.org/licenses/LICENSE-2.0
//
//	Unless required by applicable law or agreed to in writing, software
//	distributed under the License is distributed on an "AS IS" BASIS,
//	WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//	See the License for the specific language governing permissions and
//	limitations under the License.
package addons

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestKnownAddons(t *testing.T) {
	onprem := []string{MenderRegistry, MenderGateway}
	var features []string
	for _, a := range AllAddonsDisabled {
		features = append(features, a.Name)
	}
	assert.ElementsMatch(t, append(features, onprem...), KnownAddons)

	for set, list := range map[string][]Addon{
		"AllAddonsEnabled":  AllAddonsEnabled,
		"AllAddonsDisabled": AllAddonsDisabled,
		"TrialAddons":       TrialAddons,
	} {
		for _, a := range list {
			assert.NotContains(t, onprem, a.Name, set)
		}
	}
}
