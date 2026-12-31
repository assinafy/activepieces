import { createAction, Property } from '@activepieces/pieces-framework';
import { HttpMethod } from '@activepieces/pieces-common';
import { assinafyAuth } from '../auth';
import { assinafyApi } from '../common/client';
import { ApiSigner, assinafyFormat } from '../common/format';
import { assinafyProps } from '../common/props';
import { assinafySigners } from '../common/signers';
import { assinafyValues } from '../common/values';
import { assinafyOutputSchemas } from '../output-schemas';

export const updateSigner = createAction({
  auth: assinafyAuth,
  name: 'update_signer',
  classification: 'WRITE',
  displayName: 'Update Signer',
  description:
    'Updates the name, contact details or CPF/CNPJ of a saved signer.',
  audience: 'both',
  aiMetadata: {
    description:
      'Update a saved Assinafy signer; only the fields you fill in change. Email and WhatsApp cannot change while the signer has verified that channel on a document still being signed, and changing an unverified channel invalidates invitations already sent.',
    idempotent: true,
  },
  outputSchema: assinafyOutputSchemas.signer,
  props: {
    signer: assinafyProps.signer(
      'The signer to update. You can also map a signer ID from a previous step.'
    ),
    full_name: Property.ShortText({
      displayName: 'Full Name',
      description: 'Leave empty to keep the current name.',
      required: false,
      placeholder: 'Maria Silva',
    }),
    email: Property.ShortText({
      displayName: 'Email',
      description: 'Leave empty to keep the current email.',
      required: false,
      placeholder: 'maria@example.com',
    }),
    whatsapp: Property.ShortText({
      displayName: 'WhatsApp Number',
      description:
        'International format, e.g. +5548999990000. Leave empty to keep the current number.',
      required: false,
      placeholder: '+5548999990000',
    }),
    government_id: Property.ShortText({
      displayName: 'CPF or CNPJ',
      description: 'Leave empty to keep the current value.',
      required: false,
      placeholder: '390.533.447-05',
    }),
    cancel_previous_links: Property.Checkbox({
      displayName: 'Cancel Previous Links',
      description:
        'When the email or WhatsApp number changes, stop the digital certificate and biometric signing links already sent to the old contact. Use Resend Signature Request to deliver new ones.',
      required: false,
      advanced: true,
    }),
  },
  async run({ auth, propsValue }) {
    const changes = assinafySigners.contactFields(propsValue);
    if (Object.keys(changes).length === 0) {
      throw new Error('Fill in at least one field to update.');
    }
    const cancelLinks = propsValue.cancel_previous_links;
    assinafyValues.validateBoolean({
      value: cancelLinks,
      label: 'Cancel Previous Links',
    });
    if (
      cancelLinks &&
      !('email' in changes || 'whatsapp_phone_number' in changes)
    ) {
      throw new Error(
        'Cancel Previous Links requires Email or WhatsApp Number.'
      );
    }
    const client = assinafyApi.forAuth(auth);
    const signer = await client.request<ApiSigner>({
      method: HttpMethod.PUT,
      path: await client.accountPath(
        `/signers/${assinafyValues.encodeId(propsValue.signer, 'Signer')}`
      ),
      body: cancelLinks ? { ...changes, cancel_previous_links: true } : changes,
    });
    return assinafyFormat.signer(signer);
  },
});
