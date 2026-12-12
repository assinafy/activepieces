import { createAction } from '@activepieces/pieces-framework';
import { HttpMethod } from '@activepieces/pieces-common';
import { assinafyAuth } from '../auth';
import { assinafyApi } from '../common/client';
import { assinafyDocuments } from '../common/documents';
import { assinafyProps } from '../common/props';
import { assinafyValues } from '../common/values';
import { assinafyOutputSchemas } from '../output-schemas';

export const resendSignatureRequest = createAction({
  auth: assinafyAuth,
  name: 'resend_signature_request',
  classification: 'WRITE',
  displayName: 'Resend Signature Request',
  description: 'Sends the signing invitation to a signer again.',
  audience: 'both',
  aiMetadata: {
    description:
      "Send the Assinafy signing invitation again to one signer of a document that is waiting for signatures, using the signer's original channel (email or WhatsApp). WhatsApp resends consume credits. Each call sends another notification.",
    idempotent: false,
  },
  outputSchema: assinafyOutputSchemas.resend,
  props: {
    document: assinafyProps.document(
      'The document that is waiting for signatures.'
    ),
    signer: assinafyProps.documentSigner('The signer to remind.'),
  },
  async run({ auth, propsValue }) {
    const client = assinafyApi.forAuth(auth);
    const signerId = assinafyValues.encodeId(propsValue.signer, 'Signer');
    const current = await assinafyDocuments.assignmentFor(
      client,
      propsValue.document
    );
    const result = await client.request<{ is_sent?: boolean }>({
      method: HttpMethod.PUT,
      path: `${current.path}/signers/${signerId}/resend`,
    });
    return {
      sent: result.is_sent ?? null,
      document_id: current.documentId,
      assignment_id: current.assignmentId,
      signer_id: propsValue.signer.trim(),
    };
  },
});
