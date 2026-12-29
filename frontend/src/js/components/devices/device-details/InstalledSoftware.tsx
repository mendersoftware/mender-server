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
import type { Theme } from '@mui/material';
import { Typography } from '@mui/material';
import { deepmerge } from '@mui/utils';
import { makeStyles } from 'tss-react/mui';

import { ContentSection } from '@northern.tech/common-ui/ContentSection';
import { Link } from '@northern.tech/common-ui/Link';
import { TwoColumnData } from '@northern.tech/common-ui/TwoColumnData';
import { rootfsImageVersion, softwareTitleMap } from '@northern.tech/store/constants';
import type { Device } from '@northern.tech/store/devicesSlice';
import type { AttributeValueResponse } from '@northern.tech/types/MenderTypes';
import { extractSoftware, isEmpty } from '@northern.tech/utils/helpers';

import DeviceInventoryLoader from './DeviceInventoryLoader';
import { SystemComponentNote, getSystemComponentId } from './DeviceSystem';
import type { DeviceTabProps } from './types';

interface SoftwareInformation {
  children: Record<string, SoftwareInformation>;
  content: Record<string, AttributeValueResponse>;
  title: string;
}

export interface ParsedLayer extends SoftwareInformation {
  children: Record<string, ParsedLayer>;
  key: string;
  priority: number;
}

const titlesByKey: Record<string, { key: string; priority: number; title: string }> = softwareTitleMap;

const borderStyle = (theme: Theme) => ({ borderLeft: 'solid 1px', borderLeftColor: theme.palette.grey[500] });

const useStyles = makeStyles()(theme => ({
  paddingOnly: { paddingLeft: theme.spacing(2) },
  nestingBorders: { ...borderStyle(theme), paddingLeft: theme.spacing(2), paddingBottom: theme.spacing(2) },
  topLevelBorder: { ...borderStyle(theme), paddingBottom: theme.spacing(2), marginBottom: theme.spacing(-2) }
}));

const mapLayerInformation = (key: string, value: AttributeValueResponse, i: number, path: string): ParsedLayer => {
  const infoItems = key.split('.');
  let priority = i;
  const title = infoItems[0];
  if (titlesByKey[path]) {
    priority = titlesByKey[path].priority;
  }
  const itemKey = infoItems[infoItems.length - 1];
  let contents: Pick<ParsedLayer, 'children' | 'content'>;
  if (infoItems.length > 2) {
    contents = { content: {}, children: { [infoItems[1]]: mapLayerInformation(infoItems.slice(1).join('.'), value, i + 1, key) } };
  } else {
    contents = { content: { [itemKey]: value }, children: {} };
  }
  return {
    priority,
    key: infoItems.slice(0, -1).join('.'),
    title,
    ...contents
  };
};

const sortAndHoist = (layers: Record<string, ParsedLayer>): Record<string, SoftwareInformation> =>
  Object.values(layers)
    .sort((a, b) => a.priority - b.priority)
    .reduce<Record<string, SoftwareInformation>>((accu, layer) => {
      let { content, title } = layer;
      let children = sortAndHoist(layer.children);
      if (isEmpty(content) && Object.keys(children).length === 1) {
        const [child] = Object.values(children);
        title = `${title}.${child.title}`;
        content = child.content;
        children = child.children;
      }
      title = Object.keys(content).reduce((layerTitle, key) => {
        if (titlesByKey[`${title}.${key}`]) {
          return titlesByKey[`${title}.${key}`].title;
        }
        return layerTitle;
      }, title);
      accu = { ...accu, [title]: { content, children, title } };
      return accu;
    }, {});

/**
 * to get information about the software installed on the device we first need to:
 * - parse the inventory attributes that are likely software references (those with a key ending on '.version')
 * - recursively descend the attribute to create a tree and group software based on shared prefixes
 */
export const extractSoftwareLayers = (attributes: Record<string, AttributeValueResponse> = {}) => {
  const { software } = extractSoftware(attributes);

  return software.reduce<Record<string, ParsedLayer>>((accu, item, index) => {
    const layer = mapLayerInformation(item[0], item[1], index, item[0]);
    const existingLayer = accu[layer.title] ?? { ...layer, content: {}, children: {} };
    accu[layer.title] = {
      ...layer,
      children: deepmerge(existingLayer.children, layer.children),
      content: deepmerge(existingLayer.content, layer.content),
      priority: Math.min(existingLayer.priority, layer.priority)
    };
    return accu;
  }, {});
};

/**
 * for a shallower tree rendering the extracted tree is descended recursively once more and all
 * software with only a single "sublayer" is hoisted up & listed under the shared title
 */
export const extractSoftwareInformation = (attributes: Record<string, AttributeValueResponse> = {}) => sortAndHoist(extractSoftwareLayers(attributes));

interface SoftwareLayerProps {
  classes: ReturnType<typeof useStyles>['classes'];
  isNested?: boolean;
  layer: SoftwareInformation;
  overviewOnly?: boolean;
  setSnackbar: (message: string) => void;
}

const SoftwareLayer = ({ classes, layer, isNested, overviewOnly, setSnackbar }: SoftwareLayerProps) => (
  <div className={`margin-top-small ${overviewOnly ? classes.paddingOnly : ''}`}>
    <Typography variant="body2">{layer.title}</Typography>
    {!isEmpty(layer.content) && (
      <div className={isNested || overviewOnly ? '' : classes.topLevelBorder}>
        <TwoColumnData
          chipLikeKey
          className={`${isNested || overviewOnly ? 'margin-bottom-small' : ''} margin-left-small margin-top-small`}
          data={layer.content}
          setSnackbar={setSnackbar}
        />
      </div>
    )}
    {!overviewOnly && !isEmpty(layer.children) && (
      <div className={classes.nestingBorders}>
        {Object.entries(layer.children).map(([key, child]) => (
          <SoftwareLayer classes={classes} key={key} layer={child} isNested setSnackbar={setSnackbar} />
        ))}
      </div>
    )}
  </div>
);

type InstalledSoftwareProps = Pick<DeviceTabProps, 'device' | 'setDetailsTab' | 'setSnackbar'>;

export const InstalledSoftware = ({ device, setDetailsTab, setSnackbar }: InstalledSoftwareProps) => {
  const { classes } = useStyles();
  const { attributes = {} as Device['attributes'], components } = device;
  const systemComponentId = getSystemComponentId(components);

  let softwareInformation = extractSoftwareInformation(attributes);

  if (isEmpty(softwareInformation)) {
    const { title } = softwareTitleMap[rootfsImageVersion];
    softwareInformation = { [title]: { children: {}, content: { [title]: attributes.artifact_name }, title } };
  }

  const onShowSystemTab = () => setDetailsTab('system');

  const waiting = !Object.values(attributes).some(i => i);
  return (
    <ContentSection title="Installed software" titleEnd={systemComponentId && <Link onClick={onShowSystemTab}>View all components</Link>}>
      {waiting && <DeviceInventoryLoader />}
      {systemComponentId && <SystemComponentNote componentId={systemComponentId} onShowSystemTab={onShowSystemTab} variant="software" />}
      <div className={classes.nestingBorders}>
        {Object.entries(softwareInformation).map(([key, layer]) => (
          <SoftwareLayer classes={classes} key={key} layer={layer} setSnackbar={setSnackbar} />
        ))}
      </div>
    </ContentSection>
  );
};

export default InstalledSoftware;
