// Copyright 2024 Northern.tech AS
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
import type { ReactNode } from 'react';

import { ArrowCircleLeftOutlined as ArrowLeftIcon } from '@mui/icons-material';
import { Button } from '@mui/material';

import { CodeEditor } from '@northern.tech/common-ui/CodeEditor';
import { ContentSection } from '@northern.tech/common-ui/ContentSection';
import { CopyTextToClipboard } from '@northern.tech/common-ui/CopyText';
import type { ClassesOverrides } from '@northern.tech/common-ui/List';
import { TwoColumnData } from '@northern.tech/common-ui/TwoColumnData';
import type { Webhook } from '@northern.tech/store/constants';
import type { Event } from '@northern.tech/types/MenderTypes';

import type { WebhookColumns } from './Management';

interface SetSnackbarProps {
  action: () => void;
  autoHideDuration: number;
  children: ReactNode;
  message: string;
  onClick: () => void;
  onClose: () => void;
}

interface WebhookEventDetailsProps extends ClassesOverrides {
  columns: WebhookColumns;
  entry?: Event | undefined;
  onClickBack: () => void;
  setSnackbar: (args: string | SetSnackbarProps) => void;
  webhook: Webhook;
}

const WebhookEventDetails = ({ classes, columns, entry = {}, onClickBack, setSnackbar, webhook }: WebhookEventDetailsProps) => {
  const { data = {}, delivery_statuses = [] } = entry;
  const payload = JSON.stringify(data, null, '\t');
  const { error } = delivery_statuses.find(({ integration_id }) => integration_id === webhook.id) ?? {};

  const content = Object.fromEntries(columns.slice(0, -1).map(column => [column.title, column.render(entry, { webhook, classes })]));
  if (error) {
    content.Error = error;
  }

  return (
    <>
      <Button startIcon={<ArrowLeftIcon />} variant="outlined" onClick={onClickBack}>
        Back to webhook
      </Button>
      <ContentSection title="Event details">
        <TwoColumnData data={content} setSnackbar={setSnackbar} />
      </ContentSection>
      <ContentSection title="Payload">
        <CodeEditor language="json" readOnly value={payload} />
        <CopyTextToClipboard token={payload} />
      </ContentSection>
    </>
  );
};

export default WebhookEventDetails;
