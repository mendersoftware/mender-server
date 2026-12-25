// Copyright 2023 Northern.tech AS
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

package http

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	validation "github.com/go-ozzo/ozzo-validation/v4"
	"github.com/pkg/errors"

	"github.com/mendersoftware/mender-server/pkg/identity"
	"github.com/mendersoftware/mender-server/pkg/rest.utils"
	"github.com/mendersoftware/mender-server/pkg/rules"
	inventory "github.com/mendersoftware/mender-server/services/inventory/inv"
	"github.com/mendersoftware/mender-server/services/inventory/model"
	"github.com/mendersoftware/mender-server/services/inventory/store"
	"github.com/mendersoftware/mender-server/services/inventory/utils"
)

const (
	apiUrlLegacy       = "/api/0.1.0"
	apiUrlManagementV1 = "/api/management/v1/inventory"
	apiUrlDevicesV1    = "/api/devices/v1/inventory"

	uriDevices          = "/devices"
	uriDevice           = "/devices/:id"
	uriDeviceTags       = "/devices/:id/tags"
	uriDeviceGroups     = "/devices/:id/group"
	uriDeviceGroup      = "/devices/:id/group/:name"
	uriGroups           = "/groups"
	uriGroupsName       = "/groups/:name"
	uriGroupsDevices    = "/groups/:name/devices"
	uriAttributes       = "/attributes"
	uriDeviceAttributes = "/device/attributes"

	apiUrlInternalV1             = "/api/internal/v1/inventory"
	uriInternalAlive             = "/alive"
	uriInternalHealth            = "/health"
	uriInternalTenants           = "/tenants"
	uriInternalDevices           = "/tenants/:tenant_id/devices"
	urlInternalDevicesStatus     = "/tenants/:tenant_id/devices/status/:status"
	uriInternalDeviceDetails     = "/tenants/:tenant_id/devices/:device_id"
	uriInternalDeviceGroups      = "/tenants/:tenant_id/devices/:device_id/groups"
	urlInternalAttributes        = "/tenants/:tenant_id/device/:device_id/attribute/scope/:scope"
	urlInternalAttributesNoScope = "/tenants/:tenant_id/device/:device_id/attributes"
	urlInternalReindex           = "/tenants/:tenant_id/devices/:device_id/reindex"
	apiUrlManagementV2           = "/api/management/v2/inventory"
	apiUrlManagementV2Alpha1     = "/api/management/v2alpha1/inventory"
	urlFiltersAttributes         = "/filters/attributes"
	urlFiltersSearch             = "/filters/search"
	urlIdentitiesSearch          = "/identities/search"
	urlDeviceStatistics          = "/statistics"

	apiUrlInternalV2         = "/api/internal/v2/inventory"
	urlInternalFiltersSearch = "/tenants/:tenant_id/filters/search"
	urlInternalStatistics    = "/tenants/:tenant_id/statistics"

	hdrTotalCount = "X-Total-Count"
)

const (
	queryParamGroup          = "group"
	queryParamSort           = "sort"
	queryParamHasGroup       = "has_group"
	queryParamValueSeparator = ":"
	queryParamScopeSeparator = "/"
	sortOrderAsc             = "asc"
	sortOrderDesc            = "desc"
	sortAttributeNameIdx     = 0
	sortOrderIdx             = 1
)

const (
	DefaultTimeout = time.Second * 10
)

const (
	checkInTimeParamName  = model.AttrNameCheckInTime
	checkInTimeParamScope = model.AttrScopeSystem
)

// model of device's group name response at /devices/:id/group endpoint
type InventoryApiGroup struct {
	Group model.GroupName `json:"group"`
}

func (g InventoryApiGroup) Validate() error {
	return validation.ValidateStruct(&g,
		validation.Field(&g.Group,
			validation.By(rules.DeviceGroupName)),
	)
}

func (i *InternalAPI) LivelinessHandler(c *gin.Context) {
	c.Status(http.StatusNoContent)
}

func (i *InternalAPI) HealthCheckHandler(c *gin.Context) {
	ctx := c.Request.Context()
	ctx, cancel := context.WithTimeout(ctx, DefaultTimeout)
	defer cancel()

	err := i.App.HealthCheck(ctx)
	if err != nil {
		rest.RenderError(c, http.StatusServiceUnavailable, err)
		return
	}

	c.Status(http.StatusNoContent)
}

// `sort` paramater value is an attribute name with optional direction (desc or asc)
// separated by colon (:)
//
// eg. `sort=attr_name1` or `sort=attr_name1:asc`
func parseSortParam(c *gin.Context) (*store.Sort, error) {
	sortStr, err := utils.ParseQueryParmStr(c.Request, queryParamSort, false, nil)
	if err != nil {
		return nil, err
	}
	if sortStr == "" {
		return nil, nil
	}
	sortValArray := strings.Split(sortStr, queryParamValueSeparator)
	attrNameWithScope := strings.SplitN(
		sortValArray[sortAttributeNameIdx],
		queryParamScopeSeparator,
		2,
	)
	var scope, attrName string
	if len(attrNameWithScope) == 1 {
		scope = model.AttrScopeInventory
		attrName = attrNameWithScope[0]
	} else {
		scope = attrNameWithScope[0]
		attrName = attrNameWithScope[1]
	}
	sort := store.Sort{AttrName: attrName, AttrScope: scope}
	if len(sortValArray) == 2 {
		sortOrder := sortValArray[sortOrderIdx]
		if sortOrder != sortOrderAsc && sortOrder != sortOrderDesc {
			return nil, errors.New("invalid sort order")
		}
		sort.Ascending = sortOrder == sortOrderAsc
	}
	return &sort, nil
}

// Filter paramaters name are attributes name. Value can be prefixed
// with equality operator code (`eq` for =), separated from value by colon (:).
// Equality operator default value is `eq`
//
// eg. `attr_name1=value1` or `attr_name1=eq:value1`
func parseFilterParams(c *gin.Context) ([]store.Filter, error) {
	knownParams := []string{
		utils.PageName,
		utils.PerPageName,
		queryParamSort,
		queryParamHasGroup,
		queryParamGroup,
	}
	filters := make([]store.Filter, 0)
	var filter store.Filter
	for name := range c.Request.URL.Query() {
		if utils.ContainsString(name, knownParams) {
			continue
		}
		valueStr, err := utils.ParseQueryParmStr(c.Request, name, false, nil)
		if err != nil {
			return nil, err
		}

		attrNameWithScope := strings.SplitN(name, queryParamScopeSeparator, 2)
		var scope, attrName string
		if len(attrNameWithScope) == 1 {
			scope = model.AttrScopeInventory
			attrName = attrNameWithScope[0]
		} else {
			scope = attrNameWithScope[0]
			attrName = attrNameWithScope[1]
		}
		filter = store.Filter{AttrName: attrName, AttrScope: scope}

		// make sure we parse ':'s in value, it's either:
		// not there
		// after a valid operator specifier
		// or/and inside the value itself(mac, etc), in which case leave it alone
		sepIdx := strings.Index(valueStr, ":")
		if sepIdx == -1 {
			filter.Value = valueStr
			filter.Operator = store.Eq
		} else {
			validOps := []string{"eq"}
			for _, o := range validOps {
				if valueStr[:sepIdx] == o {
					switch o {
					case "eq":
						filter.Operator = store.Eq
						filter.Value = valueStr[sepIdx+1:]
					}
					break
				}
			}

			if filter.Value == "" {
				filter.Value = valueStr
				filter.Operator = store.Eq
			}
		}

		floatValue, err := strconv.ParseFloat(filter.Value, 64)
		if err == nil {
			filter.ValueFloat = &floatValue
		}

		timeValue, err := time.Parse("2006-01-02T15:04:05Z", filter.Value)
		if err == nil {
			filter.ValueTime = &timeValue
		}

		filters = append(filters, filter)
	}
	return filters, nil
}

func (i *ManagementAPI) GetDevicesHandler(c *gin.Context) {
	ctx := c.Request.Context()

	page, perPage, err := rest.ParsePagingParameters(c.Request)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	hasGroup, err := utils.ParseQueryParmBool(c.Request, queryParamHasGroup, false, nil)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	groupName, err := utils.ParseQueryParmStr(c.Request, "group", false, nil)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	if err := rules.Identifier(groupName); err != nil {
		rest.RenderError(
			c,
			http.StatusBadRequest,
			fmt.Errorf("invalid query parameter 'group': %w", err),
		)
		return
	}

	sort, err := parseSortParam(c)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	filters, err := parseFilterParams(c)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	ld := store.ListQuery{Skip: int((page - 1) * perPage),
		Limit:     int(perPage),
		Filters:   filters,
		Sort:      sort,
		HasGroup:  hasGroup,
		GroupName: groupName}

	devs, totalCount, err := i.App.ListDevices(ctx, ld)

	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	hasNext := totalCount > int(page*perPage)

	hints := rest.NewPagingHints().
		SetPage(page).
		SetPerPage(perPage).
		SetHasNext(hasNext).
		SetTotalCount(int64(totalCount))

	links, err := rest.MakePagingHeaders(c.Request, hints)
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}
	for _, l := range links {
		c.Writer.Header().Add("Link", l)
	}
	// the response writer will ensure the header name is in Kebab-Pascal-Case
	c.Writer.Header().Add(hdrTotalCount, strconv.Itoa(totalCount))
	c.JSON(http.StatusOK, devs)
}

func (i *ManagementAPI) GetDeviceHandler(c *gin.Context) {
	ctx := c.Request.Context()

	deviceID, err := rest.PathParam(c, "id", validation.Required, rules.Func(rules.DeviceID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	dev, err := i.App.GetDevice(ctx, model.DeviceID(deviceID))
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}
	if dev == nil {
		rest.RenderError(c,
			http.StatusNotFound,
			store.ErrDevNotFound,
		)
		return
	}
	if dev.TagsEtag != "" {
		c.Header("ETag", dev.TagsEtag)
	}
	c.JSON(http.StatusOK, dev)
}

func (i *ManagementAPI) DeleteDeviceInventoryHandler(c *gin.Context) {
	ctx := c.Request.Context()

	deviceID, err := rest.PathParam(c, "id", validation.Required, rules.Func(rules.DeviceID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	err = i.App.ReplaceAttributes(ctx, model.DeviceID(deviceID),
		model.DeviceAttributes{}, model.AttrScopeInventory, "")
	if err != nil && err != store.ErrDevNotFound {
		rest.RenderInternalError(c, err)
		return
	}

	c.Status(http.StatusNoContent)
}

func (i *InternalAPI) DeleteDeviceHandler(c *gin.Context) {
	ctx := c.Request.Context()
	tenantId, err := rest.PathParam(c, "tenant_id", rules.Func(rules.TenantID))
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}
	if tenantId != "" {
		id := &identity.Identity{
			Tenant: tenantId,
		}
		ctx = identity.WithContext(ctx, id)
	}

	deviceID, err := rest.PathParam(c, "device_id", validation.Required, rules.Func(rules.DeviceID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	err = i.App.DeleteDevice(ctx, model.DeviceID(deviceID))
	if err != nil && err != store.ErrDevNotFound {
		rest.RenderInternalError(c, err)
		return
	}

	c.Status(http.StatusNoContent)
}

func (i *InternalAPI) AddDeviceHandler(c *gin.Context) {
	ctx := c.Request.Context()
	tenantId, err := rest.PathParam(c, "tenant_id", rules.Func(rules.TenantID))
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}
	if tenantId != "" {
		id := &identity.Identity{
			Tenant: tenantId,
		}
		ctx = identity.WithContext(ctx, id)
	}

	dev, err := parseDevice(c)
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}

	err = dev.Attributes.Validate()
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}

	err = i.App.AddDevice(ctx, dev)
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	c.Writer.Header().Add("Location", "devices/"+dev.ID.String())
	c.Status(http.StatusCreated)
}

func (i *ManagementAPI) UpdateDeviceAttributesHandler(c *gin.Context) {
	ctx := c.Request.Context()

	var idata *identity.Identity
	if idata = identity.FromContext(ctx); idata == nil || !idata.IsDevice {
		rest.RenderError(c,
			http.StatusUnauthorized,
			errors.New("unauthorized"),
		)
		return
	}
	deviceID := model.DeviceID(idata.Subject)
	//extract attributes from body
	attrs, err := parseAttributes(c, model.AttrScopeInventory)
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}
	i.updateDeviceAttributes(c, attrs, deviceID, model.AttrScopeInventory, "")
}

func (i *ManagementAPI) UpdateDeviceTagsHandler(c *gin.Context) {
	// get device ID from uri
	deviceID, err := rest.PathParam(c, "id", validation.Required, rules.Func(rules.DeviceID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	ifMatchHeader := c.Request.Header.Get("If-Match")

	// extract attributes from body
	attrs, err := parseAttributes(c, model.AttrScopeTags)
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}

	// set scope and timestamp for tags attributes
	now := time.Now()
	for i := range attrs {
		attrs[i].Timestamp = &now
	}

	i.updateDeviceAttributes(c, attrs, model.DeviceID(deviceID), model.AttrScopeTags, ifMatchHeader)
}

func (i *ManagementAPI) updateDeviceAttributes(
	c *gin.Context,
	attrs model.DeviceAttributes,
	deviceID model.DeviceID,
	scope string,
	etag string,
) {
	ctx := c.Request.Context()

	var err error

	// upsert or replace the attributes
	if c.Request.Method == http.MethodPatch {
		err = i.App.UpsertAttributesWithUpdated(ctx, deviceID, attrs, scope, etag)
	} else if c.Request.Method == http.MethodPut {
		err = i.App.ReplaceAttributes(ctx, deviceID, attrs, scope, etag)
	} else {
		rest.RenderError(c,
			http.StatusMethodNotAllowed,
			errors.New("method not alllowed"),
		)
		return
	}

	cause := errors.Cause(err)
	switch cause {
	case store.ErrNoAttrName:
	case inventory.ErrTooManyAttributes:
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	case inventory.ErrETagDoesntMatch:
		rest.RenderError(c,
			http.StatusPreconditionFailed,
			cause,
		)
		return
	}
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	c.Status(http.StatusOK)
}

func (i *InternalAPI) PatchDeviceAttributesInternalHandler(
	c *gin.Context,
) {
	var notModifiedAfter *time.Time
	ctx := c.Request.Context()
	tenantId, err := rest.PathParam(c, "tenant_id", rules.Func(rules.TenantID))
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}
	ctx = getTenantContext(ctx, tenantId)

	deviceId, err := rest.PathParam(
		c,
		"device_id",
		validation.Required,
		rules.Func(rules.DeviceID),
	)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	//extract attributes from body
	// NOTE: scope might be empty for urlInternalAttributesNoScope in
	// which case it will accept scope as a parameter in the body.
	attrs, err := parseAttributes(c, c.Param("scope"))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}
	if notModifiedAfterValue := c.GetHeader("If-Unmodified-Since"); notModifiedAfterValue != "" {
		parsed, err := time.Parse(time.RFC1123, notModifiedAfterValue)
		if err != nil {
			rest.RenderError(c, http.StatusBadRequest,
				fmt.Errorf("invalid header If-Unmodified-Since: %w", err))
			return
		}
		notModifiedAfter = &parsed
	}
	for i := range attrs {
		if attrs[i].Name == checkInTimeParamName && attrs[i].Scope == checkInTimeParamScope {
			t, err := time.Parse(time.RFC3339, fmt.Sprintf("%v", attrs[i].Value))
			if err != nil {
				rest.RenderError(c, http.StatusBadRequest, err)
				return
			}
			attrs[i].Value = t
		}
	}

	//upsert the attributes
	err = i.App.UpsertAttributes(ctx, model.DeviceID(deviceId), attrs, notModifiedAfter)
	cause := errors.Cause(err)
	switch cause {
	case store.ErrNoAttrName:
		rest.RenderError(c, http.StatusBadRequest, cause)
		return
	case store.ErrWriteConflict:
		// Write conflict is only returned by the database if the filter conditions
		// does not match and trigger an insert on an existing device ID.
		// Therefore If-Unmodified-Since precondition failed.
		rest.RenderError(c, http.StatusPreconditionFailed, cause)
		return
	}
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	c.Status(http.StatusOK)
}

func (i *ManagementAPI) DeleteDeviceGroupHandler(c *gin.Context) {
	ctx := c.Request.Context()

	deviceID, err := rest.PathParam(c, "id", validation.Required, rules.Func(rules.DeviceID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	groupName, err := rest.PathParam(c, "name", rules.Func(rules.Identifier))
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}

	err = i.App.UnsetDeviceGroup(ctx, model.DeviceID(deviceID), model.GroupName(groupName))
	if err != nil {
		cause := errors.Cause(err)
		if cause != nil {
			if cause.Error() == store.ErrDevNotFound.Error() {
				rest.RenderError(c, http.StatusNotFound, err)
				return
			}
		}
		rest.RenderInternalError(c, err)
		return
	}

	c.Status(http.StatusNoContent)
}

func (i *ManagementAPI) AddDeviceToGroupHandler(c *gin.Context) {
	ctx := c.Request.Context()

	devId, err := rest.PathParam(c, "id", validation.Required, rules.Func(rules.DeviceID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	var group InventoryApiGroup
	err = c.ShouldBindJSON(&group)
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			errors.Wrap(err, "failed to decode device group data"))
		return
	}

	if err = group.Validate(); err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	err = i.App.UpdateDeviceGroup(ctx, model.DeviceID(devId), model.GroupName(group.Group))
	if err != nil {
		if cause := errors.Cause(err); cause != nil && cause == store.ErrDevNotFound {
			rest.RenderError(c, http.StatusNotFound, err)
			return
		}
		rest.RenderInternalError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func (i *ManagementAPI) GetDevicesByGroupHandler(c *gin.Context) {
	ctx := c.Request.Context()

	group, err := rest.PathParam(c, "name", rules.Func(rules.Identifier))
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}

	page, perPage, err := rest.ParsePagingParameters(c.Request)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	//get one extra device to see if there's a 'next' page
	ids, totalCount, err := i.App.ListDevicesByGroup(
		ctx,
		model.GroupName(group),
		int((page-1)*perPage),
		int(perPage),
	)
	if err != nil {
		if err == store.ErrGroupNotFound {
			rest.RenderError(c, http.StatusNotFound, err)

		} else {
			rest.RenderError(c,
				http.StatusInternalServerError,
				errors.New("internal error"),
			)
		}
		return
	}

	hasNext := totalCount > int(page*perPage)

	hints := rest.NewPagingHints().
		SetPage(page).
		SetPerPage(perPage).
		SetHasNext(hasNext).
		SetTotalCount(int64(totalCount))

	links, err := rest.MakePagingHeaders(c.Request, hints)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}
	for _, l := range links {
		c.Writer.Header().Add("Link", l)
	}
	// the response writer will ensure the header name is in Kebab-Pascal-Case
	c.Writer.Header().Add(hdrTotalCount, strconv.Itoa(totalCount))
	c.JSON(http.StatusOK, ids)
}

func (i *ManagementAPI) AppendDevicesToGroup(c *gin.Context) {
	var deviceIDs []model.DeviceID
	ctx := c.Request.Context()
	groupNameString, err := rest.PathParam(c, "name", rules.Func(rules.Identifier))
	groupName := model.GroupName(groupNameString)
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}
	if err := rules.DeviceGroupName(groupName); err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	if err := c.ShouldBindJSON(&deviceIDs); err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			errors.Wrap(err, "invalid payload schema"),
		)
		return
	} else if len(deviceIDs) == 0 {
		rest.RenderError(c,
			http.StatusBadRequest,
			errors.New("no device IDs present in payload"),
		)
		return
	}
	updated, err := i.App.UpdateDevicesGroup(
		ctx, deviceIDs, groupName,
	)
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}
	c.JSON(http.StatusOK, updated)
}

func (i *ManagementAPI) DeleteGroupHandler(c *gin.Context) {
	ctx := c.Request.Context()

	groupNameString, err := rest.PathParam(c, "name", rules.Func(rules.Identifier))
	groupName := model.GroupName(groupNameString)
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}
	if err := rules.LegacyDeviceGroupName(groupName); err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	updated, err := i.App.DeleteGroup(ctx, groupName)
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}
	c.JSON(http.StatusOK, updated)
}

func (i *ManagementAPI) ClearDevicesGroupHandler(c *gin.Context) {
	var deviceIDs []model.DeviceID
	ctx := c.Request.Context()

	groupNameString, err := rest.PathParam(c, "name", rules.Func(rules.Identifier))
	groupName := model.GroupName(groupNameString)
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}
	if err := rules.LegacyDeviceGroupName(groupName); err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	if err := c.ShouldBindJSON(&deviceIDs); err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			errors.Wrap(err, "invalid payload schema"),
		)
		return
	} else if len(deviceIDs) == 0 {
		rest.RenderError(c,
			http.StatusBadRequest,
			errors.New("no device IDs present in payload"),
		)
		return
	}

	updated, err := i.App.UnsetDevicesGroup(ctx, deviceIDs, groupName)
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	c.JSON(http.StatusOK, updated)
}

func parseDevice(c *gin.Context) (*model.Device, error) {
	dev := model.Device{}

	//decode body
	err := c.ShouldBindJSON(&dev)
	if err != nil {
		return nil, errors.Wrap(err, "failed to decode request body")
	}

	if err := dev.Validate(); err != nil {
		return nil, err
	}

	return &dev, nil
}

func parseAttributes(c *gin.Context, scope string) (model.DeviceAttributes, error) {
	var attrs model.DeviceAttributes

	err := c.ShouldBindJSON(&attrs)
	if err != nil {
		return nil, errors.Wrap(err, "failed to decode request body")
	}
	if scope != "" {
		for i := range attrs {
			attrs[i].Scope = scope
		}
	}

	err = attrs.Validate()
	if err != nil {
		return nil, err
	}

	return attrs, nil
}

func (i *ManagementAPI) GetGroupsHandler(c *gin.Context) {
	var fltr []model.FilterPredicate
	ctx := c.Request.Context()

	query := c.Request.URL.Query()
	status := query.Get("status")
	if status != "" {
		fltr = []model.FilterPredicate{{
			Attribute: "status",
			Scope:     "identity",
			Type:      "$eq",
			Value:     status,
		}}
	}

	groups, err := i.App.ListGroups(ctx, fltr)
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	if groups == nil {
		groups = []model.GroupName{}
	}

	c.JSON(http.StatusOK, groups)
}

func (i *ManagementAPI) GetDeviceGroupHandler(c *gin.Context) {
	ctx := c.Request.Context()

	deviceID, err := rest.PathParam(c, "id", validation.Required, rules.Func(rules.DeviceID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	group, err := i.App.GetDeviceGroup(ctx, model.DeviceID(deviceID))
	if err != nil {
		if err == store.ErrDevNotFound {
			rest.RenderError(c,
				http.StatusNotFound,
				store.ErrDevNotFound,
			)
		} else {
			rest.RenderError(c,
				http.StatusInternalServerError,
				errors.New("internal error"),
			)
		}
		return
	}

	ret := map[string]*model.GroupName{"group": nil}

	if group != "" {
		ret["group"] = &group
	}

	c.JSON(http.StatusOK, ret)
}

type newTenantRequest struct {
	TenantID string `json:"tenant_id" valid:"required"`
}

func (t newTenantRequest) Validate() error {
	return validation.ValidateStruct(&t,
		validation.Field(&t.TenantID, validation.Required, rules.Func(rules.TenantID)),
	)
}
func (i *InternalAPI) CreateTenantHandler(c *gin.Context) {
	ctx := c.Request.Context()

	var newTenant newTenantRequest

	if err := c.ShouldBindJSON(&newTenant); err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	if err := newTenant.Validate(); err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	err := i.App.CreateTenant(ctx, model.NewTenant{
		ID: newTenant.TenantID,
	})
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	c.Status(http.StatusCreated)
}

func (i *ManagementAPI) FiltersAttributesHandler(c *gin.Context) {
	ctx := c.Request.Context()

	// query the database
	attributes, err := i.App.GetFiltersAttributes(ctx)
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	// in case of nil make sure we return empty list
	if attributes == nil {
		attributes = []model.FilterAttribute{}
	}

	c.JSON(http.StatusOK, attributes)
}

func (i *ManagementAPI) FiltersSearchHandler(c *gin.Context) {
	ctx := c.Request.Context()

	//extract attributes from body
	searchParams, err := parseSearchParams(c)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	// query the database
	devs, totalCount, err := i.App.SearchDevices(ctx, *searchParams)
	if err != nil {
		if isInvalidQueryError(err) {
			rest.RenderError(c, http.StatusBadRequest, err)
		} else {
			rest.RenderError(c,
				http.StatusInternalServerError,
				errors.New("internal error"),
			)
		}
		return
	}

	// the response writer will ensure the header name is in Kebab-Pascal-Case
	c.Writer.Header().Add(hdrTotalCount, strconv.Itoa(totalCount))
	c.JSON(http.StatusOK, devs)
}

func (i *ManagementAPI) IdentitiesSearchHandler(c *gin.Context) {
	ctx := c.Request.Context()
	searchParams, err := parseSearchIdentityParams(c)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	devs, totalCount, err := i.App.SearchDevicesByIdentity(ctx, searchParams)
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	// the response writer will ensure the header name is in Kebab-Pascal-Case
	c.Writer.Header().Add(rest.HeaderXTotalCount, strconv.Itoa(totalCount))
	c.JSON(http.StatusOK, devs)
}

func (i *InternalAPI) InternalFiltersSearchHandler(c *gin.Context) {
	ctx := c.Request.Context()

	tenantId, err := rest.PathParam(c, "tenant_id", rules.Func(rules.TenantID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}
	if tenantId != "" {
		ctx = getTenantContext(ctx, tenantId)
	}

	//extract attributes from body
	searchParams, err := parseSearchParams(c)
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	// query the database
	devs, totalCount, err := i.App.SearchDevices(ctx, *searchParams)
	if err != nil {
		if isInvalidQueryError(err) {
			rest.RenderError(c, http.StatusBadRequest, err)
		} else {
			rest.RenderError(c,
				http.StatusInternalServerError,
				errors.New("internal error"),
			)
		}
		return
	}

	// the response writer will ensure the header name is in Kebab-Pascal-Case
	c.Writer.Header().Add(hdrTotalCount, strconv.Itoa(totalCount))
	c.JSON(http.StatusOK, devs)
}

// isInvalidQueryError reports whether a search failed because the database
// rejected the user-provided filters.
func isInvalidQueryError(err error) bool {
	return errors.Is(err, store.ErrInvalidRegex) ||
		strings.Contains(err.Error(), "BadValue")
}

func getTenantContext(ctx context.Context, tenantId string) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	if tenantId == "" {
		return ctx
	}
	id := &identity.Identity{
		Tenant: tenantId,
	}

	ctx = identity.WithContext(ctx, id)

	return ctx
}

func (i *InternalAPI) InternalDevicesStatusHandler(c *gin.Context) {

	var (
		devices []model.DeviceUpdate
		result  *model.UpdateResult
	)

	ctx := c.Request.Context()

	tenantID, err := rest.PathParam(c, "tenant_id", rules.Func(rules.TenantID))
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}
	ctx = getTenantContext(ctx, tenantID)

	status := c.Param("status")

	err = c.ShouldBindJSON(&devices)
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			errors.Wrap(err, "cant parse devices"),
		)
		return
	}
	for d := range devices {
		err = rules.DeviceID(devices[d].Id.String())
		if err != nil {
			rest.RenderError(c,
				http.StatusBadRequest,
				errors.Wrap(err, "cant parse devices"),
			)
			return
		}
	}

	switch status {
	case model.DeviceStatusAccepted, model.DeviceStatusPreauthorized,
		model.DeviceStatusPending, model.DeviceStatusRejected,
		model.DeviceStatusNoAuth:
		// Update statuses
		attrs := model.DeviceAttributes{{
			Name:  "status",
			Scope: model.AttrScopeIdentity,
			Value: status,
		}}
		result, err = i.App.UpsertDevicesStatuses(ctx, devices, attrs)
	case model.DeviceStatusDecommissioned:
		// Delete Inventory
		result, err = i.App.DeleteDevices(ctx, getIdsFromDevices(devices))
	default:
		// Unrecognized status
		rest.RenderError(c,
			http.StatusNotFound,
			errors.Errorf("unrecognized status: %s", status),
		)
		return
	}
	if err == store.ErrWriteConflict {
		rest.RenderError(c,
			http.StatusConflict,
			err,
		)
		return
	} else if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	c.JSON(http.StatusOK, result)
}

func (i *InternalAPI) GetDeviceGroupsInternalHandler(c *gin.Context) {
	ctx := c.Request.Context()

	tenantId, err := rest.PathParam(c, "tenant_id")
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}
	ctx = getTenantContext(ctx, tenantId)

	deviceID, err := rest.PathParam(c, "device_id", validation.Required, rules.Func(rules.DeviceID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	group, err := i.App.GetDeviceGroup(ctx, model.DeviceID(deviceID))
	if err != nil {
		if err == store.ErrDevNotFound {
			rest.RenderError(c,
				http.StatusNotFound,
				store.ErrDevNotFound,
			)
		} else {
			rest.RenderError(c,
				http.StatusInternalServerError,
				errors.New("internal error"),
			)
		}
		return
	}

	res := model.DeviceGroups{}
	if group != "" {
		res.Groups = append(res.Groups, string(group))
	}

	c.JSON(http.StatusOK, res)
}

func (i *InternalAPI) ReindexDeviceDataHandler(c *gin.Context) {
	ctx := c.Request.Context()
	tenantId, err := rest.PathParam(c, "tenant_id", rules.Func(rules.TenantID))
	if err != nil {
		rest.RenderError(c,
			http.StatusBadRequest,
			err,
		)
		return
	}
	ctx = getTenantContext(ctx, tenantId)

	deviceId, err := rest.PathParam(c, "device_id", validation.Required, rules.Func(rules.DeviceID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}

	serviceName, err := utils.ParseQueryParmStr(c.Request, "service", false, nil)
	// inventory service accepts only reindex requests from devicemonitor
	if err != nil || serviceName != "devicemonitor" {
		rest.RenderError(c,
			http.StatusBadRequest,
			errors.New("unsupported service"),
		)
		return
	}

	// check devicemonitor alerts
	alertsCount, err := i.App.CheckAlerts(ctx, deviceId)
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	alertsPresent := alertsCount > 0

	attrs := model.DeviceAttributes{
		model.DeviceAttribute{
			Name:  model.AttrNameNumberOfAlerts,
			Scope: model.AttrScopeMonitor,
			Value: alertsCount,
		},
		model.DeviceAttribute{
			Name:  model.AttrNameAlerts,
			Scope: model.AttrScopeMonitor,
			Value: alertsPresent,
		},
	}

	// upsert monitor attributes
	err = i.App.UpsertAttributes(ctx, model.DeviceID(deviceId), attrs, nil)
	cause := errors.Cause(err)
	switch cause {
	case store.ErrNoAttrName:
		rest.RenderError(c, http.StatusBadRequest, cause)
		return
	}
	if err != nil {
		rest.RenderInternalError(c, err)
		return
	}

	c.Status(http.StatusOK)
}

func getIdsFromDevices(devices []model.DeviceUpdate) []model.DeviceID {
	ids := make([]model.DeviceID, len(devices))
	for i, dev := range devices {
		ids[i] = dev.Id
	}
	return ids
}

func parseSearchParams(c *gin.Context) (*model.SearchParams, error) {
	var searchParams model.SearchParams

	if err := c.ShouldBindJSON(&searchParams); err != nil {
		return nil, errors.Wrap(err, "failed to decode request body")
	}

	if searchParams.Page < 1 {
		searchParams.Page = utils.PageDefault
	}
	if searchParams.PerPage < 1 {
		searchParams.PerPage = utils.PerPageDefault
	}

	if err := searchParams.Validate(); err != nil {
		return nil, err
	}

	return &searchParams, nil
}

func parseSearchIdentityParams(c *gin.Context) (model.SearchIdentityParams, error) {
	var searchParams model.SearchIdentityParams
	if err := c.ShouldBindJSON(&searchParams); err != nil {
		return searchParams, errors.Wrap(err, "failed to decode request body")
	}

	searchParams.ValuePrefix = strings.TrimSpace(searchParams.ValuePrefix)
	if searchParams.Attribute != nil {
		searchParams.Attribute.Name = strings.TrimSpace(searchParams.Attribute.Name)
	}

	if searchParams.Page < 1 {
		searchParams.Page = utils.PageDefault
	}
	if searchParams.PerPage < 1 {
		searchParams.PerPage = utils.PerPageDefault
	}

	if err := searchParams.Validate(); err != nil {
		return searchParams, err
	}

	return searchParams, nil
}

func getDeviceStatistics(c *gin.Context, app inventory.InventoryApp) {
	statistics, err := app.GetDeviceStatistics(c.Request.Context())
	switch err {
	case nil:
		c.JSON(http.StatusOK, statistics)
	default:
		rest.RenderInternalError(c, err)
	}
}
func (api *ManagementAPI) GetDeviceStatistics(c *gin.Context) {
	getDeviceStatistics(c, api.App)
}

func (api *InternalAPI) GetDeviceStatistics(c *gin.Context) {
	ctx := c.Request.Context()

	tenantID, err := rest.PathParam(c, "tenant_id", validation.By(rules.TenantID))
	if err != nil {
		rest.RenderError(c, http.StatusBadRequest, err)
		return
	}
	ctx = identity.WithContext(ctx, &identity.Identity{
		Tenant: tenantID,
	})
	c.Request = c.Request.WithContext(ctx)

	getDeviceStatistics(c, api.App)
}
