import { createAction, Property } from '@activepieces/pieces-framework';
import { HttpMethod } from '@activepieces/pieces-common';
import { assinafyAuth } from '../auth';
import { assinafyApi } from '../common/client';
import { assinafyConstants } from '../common/constants';
import { assinafyDocuments } from '../common/documents';
import { ApiAssignment, ApiSigner, assinafyFormat } from '../common/format';
import { assinafyProps } from '../common/props';
import { assinafySigners } from '../common/signers';
import { assinafyValues } from '../common/values';
import { assinafyOutputSchemas } from '../output-schemas';

function missingCopyReceivers({
  assignment,
  requested,
}: {
  assignment: ApiAssignment;
  requested: ApiSigner[];
}): string[] {
  const kept = JSON.stringify(assignment.copy_receivers ?? []).toLowerCase();
  const listed = (value: string | null | undefined) =>
    Boolean(value) && kept.includes(JSON.stringify(value?.toLowerCase()));
  return requested
    .filter((signer) => !listed(signer.id) && !listed(signer.email))
    .map((signer) => signer.email ?? signer.id);
}

export const requestSignatures = createAction({
  auth: assinafyAuth,
  name: 'request_signatures',
  classification: 'WRITE',
  displayName: 'Request Signatures',
  description: 'Sends a document to one or more people to sign.',
  audience: 'both',
  aiMetadata: {
    description:
      'Send an uploaded Assinafy document for electronic signature to signers given by email or WhatsApp number, reusing existing workspace signers and creating missing ones. Assinafy notifies signers right away (or by signing order), and WhatsApp, biometric or digital-certificate verification consumes credits. Each call creates a new signature request, so do not retry blindly.',
    idempotent: false,
  },
  outputSchema: assinafyOutputSchemas.signatureRequest,
  props: {
    document: assinafyProps.document(
      'The document to send. A just-uploaded document can be used right away; Assinafy sends it once processing finishes.'
    ),
    signers: Property.Array({
      displayName: 'Signers',
      description:
        'People who must sign. Each signer needs an email address or a WhatsApp number.',
      required: true,
      properties: {
        full_name: Property.ShortText({
          displayName: 'Full Name',
          description:
            'Required for new signers and for signers given only by WhatsApp number, e.g. "Maria Silva".',
          required: false,
          placeholder: 'Maria Silva',
        }),
        email: Property.ShortText({
          displayName: 'Email',
          description: 'Signer email, e.g. maria@example.com.',
          required: false,
          placeholder: 'maria@example.com',
        }),
        whatsapp: Property.ShortText({
          displayName: 'WhatsApp Number',
          description:
            'International format, e.g. +5548999990000. Required for WhatsApp verification.',
          required: false,
          placeholder: '+5548999990000',
        }),
        verification: Property.StaticDropdown({
          displayName: 'Verification',
          description:
            'How the signer proves their identity and receives the invitation. Defaults to email, or to WhatsApp when only a WhatsApp number is given.',
          required: false,
          options: {
            disabled: false,
            options: assinafyConstants.signerVerificationOptions,
          },
        }),
        sign_as: Property.StaticDropdown({
          displayName: 'Sign As',
          description:
            'Capacity stated by the sender on the certificate page. Defaults to ordinary signing.',
          required: false,
          options: { options: assinafyConstants.capacityOptions },
        }),
        second_sign_as: Property.StaticDropdown({
          displayName: 'Second Capacity',
          description:
            'Select a different second capacity for the same signer. Set Sign As first. The signer receives one invitation and signs once.',
          required: false,
          options: { options: assinafyConstants.capacityOptions },
        }),
        government_id: Property.ShortText({
          displayName: 'CPF or CNPJ',
          description:
            'CPF required for biometric verification; CPF or CNPJ for ICP-Brasil certificates. Saved only on new signers; use Update Signer for existing ones.',
          required: false,
          placeholder: '390.533.447-05',
        }),
        step: Property.Number({
          displayName: 'Signing Order',
          description:
            'Optional. Signers with the same number sign in parallel; 2 is invited after everyone in 1 signs. If you use it, set it for every signer, starting at 1.',
          required: false,
        }),
        embedded: Property.Checkbox({
          displayName: 'Embedded Signing',
          description:
            'Sign inside your application using Create Embed Session. Requires the Embed feature, an allowed origin and Email or WhatsApp verification.',
          required: false,
        }),
      },
    }),
    message: Property.LongText({
      displayName: 'Message',
      description:
        'Text added to the invitation, e.g. "Please sign the service agreement by Friday."',
      required: false,
      advanced: true,
    }),
    expires_at: Property.DateTime({
      displayName: 'Deadline',
      description:
        'When the request expires, at least one hour from now, e.g. 2026-12-31T18:00:00-03:00. Leave empty for no deadline.',
      required: false,
      advanced: true,
    }),
    max_total_credits: assinafyProps.maxTotalCredits,
    require_scroll_to_end: Property.Checkbox({
      displayName: 'Require Scrolling to the End',
      description:
        'Require each signer to scroll to the end of the document before signing.',
      required: false,
      advanced: true,
    }),
    reminder: Property.StaticDropdown({
      displayName: 'Automatic Email Reminders',
      description:
        'Send up to five reminders to pending email recipients. Requires a paid plan. Leave empty for none.',
      required: false,
      advanced: true,
      options: { options: assinafyConstants.reminderOptions },
    }),
    copy_receivers: Property.Array({
      displayName: 'Send Copy To',
      description:
        'People who receive a copy of the signed document without signing.',
      required: false,
      advanced: true,
      properties: {
        email: Property.ShortText({
          displayName: 'Email',
          description: 'Email that receives the copy, e.g. legal@example.com.',
          required: true,
          placeholder: 'maria@example.com',
        }),
        full_name: Property.ShortText({
          displayName: 'Full Name',
          description:
            'Required when the person does not exist in Assinafy yet.',
          required: false,
          placeholder: 'Maria Silva',
        }),
      },
    }),
  },
  async run({ auth, propsValue }) {
    assinafyValues.validateCreditLimit(propsValue.max_total_credits);
    const scroll = propsValue.require_scroll_to_end;
    if (scroll != null && typeof scroll !== 'boolean') {
      throw new Error('Require Scrolling to the End must be true or false.');
    }
    const reminder = propsValue.reminder;
    if (
      reminder != null &&
      reminder !== '' &&
      !assinafyConstants.reminderOptions.some(({ value }) => value === reminder)
    ) {
      throw new Error('Select daily or weekly email reminders.');
    }
    const signerRows = propsValue.signers ?? [];
    if (signerRows.length === 0) {
      throw new Error('Add at least one signer.');
    }
    const signerRequests = signerRows.map((row, index) =>
      assinafySigners.requestFromRow({ row, label: `Signer ${index + 1}` })
    );
    const copyRequests = (propsValue.copy_receivers ?? []).map(
      (row, index) => ({
        ...assinafySigners.requestFromRow({
          row,
          label: `Copy recipient ${index + 1}`,
        }),
        verification: 'email',
        step: undefined,
        embedded: undefined,
      })
    );
    assinafySigners.validateContacts([...signerRequests, ...copyRequests]);
    assinafySigners.validateSigningOrder(signerRequests);
    const expiresAt = assinafyValues.toIsoDate({
      value: propsValue.expires_at,
      label: 'Deadline',
    });

    const client = assinafyApi.forAuth(auth);
    const document = await assinafyDocuments.waitUntilProcessed({
      client,
      documentId: propsValue.document,
    });
    if (document.assignment || document.status !== 'metadata_ready') {
      throw new Error(
        'Choose a processed document without a signature request. Use Get Document to check its current status.'
      );
    }
    const resolved = await assinafySigners.resolveAll({
      client,
      requests: [...signerRequests, ...copyRequests],
    });
    const signers = resolved.slice(0, signerRequests.length);
    const copyReceivers = resolved.slice(signerRequests.length);

    const assignment = await client.request<ApiAssignment>({
      method: HttpMethod.POST,
      path: `/documents/${assinafyValues.encodeId(propsValue.document, 'Document')}/assignments`,
      body: assinafyValues.compact({
        method: 'virtual',
        reminder,
        max_total_credits: propsValue.max_total_credits,
        require_scroll_to_end: scroll,
        signers: signers.flatMap(({ request, signer }) => {
          const entry = {
            id: signer.id,
            ...assinafySigners.assignmentFields(request),
          };
          return request.secondSignAs
            ? [entry, { ...entry, sign_as: request.secondSignAs }]
            : [entry];
        }),
        message: propsValue.message?.trim(),
        expires_at: expiresAt,
        copy_receiver_ids: copyReceivers.map(({ signer }) => signer.id),
      }),
    });
    const missing = missingCopyReceivers({
      assignment,
      requested: copyReceivers.map(({ signer }) => signer),
    });
    if (missing.length > 0) {
      throw new Error(
        `The signature request ${
          assignment.id
        } was sent, but Assinafy did not keep these copy recipients: ${missing.join(
          ', '
        )}. Copy recipients may not be available on your Assinafy plan. Do not run this step again for the same document, or the signers are invited twice.`
      );
    }
    return assinafyFormat.assignment({
      assignment,
      documentId: document.id,
    });
  },
});
