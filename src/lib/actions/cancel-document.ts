import { createAction } from '@activepieces/pieces-framework';
import { HttpMethod } from '@activepieces/pieces-common';
import { assinafyAuth } from '../auth';
import { assinafyApi } from '../common/client';
import { ApiDocument, assinafyFormat } from '../common/format';
import { assinafyProps } from '../common/props';
import { assinafyValues } from '../common/values';
import { assinafyOutputSchemas } from '../output-schemas';

export const cancelDocument = createAction({
  auth: assinafyAuth,
  name: 'cancel_document',
  classification: 'DESTRUCTIVE',
  displayName: 'Cancel Document',
  description:
    'Stops signing and notifies the signers and owner. Keeps the document, files and history.',
  audience: 'both',
  aiMetadata: {
    description:
      'Cancel a standalone document awaiting signatures or identity review. This notifies the signers and owner. For documents in an open envelope, use Cancel Envelope.',
    idempotent: false,
  },
  outputSchema: assinafyOutputSchemas.document,
  props: {
    document: assinafyProps.document(
      'The pending document to cancel and keep.'
    ),
  },
  async run({ auth, propsValue }) {
    const document = await assinafyApi.forAuth(auth).request<ApiDocument>({
      method: HttpMethod.PUT,
      path: `/documents/${assinafyValues.encodeId(propsValue.document, 'Document')}/cancel`,
    });
    return assinafyFormat.document(document);
  },
});
