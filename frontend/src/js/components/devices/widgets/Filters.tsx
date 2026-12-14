// Copyright 2015 Northern.tech AS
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
import type { ReactNode } from 'react';
import { FormProvider, useForm } from 'react-hook-form';

import { Add as AddIcon, ArrowDropDown as ArrowDropDownIcon, ArrowDropUp as ArrowDropUpIcon } from '@mui/icons-material';
// material ui
import type { ChipProps } from '@mui/material';
import { Button, Chip, Menu, MenuItem, Popover, Tooltip, Typography, alpha, chipClasses } from '@mui/material';
import { makeStyles } from 'tss-react/mui';

import EnterpriseNotification from '@northern.tech/common-ui/EnterpriseNotification';
import { InfoHintContainer } from '@northern.tech/common-ui/InfoHint';
import storeActions from '@northern.tech/store/actions';
import { BENEFITS, DEVICE_FILTERING_OPTIONS, emptyFilter } from '@northern.tech/store/constants';
import type { DeviceFilter } from '@northern.tech/store/devicesSlice';
import {
  getDeviceFilterChanges,
  getDeviceFilters,
  getEnabledTiers,
  getFilterAttributes,
  getGlobalSettings,
  getIsEnterprise,
  getSelectedGroupInfo,
  getUserCapabilities
} from '@northern.tech/store/selectors';
import { useAppDispatch, useAppSelector } from '@northern.tech/store/store';
import { getDeviceAttributes, saveGlobalSettings, setDeviceListState } from '@northern.tech/store/thunks';
import { filtersFilter } from '@northern.tech/store/utils';
import { deepCompare } from '@northern.tech/utils/helpers';

import type { FilterFormValues } from './FilterItem';
import FilterItem from './FilterItem';

const { setDeviceFilters } = storeActions;

export const getFilterLabelByKey = (key, attributes) => {
  const attr = attributes.find(attr => attr.key === key);
  return attr?.value ?? key ?? '';
};

const MAX_PREVIOUS_FILTERS_COUNT = 3;
// to nudge an empty filters popover to have inputs align with the auth status & issues filter selects (~input height + popover caption + 2px alignment)
const INPUT_ROW_BOTTOM_OFFSET = 82;

const filterDefinedFilters = (filters: DeviceFilter[]) =>
  filters.filter(filtersFilter).filter(item => item.key && (item.value !== '' || DEVICE_FILTERING_OPTIONS[item.operator]?.value !== undefined));

const getFilterValueLabel = ({ operator, value }: DeviceFilter) => {
  if (operator === DEVICE_FILTERING_OPTIONS.$exists.key || operator === DEVICE_FILTERING_OPTIONS.$nexists.key) {
    return '';
  }
  return operator === DEVICE_FILTERING_OPTIONS.$regex.key ? `${value}.*` : value;
};

const useStyles = makeStyles()(theme => ({
  addButton: { marginTop: 2 },
  content: {
    maxWidth: 750,
    maxHeight: 264,
    overflowY: 'auto'
  },
  filterList: {
    flexWrap: 'wrap',
    minWidth: 0,
    rowGap: theme.spacing(1)
  },
  inputRow: {
    [theme.breakpoints.down('md')]: { flexWrap: 'wrap' }
  },
  filterChip: {
    maxWidth: '100%',
    [`.${chipClasses.label}`]: { overflow: 'hidden', textOverflow: 'ellipsis' }
  },
  backgroundInconsistency: {
    backgroundColor: alpha(theme.palette.primary.main, theme.palette.action.hoverOpacity)
  },
  savedFilter: {
    backgroundColor: theme.palette.action.hover
  }
}));

const MaybeWrapper = ({ children, disabled }: { children: ReactNode; disabled: boolean }) =>
  disabled ? (
    <Tooltip arrow title="View only. Contact admin to edit.">
      <div>{children}</div>
    </Tooltip>
  ) : (
    children
  );

const FilterChip = ({ className, label, ...rest }: ChipProps) => {
  const [showTooltip, setShowTooltip] = useState(false);
  const chipRef = useRef<HTMLDivElement | null>(null);
  const { classes } = useStyles();

  const onOpen = () => {
    const labelElement = chipRef.current?.querySelector(`.${chipClasses.label}`);
    setShowTooltip(!!labelElement && labelElement.scrollWidth > labelElement.clientWidth);
  };

  return (
    <Tooltip arrow onClose={() => setShowTooltip(false)} onOpen={onOpen} open={showTooltip} title={label}>
      <Chip className={`${classes.filterChip} ${className}`} label={label} ref={chipRef} {...rest} variant="outlined" />
    </Tooltip>
  );
};

type SaveFilterMenuProps = {
  canSave: boolean;
  canSaveChanges: boolean;
  hasPendingChanges: boolean;
  onSaveAsNew: () => void;
  onSaveChanges: () => void;
};

const SaveFilterMenu = ({ canSave, canSaveChanges, hasPendingChanges, onSaveAsNew, onSaveChanges }: SaveFilterMenuProps) => {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const { classes } = useStyles();

  const onSelect = (action: () => void) => {
    setAnchorEl(null);
    action();
  };

  if (!hasPendingChanges || !canSaveChanges) {
    return (
      <Button disabled={!canSave} onClick={() => onSelect(onSaveAsNew)}>
        Save as new group
      </Button>
    );
  }

  return (
    <>
      <Button
        className={anchorEl ? classes.backgroundInconsistency : ''}
        disabled={!canSave}
        endIcon={anchorEl ? <ArrowDropUpIcon /> : <ArrowDropDownIcon />}
        onClick={({ currentTarget }) => setAnchorEl(currentTarget)}
      >
        Save filter
      </Button>
      <Menu anchorEl={anchorEl} onClose={() => setAnchorEl(null)} open={!!anchorEl}>
        <MenuItem onClick={() => onSelect(onSaveChanges)}>Save changes</MenuItem>
        <MenuItem onClick={() => onSelect(onSaveAsNew)}>Save as new group</MenuItem>
      </Menu>
    </>
  );
};

type FiltersProps = {
  anchorEl?: HTMLElement | null;
  className?: string;
  onClose?: () => void;
  onGroupClick?: (options: { asNewGroup: boolean }) => void;
  open: boolean;
};

export const Filters = ({ anchorEl = null, className = '', onClose, onGroupClick = () => {}, open }: FiltersProps) => {
  const { classes } = useStyles();
  const methods = useForm<FilterFormValues>({ defaultValues: emptyFilter });
  const { handleSubmit, reset } = methods;

  const dispatch = useAppDispatch();
  const { canManageUsers, canManageDevices } = useAppSelector(getUserCapabilities);
  const { groupFilters, selectedGroup } = useAppSelector(getSelectedGroupInfo);
  const attributes = useAppSelector(getFilterAttributes);
  const filters = useAppSelector(getDeviceFilters);
  const { hasPendingChanges, pendingFilters } = useAppSelector(getDeviceFilterChanges);
  const enabledTiers = useAppSelector(getEnabledTiers);
  const isEnterprise = useAppSelector(getIsEnterprise);
  const { previousFilters = [] } = useAppSelector(getGlobalSettings);

  useEffect(() => {
    if (open) {
      dispatch(getDeviceAttributes());
    }
  }, [dispatch, open]);

  const saveUpdatedFilter = useCallback(
    updatedFilter => {
      if (canManageUsers && !previousFilters.find(filter => deepCompare(filter, updatedFilter))) {
        const changedPreviousFilters = [...previousFilters, updatedFilter];
        dispatch(saveGlobalSettings({ previousFilters: changedPreviousFilters.slice(-1 * MAX_PREVIOUS_FILTERS_COUNT) }));
      }
    },
    [canManageUsers, dispatch, previousFilters]
  );

  const handleFilterChange = useCallback(
    filters => {
      const activeFilters = filterDefinedFilters(filters);
      dispatch(setDeviceFilters(activeFilters));
      dispatch(setDeviceListState({ selectedId: undefined, page: 1, shouldSelectDevices: true, forceRefresh: true, filterSelection: undefined }));
    },
    [dispatch]
  );

  // We want to preview the resulting list while user types / selects a filter before saving
  const applyPreviewFilter = useCallback(
    updatedFilter => {
      const activeFilters = filterDefinedFilters([...filters, updatedFilter]);
      dispatch(setDeviceListState({ page: 1, shouldSelectDevices: true, forceRefresh: true, filterSelection: activeFilters }));
    },
    [dispatch, filters]
  );

  const updateFilter = useCallback(
    updatedFilter => {
      saveUpdatedFilter(updatedFilter);
      handleFilterChange([...filters, updatedFilter]);
      reset();
    },
    [filters, handleFilterChange, reset, saveUpdatedFilter]
  );

  const resetIdFilter = () => dispatch(setDeviceListState({ selectedId: undefined, setOnly: true }));

  const removeFilter = removedFilter => {
    if (removedFilter.key === 'id') {
      resetIdFilter();
    }
    const changedFilters = filters.filter(filter => !deepCompare(filter, removedFilter));
    handleFilterChange(changedFilters);
  };

  // undoing changes restores the saved filters of the selected group or clears all filters if there is nothing saved to go back to
  const onUndoChanges = () => {
    if (filters.some(({ key }) => key === 'id')) {
      resetIdFilter();
    }
    handleFilterChange(groupFilters);
    reset();
  };

  const currentFilters = filters.filter(filtersFilter);
  const canSave = isEnterprise && !!currentFilters.length && canManageDevices;
  return (
    <Popover
      anchorEl={anchorEl}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      onClose={onClose}
      open={open}
      transformOrigin={{ vertical: INPUT_ROW_BOTTOM_OFFSET, horizontal: 'left' }}
    >
      <div className={`${className} ${classes.content} padding-small`}>
        {(!!currentFilters.length || hasPendingChanges) && (
          <div className="flexbox align-items-baseline margin-bottom-x-small">
            <Typography className="margin-right-small" color="text.secondary">
              Filter:
            </Typography>
            <div className={`flexbox align-items-center gap-x-small ${classes.filterList}`}>
              {currentFilters.map(item => {
                const isPending = pendingFilters.some(filter => deepCompare(filter, item));
                return (
                  <FilterChip
                    className={isPending ? classes.backgroundInconsistency : classes.savedFilter}
                    color={isPending ? 'primary' : 'default'}
                    key={`filter-${item.key}-${item.operator}-${item.value}`}
                    label={`${getFilterLabelByKey(item.key, attributes)} ${DEVICE_FILTERING_OPTIONS[item.operator].shortform} ${getFilterValueLabel(item)}`}
                    onDelete={() => removeFilter(item)}
                  />
                );
              })}
              {groupFilters.length && hasPendingChanges ? (
                <Button color="inherit" onClick={onUndoChanges}>
                  Undo changes
                </Button>
              ) : (
                <Button color="inherit" onClick={() => handleFilterChange([])}>
                  Clear filters
                </Button>
              )}
              <MaybeWrapper disabled={!canManageDevices}>
                <SaveFilterMenu
                  canSave={canSave}
                  canSaveChanges={!!(selectedGroup && groupFilters.length)}
                  hasPendingChanges={hasPendingChanges}
                  onSaveAsNew={() => onGroupClick({ asNewGroup: true })}
                  onSaveChanges={() => onGroupClick({ asNewGroup: false })}
                />
              </MaybeWrapper>
            </div>
          </div>
        )}
        <div className="flexbox align-items-center">
          <Typography variant="caption">Device matching:</Typography>
          <InfoHintContainer>
            <EnterpriseNotification id={BENEFITS.dynamicGroups.id} />
          </InfoHintContainer>
        </div>
        <div className={`flexbox align-items-start gap-x-small row-gap-x-small margin-top-x-small ${classes.inputRow}`}>
          <FormProvider {...methods}>
            <FilterItem attributes={attributes} enabledTiers={enabledTiers} onSelect={applyPreviewFilter} onSave={updateFilter} />
          </FormProvider>
          <Button className={classes.addButton} onClick={handleSubmit(updateFilter)} startIcon={<AddIcon />} variant="contained">
            Add
          </Button>
        </div>
      </div>
    </Popover>
  );
};

export default Filters;
