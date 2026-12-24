import { createAction, Property } from '@activepieces/pieces-framework';
import { HttpMethod } from '@activepieces/pieces-common';
import { assinafyAuth } from '../auth';
import { assinafyApi } from '../common/client';
import { assinafyProps } from '../common/props';
import { assinafyValues } from '../common/values';
import { assinafyOutputSchemas } from '../output-schemas';

export const deleteDocument = createAction({
  auth: assinafyAuth,
  name: 'delete_document',
  classification: 'DESTRUCTIVE',
  displayName: 'Delete Document',
  description:
    'Permanently deletes a document. Deleting a pending request cancels it and notifies the signers and owner.',
  audience: 'both',
  aiMetadata: {
    description:
      'Permanently delete an eligible document. Deleting a pending document cancels it and notifies signers and the owner. Set unassigned_only to protect assigned documents. A scheduled send alone does not protect the document.',
    idempotent: false,
  },
  outputSchema: assinafyOutputSchemas.deletion,
  props: {
    document: assinafyProps.document(
      'The document to delete. Certified documents cannot be deleted. Documents awaiting identity review are signed but can still be deleted.'
    ),
    unassigned_only: Property.Checkbox({
      displayName: 'Delete Only If Unassigned',
      description:
        'Keep the document if it has a signature request. A scheduled send that has not run yet does not count.',
      required: false,
    }),
  },
  async run({ auth, propsValue }) {
    const guard = propsValue.unassigned_only;
    assinafyValues.validateBoolean({
      value: guard,
      label: 'Delete Only If Unassigned',
    });
    await assinafyApi.forAuth(auth).request<unknown>({
      method: HttpMethod.DELETE,
      queryParams: guard ? { unassigned_only: 'true' } : undefined,
      path: `/documents/${assinafyValues.encodeId(propsValue.document, 'Document')}`,
    });
    return { deleted: true, document_id: propsValue.document.trim() };
  },
});
