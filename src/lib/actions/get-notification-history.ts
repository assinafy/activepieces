import { createAction } from '@activepieces/pieces-framework';
import { HttpMethod } from '@activepieces/pieces-common';
import { assinafyAuth } from '../auth';
import { assinafyApi } from '../common/client';
import { assinafyProps } from '../common/props';
import { assinafyValues } from '../common/values';
import { assinafyOutputSchemas } from '../output-schemas';

export const getNotificationHistory = createAction({
  auth: assinafyAuth,
  name: 'get_notification_history',
  classification: 'READ',
  displayName: 'Get Notification History',
  description:
    'Lists email and WhatsApp delivery, opening and failure details for each signer.',
  audience: 'both',
  aiMetadata: {
    description:
      'Lists email and WhatsApp delivery, opening and failure details for each signer. Returns an empty list for an unsent document.',
    idempotent: true,
  },
  outputSchema: assinafyOutputSchemas.notificationHistory,
  props: {
    document: assinafyProps.document('The document whose signers to look up.'),
  },
  async run({ auth, propsValue }) {
    const id = assinafyValues.encodeId(propsValue.document, 'Document');
    return assinafyApi.forAuth(auth).list<{
      signer_id: string;
      notification_history: Record<string, string | null>[];
    }>({
      method: HttpMethod.GET,
      path: `/documents/${id}/notification-history`,
    });
  },
});
