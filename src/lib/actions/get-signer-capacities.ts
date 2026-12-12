import { createAction } from '@activepieces/pieces-framework';
import { HttpMethod } from '@activepieces/pieces-common';
import { assinafyAuth } from '../auth';
import { assinafyApi } from '../common/client';
import { assinafyProps } from '../common/props';
import { assinafyValues } from '../common/values';
import { assinafyOutputSchemas } from '../output-schemas';

export const getSignerCapacities = createAction({
  auth: assinafyAuth,
  name: 'get_signer_capacities',
  classification: 'READ',
  displayName: 'Get Signer Capacities',
  description:
    'Lists the capacity stated for each signer on the certificate page.',
  audience: 'both',
  aiMetadata: {
    description:
      'Lists the capacity stated for each signer on the certificate page. Returns an empty list for an unsent document.',
    idempotent: true,
  },
  outputSchema: assinafyOutputSchemas.signerCapacities,
  props: {
    document: assinafyProps.document('The document whose signers to look up.'),
  },
  async run({ auth, propsValue }) {
    const id = assinafyValues.encodeId(propsValue.document, 'Document');
    return assinafyApi
      .forAuth(auth)
      .list<{ signer_id: string; sign_as: string }>({
        method: HttpMethod.GET,
        path: `/documents/${id}/signer-capacities`,
      });
  },
});
